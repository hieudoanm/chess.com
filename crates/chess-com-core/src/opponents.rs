//! Head-to-head opponent aggregation and the derived Wrapped cards
//! (most-played, nemesis, rival, best record, top-10) — a port of the
//! opponent cell in the Rust `.mars` notebooks.

use std::collections::HashMap;

use crate::payload::{OpponentEntry, Opponents};
use crate::types::{Outcome, Play, round4};

#[derive(Default)]
struct OppAccum {
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
}

fn opp_score(e: &OppAccum) -> f64 {
    if e.games == 0 {
        0.0
    } else {
        (e.wins as f64 + 0.5 * e.draws as f64) / e.games as f64
    }
}

fn opp_entry(name: &str, e: &OppAccum) -> OpponentEntry {
    OpponentEntry {
        username: name.to_string(),
        games: e.games,
        wins: e.wins,
        draws: e.draws,
        losses: e.losses,
        score: round4(opp_score(e)),
    }
}

/// Head-to-head records against every opponent plus the derived cards.
pub(crate) fn opponents(plays: &[Play]) -> Opponents {
    let mut opp_map: HashMap<String, OppAccum> = HashMap::new();
    for p in plays {
        let e = opp_map.entry(p.opponent.clone()).or_default();
        e.games += 1;
        match p.outcome {
            Outcome::Win => e.wins += 1,
            Outcome::Draw => e.draws += 1,
            Outcome::Loss => e.losses += 1,
        }
    }

    // games desc, then username asc — same ordering as the notebooks.
    let mut by_games: Vec<(&String, &OppAccum)> = opp_map.iter().collect();
    by_games.sort_by(|a, b| b.1.games.cmp(&a.1.games).then(a.0.cmp(b.0)));

    let entry = |pair: Option<(&String, &OppAccum)>| pair.map(|(n, e)| opp_entry(n, e));

    // nemesis: most losses (tie-break: more games)
    let nemesis = by_games
        .iter()
        .max_by(|a, b| (a.1.losses, a.1.games).cmp(&(b.1.losses, b.1.games)));
    // rival: losing record over 5+ games, most losses
    let rival = by_games
        .iter()
        .filter(|(_, e)| e.games >= 5 && opp_score(e) < 0.5)
        .max_by_key(|(_, e)| e.losses);
    // best: highest score over 10+ games
    let best = by_games
        .iter()
        .filter(|(_, e)| e.games >= 10)
        .max_by(|a, b| {
            opp_score(a.1)
                .partial_cmp(&opp_score(b.1))
                .unwrap_or(std::cmp::Ordering::Equal)
        });

    Opponents {
        top_opponent: entry(by_games.first().copied()),
        nemesis: entry(nemesis.copied()),
        rival: entry(rival.copied()),
        best_opponent: entry(best.copied()),
        top_opponents: by_games
            .iter()
            .take(10)
            .map(|(n, e)| opp_entry(n, e))
            .collect(),
    }
}
