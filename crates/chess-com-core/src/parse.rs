//! Tolerant parsing of chess.com public-API payloads into [`Play`] records.
//!
//! Mirrors the helpers in the Rust `.mars` notebooks: `speed_of`,
//! `outcome_for`, `opening_name`, and the archive `games[]` scan. Everything
//! here works on `serde_json::Value` and never panics on malformed input —
//! games that don't match the player or lack usable fields are skipped.

use serde_json::Value;

use crate::types::{Color, Outcome, Play, Speed};

/// Draw result strings from the chess.com API (see `outcome_for` in the
/// notebooks). Anything else that isn't `"win"` counts as a loss.
pub const DRAW_RESULTS: [&str; 7] = [
    "draw",
    "agreed",
    "repetition",
    "insufficient",
    "stalemate",
    "timevsinsufficient",
    "50move",
];

fn jget<'a>(v: &'a Value, k: &str) -> &'a Value {
    static NULL: Value = Value::Null;
    v.get(k).unwrap_or(&NULL)
}

fn jstr<'a>(v: &'a Value, k: &str) -> &'a str {
    jget(v, k).as_str().unwrap_or("")
}

fn ji64(v: &Value, k: &str) -> Option<i64> {
    jget(v, k).as_i64()
}

/// Bucket a `time_control` string ("600+0", "1/86400", ...) into a speed.
/// Non-numeric or empty base → [`Speed::Unknown`] (`"-"` in payloads).
pub fn speed_of(time_control: &str) -> Speed {
    let base = time_control.split('+').next().unwrap_or("").trim();
    if base.is_empty() || !base.bytes().all(|b| b.is_ascii_digit()) {
        return Speed::Unknown;
    }
    let secs: i64 = base.parse().unwrap_or(0);
    if secs < 180 {
        Speed::Bullet
    } else if secs < 600 {
        Speed::Blitz
    } else if secs < 900 {
        Speed::Rapid
    } else {
        Speed::Daily
    }
}

/// Map the player's own `result` string to an [`Outcome`].
pub fn outcome_for(player_result: &str) -> Outcome {
    if player_result == "win" {
        Outcome::Win
    } else if DRAW_RESULTS.contains(&player_result) {
        Outcome::Draw
    } else {
        Outcome::Loss
    }
}

/// Decode an ECO URL slug (e.g. `/opening/modern-defense-...`) to a name.
pub fn opening_name(eco_url: &str) -> Option<String> {
    let slug = eco_url.trim_end_matches('/').rsplit('/').next()?;
    if slug.is_empty() {
        return None;
    }
    let name = slug.replace('-', " ");
    let mut out = String::with_capacity(name.len());
    let mut cap = true;
    for ch in name.chars() {
        if cap {
            out.extend(ch.to_uppercase());
            cap = false;
        } else {
            out.push(ch);
        }
        if ch == ' ' {
            cap = true;
        }
    }
    Some(out)
}

/// Convert one archive `games[]` entry into a [`Play`], or `None` when the
/// game doesn't involve `username` (case-insensitive).
pub fn play_from_game(game: &Value, username: &str) -> Option<Play> {
    let white = jget(game, "white");
    let black = jget(game, "black");
    let wuser = jstr(white, "username").eq_ignore_ascii_case(username);
    let buser = jstr(black, "username").eq_ignore_ascii_case(username);
    if !(wuser || buser) {
        return None;
    }
    let (me, opp) = if wuser {
        (white, black)
    } else {
        (black, white)
    };
    let rated = match game.get("rated") {
        None => true,
        Some(v) => v.as_bool().unwrap_or(false),
    };
    Some(Play {
        ts: ji64(game, "end_time").unwrap_or(0),
        rated,
        speed: speed_of(jstr(game, "time_control")),
        outcome: outcome_for(jstr(me, "result")),
        opponent: jstr(opp, "username").to_string(),
        opponent_title: jstr(opp, "title").to_string(),
        my_rating: ji64(me, "rating"),
        opp_rating: ji64(opp, "rating"),
        color: if wuser { Color::White } else { Color::Black },
        opening: opening_name(jstr(game, "eco")),
    })
}

/// Flatten an archive response (`{ "games": [...] }`) into [`Play`]s.
pub fn plays_from_archive(data: &Value, username: &str) -> Vec<Play> {
    jget(data, "games")
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|g| play_from_game(g, username))
        .collect()
}

/// Keep only archive URLs belonging to `year` (`/{year}/` path segment).
pub fn archive_urls_for_year(archives: &[String], year: i64) -> Vec<String> {
    let needle = format!("/{year}/");
    archives
        .iter()
        .filter(|u| u.contains(&needle))
        .cloned()
        .collect()
}

/// Lowercase alphanumeric slug for payload filenames
/// (`RedEyesDarkness` → `redeyesdarkness`).
pub fn slugify(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}
