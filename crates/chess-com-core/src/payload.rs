//! Report payload types — the JSON shapes written by the Rust `.mars`
//! notebooks (`{user}_wrapped_{year}.json` / `..._summary.json`): snake_case
//! keys, `null` for absent optionals, scores rounded to 4 decimals.

use serde::Serialize;

use crate::types::round4;

/// Headline totals for a period.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Totals {
    pub games: i64,
    pub wins: i64,
    pub draws: i64,
    pub losses: i64,
    pub score: f64,
    pub rated_games: i64,
    pub unique_opponents: usize,
    pub white_games: i64,
    pub first_game: Option<String>,
    pub last_game: Option<String>,
}

/// Min/max/start/end of the player's rating over the period.
#[derive(Clone, Debug, Default, Serialize)]
pub struct RatingSummary {
    pub min: Option<i64>,
    pub max: Option<i64>,
    pub start: Option<i64>,
    pub end: Option<i64>,
}

/// Longest consecutive win/loss runs; draws break both.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Streaks {
    pub longest_win: i64,
    pub longest_loss: i64,
}

/// Head-to-head record vs one opponent.
#[derive(Clone, Debug, Serialize)]
pub struct OpponentEntry {
    pub username: String,
    pub games: i64,
    pub wins: i64,
    pub draws: i64,
    pub losses: i64,
    pub score: f64,
}

/// Derived opponent cards: most-played, nemesis, rival, best record, top-10.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Opponents {
    pub top_opponent: Option<OpponentEntry>,
    pub nemesis: Option<OpponentEntry>,
    pub rival: Option<OpponentEntry>,
    pub best_opponent: Option<OpponentEntry>,
    pub top_opponents: Vec<OpponentEntry>,
}

/// `{ name, games }` pair used for favourite openings and speeds.
#[derive(Clone, Debug, Serialize)]
pub struct CountEntry {
    pub name: String,
    pub games: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Openings {
    pub favorite: Option<CountEntry>,
    pub top: Vec<CountEntry>,
}

/// Per-speed game counts; `-` holds games with no usable time control.
#[derive(Clone, Debug, Default, Serialize)]
pub struct SpeedCounts {
    pub bullet: i64,
    pub blitz: i64,
    pub rapid: i64,
    pub daily: i64,
    #[serde(rename = "-")]
    pub unknown: i64,
}

impl SpeedCounts {
    pub fn get(&self, speed: crate::types::Speed) -> i64 {
        use crate::types::Speed::*;
        match speed {
            Bullet => self.bullet,
            Blitz => self.blitz,
            Rapid => self.rapid,
            Daily => self.daily,
            Unknown => self.unknown,
        }
    }

    pub fn bump(&mut self, speed: crate::types::Speed) {
        use crate::types::Speed::*;
        match speed {
            Bullet => self.bullet += 1,
            Blitz => self.blitz += 1,
            Rapid => self.rapid += 1,
            Daily => self.daily += 1,
            Unknown => self.unknown += 1,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Speeds {
    pub favorite: Option<CountEntry>,
    pub mix: SpeedCounts,
}

/// Calendar highlights.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Calendar {
    pub busiest_day: Option<String>,
    pub busiest_day_games: i64,
    pub top_weekday: String,
    pub top_month: String,
}

/// Per-month W/D/L timeline row.
#[derive(Clone, Debug, Serialize)]
pub struct MonthRow {
    pub month: String,
    pub games: i64,
    pub wins: i64,
    pub draws: i64,
    pub losses: i64,
    pub score: f64,
}

/// Full Wrapped recap — the `{user}_wrapped_{year}.json` payload.
#[derive(Clone, Debug, Serialize)]
pub struct WrappedReport {
    pub format_version: u32,
    pub player: String,
    /// Raw username as queried (may differ in case from `player`).
    pub user: String,
    pub year: i64,
    pub generated_at: String,
    pub totals: Totals,
    pub rating: RatingSummary,
    pub streaks: Streaks,
    pub opponents: Opponents,
    pub openings: Openings,
    pub speeds: Speeds,
    pub calendar: Calendar,
    pub months: Vec<MonthRow>,
}

/// Slim recap — the `{user}_wrapped_{year}_summary.json` payload.
#[derive(Clone, Debug, Serialize)]
pub struct WrappedSummary {
    pub format_version: u32,
    pub player: String,
    pub year: i64,
    pub generated_at: String,
    pub totals: Totals,
    pub rating: RatingSummary,
    pub streaks: Streaks,
    pub favorite_opening: Option<CountEntry>,
    pub favorite_speed: Option<CountEntry>,
    pub top_opponent: Option<OpponentEntry>,
    pub nemesis: Option<OpponentEntry>,
    pub best_opponent: Option<OpponentEntry>,
    pub calendar: Calendar,
}

impl WrappedReport {
    /// Derive the slim summary payload from the full report.
    pub fn summary(&self) -> WrappedSummary {
        WrappedSummary {
            format_version: self.format_version,
            player: self.player.clone(),
            year: self.year,
            generated_at: self.generated_at.clone(),
            totals: self.totals.clone(),
            rating: self.rating.clone(),
            streaks: self.streaks.clone(),
            favorite_opening: self.openings.favorite.clone(),
            favorite_speed: self.speeds.favorite.clone(),
            top_opponent: self.opponents.top_opponent.clone(),
            nemesis: self.opponents.nemesis.clone(),
            best_opponent: self.opponents.best_opponent.clone(),
            calendar: self.calendar.clone(),
        }
    }
}

/// Build a [`MonthRow`] from a [`crate::types::Wdl`] aggregate.
pub(crate) fn month_row(month: String, wdl: &crate::types::Wdl) -> MonthRow {
    MonthRow {
        month,
        games: wdl.games,
        wins: wdl.wins,
        draws: wdl.draws,
        losses: wdl.losses,
        score: round4(wdl.score),
    }
}
