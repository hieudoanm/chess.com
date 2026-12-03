//! chess-com-wasm — wasm-bindgen wrapper around `chess-com-core` for
//! in-browser analysis of chess.com archive JSON.
//!
//! Exposes `wrapped_from_archives(archives_json, username, year)` returning
//! the full Wrapped payload as a JSON string, and `count_games` for a quick
//! sanity check. `archives_json` is a JSON array of archive responses
//! (`{ "games": [...] }` objects, e.g. fetched client-side from
//! `api.chess.com/pub/player/{user}/games/archives/{year}/{month}/`).

use serde_json::Value;
use wasm_bindgen::prelude::*;

fn js_err(e: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&e.to_string())
}

/// Parse a JSON array of archive responses into plays for `username`.
fn plays_from_archives_json(
    archives_json: &str,
    username: &str,
) -> Result<Vec<chess_com_core::Play>, JsValue> {
    let value: Value = serde_json::from_str(archives_json).map_err(js_err)?;
    let archives = value.as_array().ok_or_else(|| {
        JsValue::from_str("archives_json must be a JSON array of archive objects")
    })?;
    Ok(archives
        .iter()
        .flat_map(|a| chess_com_core::plays_from_archive(a, username))
        .collect())
}

/// Build the full Wrapped report for `username` in `year`.
///
/// `archives_json` — JSON array of chess.com archive responses.
/// `username` — the player's Chess.com username (matched case-insensitively).
/// `year` — calendar year to analyse (UTC).
/// `generated_at` — ISO-8601 timestamp stamped into the payload.
///
/// Returns the `{user}_wrapped_{year}.json` payload as a JSON string.
#[wasm_bindgen]
pub fn wrapped_from_archives(
    archives_json: &str,
    username: &str,
    year: i64,
    generated_at: &str,
) -> Result<String, JsValue> {
    let plays = plays_from_archives_json(archives_json, username)?;
    let report = chess_com_core::analyze(&plays, username, year, generated_at);
    serde_json::to_string(&report).map_err(js_err)
}

/// Build the slim summary payload (`{user}_wrapped_{year}_summary.json`).
#[wasm_bindgen]
pub fn wrapped_summary_from_archives(
    archives_json: &str,
    username: &str,
    year: i64,
    generated_at: &str,
) -> Result<String, JsValue> {
    let plays = plays_from_archives_json(archives_json, username)?;
    let report = chess_com_core::analyze(&plays, username, year, generated_at);
    serde_json::to_string(&report.summary()).map_err(js_err)
}

/// Number of games found for `username` across the given archives (0 on
/// malformed input is *not* returned — malformed JSON throws).
#[wasm_bindgen]
pub fn count_games(archives_json: &str, username: &str) -> Result<u32, JsValue> {
    let plays = plays_from_archives_json(archives_json, username)?;
    Ok(plays.len() as u32)
}
