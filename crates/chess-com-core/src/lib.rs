//! chess-com-core — chess.com public-API parsing and Wrapped-style analysis.
//!
//! The crate is deliberately I/O-free (serde, serde_json only) so it can be
//! compiled to `wasm32-unknown-unknown` for in-browser analysis and shared
//! with the CLI. Callers supply raw JSON values; nothing here touches the
//! network or filesystem.
//!
//! The logic ports the Rust `.mars` notebooks in
//! `packages/landing/mars/posts/rust/` — stat definitions (speed buckets,
//! draw-result set, opponent card rules, score rounding) are identical.
//!
//! ```no_run
//! # fn demo(archive: &serde_json::Value) -> chess_com_core::WrappedReport {
//! let plays = chess_com_core::plays_from_archive(archive, "someuser");
//! chess_com_core::analyze(&plays, "SomeUser", 2025, "2025-01-01T00:00:00+00:00")
//! # }
//! ```

mod analysis;
mod dates;
mod html;
mod markdown;
mod opponents;
mod parse;
mod payload;
mod report;
mod types;

pub use analysis::analyze;
pub use dates::{
    DateTime, WEEKDAYS, civil_from_days, fmt_date, in_year, month_key, weekday, ymd_hms,
};
pub use parse::{
    DRAW_RESULTS, archive_urls_for_year, opening_name, outcome_for, play_from_game,
    plays_from_archive, slugify, speed_of,
};
pub use payload::{
    Calendar, CountEntry, MonthRow, Openings, OpponentEntry, Opponents, RatingSummary, SpeedCounts,
    Speeds, Streaks, Totals, WrappedReport, WrappedSummary,
};
pub use report::{render_html, render_markdown, render_text};
pub use types::{Color, Outcome, Play, Speed, Wdl};
