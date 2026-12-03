//! Wrapped-style aggregation over [`Play`] records — a port of the analysis
//! cells in the Rust `.mars` notebooks (totals, streaks, opponent cards,
//! openings, speeds, calendar, monthly timeline).
//!
//! [`analyze`] sorts plays by timestamp and keeps only games inside `year`
//! (UTC), so callers can pass an unfiltered play list.

use std::collections::HashMap;

use crate::dates::{WEEKDAYS, fmt_date, in_year, month_key, weekday};
use crate::opponents::opponents;
use crate::payload::SpeedCounts;
use crate::payload::{
    Calendar, CountEntry, MonthRow, Openings, RatingSummary, Speeds, Streaks, Totals,
    WrappedReport, month_row,
};
use crate::types::{Outcome, Play, Speed, Wdl};

/// Analyse plays for `year` and build the full Wrapped report.
///
/// `player` is the canonical Chess.com username; `generated_at` is an
/// ISO-8601 timestamp supplied by the caller (keeps this crate I/O-free).
pub fn analyze(plays: &[Play], player: &str, year: i64, generated_at: &str) -> WrappedReport {
    let mut sorted: Vec<Play> = plays
        .iter()
        .filter(|p| in_year(p.ts, year))
        .cloned()
        .collect();
    sorted.sort_by_key(|p| p.ts);
    let plays = sorted;

    WrappedReport {
        format_version: 1,
        player: player.to_string(),
        user: player.to_string(),
        year,
        generated_at: generated_at.to_string(),
        totals: totals(&plays),
        rating: rating_summary(&plays),
        streaks: streaks(&plays),
        opponents: opponents(&plays),
        openings: openings(&plays),
        speeds: speeds(&plays),
        calendar: calendar(&plays),
        months: months(&plays),
    }
}

fn totals(plays: &[Play]) -> Totals {
    let mut wdl = Wdl::default();
    let mut rated_games = 0i64;
    let mut white_games = 0i64;
    let mut opponents_seen = std::collections::HashSet::new();
    let mut ratings: Vec<i64> = Vec::new();
    for p in plays {
        wdl.add(p.outcome);
        if p.rated {
            rated_games += 1;
        }
        if matches!(p.color, crate::types::Color::White) {
            white_games += 1;
        }
        opponents_seen.insert(p.opponent.clone());
        if let Some(r) = p.my_rating {
            ratings.push(r);
        }
    }
    Totals {
        games: wdl.games,
        wins: wdl.wins,
        draws: wdl.draws,
        losses: wdl.losses,
        score: wdl.score,
        rated_games,
        unique_opponents: opponents_seen.len(),
        white_games,
        first_game: plays.first().map(|p| fmt_date(p.ts)),
        last_game: plays.last().map(|p| fmt_date(p.ts)),
    }
}

fn rating_summary(plays: &[Play]) -> RatingSummary {
    let ratings: Vec<i64> = plays.iter().filter_map(|p| p.my_rating).collect();
    RatingSummary {
        min: ratings.iter().min().copied(),
        max: ratings.iter().max().copied(),
        start: ratings.first().copied(),
        end: ratings.last().copied(),
    }
}

/// Consecutive win/loss runs across the sorted plays; draws break both.
fn streaks(plays: &[Play]) -> Streaks {
    let (mut longest_win, mut cur_win) = (0i64, 0i64);
    let (mut longest_loss, mut cur_loss) = (0i64, 0i64);
    for p in plays {
        match p.outcome {
            Outcome::Win => {
                cur_win += 1;
                cur_loss = 0;
            }
            Outcome::Loss => {
                cur_loss += 1;
                cur_win = 0;
            }
            Outcome::Draw => {
                cur_win = 0;
                cur_loss = 0;
            }
        }
        longest_win = longest_win.max(cur_win);
        longest_loss = longest_loss.max(cur_loss);
    }
    Streaks {
        longest_win,
        longest_loss,
    }
}

fn top_keyed(mut pairs: Vec<(String, i64)>, n: usize) -> Vec<CountEntry> {
    pairs.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    pairs
        .into_iter()
        .take(n)
        .map(|(name, games)| CountEntry { name, games })
        .collect()
}

fn openings(plays: &[Play]) -> Openings {
    let mut counts: HashMap<String, i64> = HashMap::new();
    for p in plays {
        if let Some(o) = &p.opening {
            *counts.entry(o.clone()).or_insert(0) += 1;
        }
    }
    let top = top_keyed(counts.into_iter().collect(), 5);
    Openings {
        favorite: top.first().cloned(),
        top,
    }
}

fn speeds(plays: &[Play]) -> Speeds {
    let mut mix = SpeedCounts::default();
    for p in plays {
        mix.bump(p.speed);
    }
    let mut pairs: Vec<(String, i64)> = Speed::ALL
        .iter()
        .map(|s| (s.as_str().to_string(), mix.get(*s)))
        .collect();
    pairs.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let favorite = pairs
        .first()
        .filter(|(_, n)| *n > 0)
        .map(|(k, v)| CountEntry {
            name: k.clone(),
            games: *v,
        });
    Speeds { favorite, mix }
}

fn calendar(plays: &[Play]) -> Calendar {
    let mut day_counts: HashMap<i64, i64> = HashMap::new();
    let mut weekday_counts: HashMap<usize, i64> = HashMap::new();
    let mut month_counts: HashMap<String, i64> = HashMap::new();
    for p in plays {
        *day_counts.entry(p.ts.div_euclid(86400)).or_insert(0) += 1;
        *weekday_counts.entry(weekday(p.ts)).or_insert(0) += 1;
        *month_counts.entry(month_key(p.ts)).or_insert(0) += 1;
    }

    let (busiest_day, busiest_n) = day_counts
        .iter()
        .max_by_key(|(_, n)| **n)
        .map(|(d, n)| (*d, *n))
        .unwrap_or((0, 0));
    let top_wd = weekday_counts
        .iter()
        .max_by_key(|(_, n)| **n)
        .map(|(d, _)| *d)
        .unwrap_or(0);
    let top_month = month_counts
        .iter()
        .max_by_key(|(_, n)| **n)
        .map(|(m, _)| m.clone())
        .unwrap_or_default();

    Calendar {
        busiest_day: (busiest_day > 0).then(|| fmt_date(busiest_day * 86400)),
        busiest_day_games: busiest_n,
        top_weekday: WEEKDAYS[top_wd].to_string(),
        top_month,
    }
}

/// Per-month W/D/L timeline, chronologically sorted.
fn months(plays: &[Play]) -> Vec<MonthRow> {
    let mut month_names: Vec<String> = plays.iter().map(|p| month_key(p.ts)).collect();
    month_names.sort();
    month_names.dedup();
    month_names
        .iter()
        .map(|m| {
            let mut w = Wdl::default();
            for p in plays.iter().filter(|p| month_key(p.ts) == *m) {
                w.add(p.outcome);
            }
            month_row(m.clone(), &w)
        })
        .collect()
}
