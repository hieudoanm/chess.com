---
title: 'chess.com Wrapped (Rust Version)'
description:
  'Spotify-Wrapped-style yearly recaps of a Chess.com player — games,
  score, rating journey, streaks, nemesis/rival cards, favourite openings
  and monthly activity, rebuilt from the public game archives.'
author: 'hieudoan'
date: '2026-12-02'
order: 11
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'wrapped']
---

# chess.com Wrapped

Spotify Wrapped, but for chess.com. Six notebooks — `wrapped-2021.mars`
through `wrapped-2026.mars` — each rebuild one year of a player's public
game archives into a recap payload:

- **Totals** — games, wins/draws/losses, score %, rated games, unique
  opponents, games as White.
- **Rating journey** — min, max, and start→end rating across the year.
- **Streaks** — longest consecutive win and loss runs.
- **Opponents** — most-played opponent, nemesis (most losses), rival
  (losing record, 5+ games), best record (10+ games), and a top-10 table.
- **Openings & speeds** — favourite ECO opening and time control, plus the
  full speed mix.
- **Calendar** — busiest day, top weekday, top month, and a per-month
  W/D/L timeline.

Set `USER` and `YEAR` in the setup cell of any notebook, then run the cells
top to bottom. Payloads are written to `data/` as JSON for the static
site. The six notebooks are identical except for the `YEAR` constant —
the writeup below describes the shared structure.

Honest gaps: archives only contain _rated and casual games played on
chess.com_ — puzzles, lessons and games played elsewhere do not appear.
Draws are counted from the player's own result string (`draw`, `agreed`,
`repetition`, `insufficient`, `stalemate`, `timevsinsufficient`,
`50move`); everything else non-`win` is a loss.

## Setup

Imports and shared configuration. `YEAR` selects the archive year;
`MAX_WORKERS` bounds parallel archive fetches; `DATA_DIR` is where payloads
land. `DRAW_RESULTS` holds the exact draw set — the subtle part of the
whole analysis, since chess.com stores the *method* in each side's
`result` field rather than a clean win/draw/loss enum.

```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const YEAR: i64 = 2021;
const MAX_WORKERS: usize = 8;

const SPEEDS: [&str; 5] = ["bullet", "blitz", "rapid", "daily", "-"];
const WEEKDAYS: [&str; 7] = [
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
];
const DRAW_RESULTS: [&str; 7] = [
    "draw", "agreed", "repetition", "insufficient", "stalemate",
    "timevsinsufficient", "50move",
];
```

### `outcome_for` semantics

Chess.com stores the method in each side's `result` field: the winner's is
literally `"win"`, the loser's names how the game ended (`"checkmated"`,
`"resigned"`, `"timeout"`, `"abandoned"`, ...), and draws use `"draw"`,
`"agreed"`, `"repetition"`, `"insufficient"`, `"stalemate"`,
`"timevsinsufficient"` or `"50move"`. Getting this wrong silently turns
every draw into a loss.

```rust
fn outcome_for(player_result: &str) -> &'static str {
    if player_result == "win" {
        "win"
    } else if DRAW_RESULTS.contains(&player_result) {
        "draw"
    } else {
        "loss"
    }
}
```

The rest of the helper layer matches the notebook family: `jget`/`jstr`/
`ji64` are null-safe JSON accessors, `ureq` does the GETs (chess.com
requires a User-Agent header), `speed_of` buckets time controls,
`opening_name` title-cases ECO slugs, and `ymd_hms`/`civil_from_days`/
`weekday` do all date math without chrono — Howard Hinnant's
civil-from-days algorithm keeps the dependency list at `serde_json` +
`ureq`.

## Fetch the year's archives

`GET /player/{user}` resolves the canonical username and `GET
/player/{user}/games/archives` lists every monthly archive URL. Only URLs
containing `/{YEAR}/` are kept — that filter is what turns one notebook
into six independent recaps.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = jstr(&profile, "username").to_string();
let arch_resp = get_json(&format!("{BASE}/player/{canonical}/games/archives"));
let all_archives: Vec<String> = jget(&arch_resp, "archives")
    .as_array()
    .map(|a| a.iter().filter_map(|u| u.as_str().map(String::from)).collect())
    .unwrap_or_default();
all_archives.sort();
let archives: Vec<String> = all_archives
    .iter()
    .filter(|u| u.contains(&format!("/{YEAR}/")))
    .cloned()
    .collect();
```

## Scan archives into play records

`scan_archive` flattens each monthly archive into a `Play` struct:
timestamp, rated flag, speed bucket, outcome, opponent username/title and
ratings, colour, and decoded opening name. Archives are fetched in
parallel with `par_map`, a scoped-thread work-stealing map — no rayon, no
async runtime.

```rust
struct Play {
    ts: i64,
    rated: bool,
    speed: &'static str,
    outcome: &'static str,
    opponent: String,
    opponent_title: String,
    my_rating: Option<i64>,
    opp_rating: Option<i64>,
    color: &'static str,
    opening: Option<String>,
}
```

Plays are filtered again on the UTC year of `ts` — monthly archives line
up with calendar months, but `end_time` can spill a few hours across a
boundary, and streaks depend on order.

## Headline totals and rating journey

A small `Wdl` accumulator counts wins/draws/losses and the score
(`(W + ½D) / N`). `totals` adds rated-game count, unique opponents,
White-game count, and the first/last game dates. `rating` tracks min/max
plus start→end — the player's rating *after* each of their games, in
chronological order.

## Streaks and opponent cards

One pass builds consecutive win/loss runs (draws break both). A
`HashMap<String, Opp>` aggregates head-to-head records and produces four
headline cards:

- **top_opponent** — most games played against.
- **nemesis** — opponent with the most wins *against* you.
- **rival** — losing record (score < 50%) over 5+ games.
- **best_opponent** — highest score over 10+ games.

`top_opponents` ships the ten most-played opponents for the table.

## Openings, speeds and calendar

`HashMap` counters produce the remaining panels: favourite opening by ECO
frequency, speed mix, busiest day, top weekday, top month, and a
per-month W/D/L timeline.

## Write the payloads

Two JSON files under `data/` per year:

- `{user}_wrapped_{year}.json` — the full recap.
- `{user}_wrapped_{year}_summary.json` — the compact card stats.

## How it works

- Archives are monthly; only `/{year}/` URLs are fetched (`ureq` +
  `serde_json`, parallel via `std::thread::scope`).
- Outcome comes from the player's own `result` string — see the
  `outcome_for` cell for the exact draw set.
- Filenames embed the canonical username and year, so re-running for a
  different `USER`/`YEAR` never clobbers another recap.
- Python version: `mars/posts/python/wrapped-{year}.mars` — identical
  stats with `urllib` + `json` and `ThreadPoolExecutor`.
