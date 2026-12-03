//! Domain types for chess.com play records.
//!
//! chess.com stores the *method* in each side's `result` field: the winner's
//! is `"win"`, the loser's names how the game ended (`"checkmated"`,
//! `"resigned"`, `"timeout"`, ...), draws use the `DRAW_RESULTS` set in
//! [`crate::parse`] — everything else non-`win` counts as a loss.

use serde::Serialize;

/// Player's own result.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Win,
    Draw,
    Loss,
}

/// Time-control bucket derived from the game's `time_control` field.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub enum Speed {
    #[serde(rename = "bullet")]
    Bullet,
    #[serde(rename = "blitz")]
    Blitz,
    #[serde(rename = "rapid")]
    Rapid,
    #[serde(rename = "daily")]
    Daily,
    #[serde(rename = "-")]
    Unknown,
}

impl Speed {
    /// All buckets in display order (matches the notebooks' `SPEEDS`).
    pub const ALL: [Speed; 5] = [
        Speed::Bullet,
        Speed::Blitz,
        Speed::Rapid,
        Speed::Daily,
        Speed::Unknown,
    ];

    /// JSON/payload name for the bucket.
    pub fn as_str(self) -> &'static str {
        match self {
            Speed::Bullet => "bullet",
            Speed::Blitz => "blitz",
            Speed::Rapid => "rapid",
            Speed::Daily => "daily",
            Speed::Unknown => "-",
        }
    }
}

/// Which side the player sat on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Color {
    White,
    Black,
}

/// A single game from the player's perspective.
#[derive(Clone, Debug)]
pub struct Play {
    /// `end_time` — Unix seconds (UTC).
    pub ts: i64,
    pub rated: bool,
    pub speed: Speed,
    pub outcome: Outcome,
    pub opponent: String,
    pub opponent_title: String,
    pub my_rating: Option<i64>,
    pub opp_rating: Option<i64>,
    pub color: Color,
    /// Decoded ECO opening name, when the game had an `eco` URL.
    pub opening: Option<String>,
}

/// Round a score to the 4 decimals used in the notebook payloads.
pub(crate) fn round4(score: f64) -> f64 {
    (score * 10000.0).round() / 10000.0
}

/// Wins/draws/losses aggregate with score = (W + ½D) / N.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Wdl {
    pub games: i64,
    pub wins: i64,
    pub draws: i64,
    pub losses: i64,
    pub score: f64,
}

impl Wdl {
    pub fn add(&mut self, outcome: Outcome) {
        self.games += 1;
        match outcome {
            Outcome::Win => self.wins += 1,
            Outcome::Draw => self.draws += 1,
            Outcome::Loss => self.losses += 1,
        }
        self.score = if self.games == 0 {
            0.0
        } else {
            round4((self.wins as f64 + 0.5 * self.draws as f64) / self.games as f64)
        };
    }
}
