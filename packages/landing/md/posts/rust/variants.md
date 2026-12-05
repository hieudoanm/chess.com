---
title: 'chess.com Variants (Rust Version)'
description:
  'Performance across Chess.com variants — standard, Chess960, and whatever else
  the stats endpoint reports — plus tactics and Puzzle Rush, from the public
  API.'
author: 'hieudoan'
date: '2026-12-01'
order: 7
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'variants']
---

# chess.com Variants

Chess.com tracks ratings separately for every variant and time control —
standard chess in four speeds, Chess960, and (for players who try them)
Crazyhouse, Horde, King of the Hill and more, plus the Puzzle Rush and Tactics
trainers. This notebook reads `GET /player/{user}/stats` and rebuilds the full
variant picture:

- **Section map** — every stats section decoded into `variant` + `speed`
  (`chess960_daily` → Chess960 / daily).
- **Variant rollup** — W/D/L and best/last rating aggregated per variant across
  its time controls.
- **Speed matrix** — last rating per variant × speed, so a player's
  bullet-vs-rapid gap is visible per ruleset.
- **Tactics & Puzzle Rush** — the trainer sections the stats endpoint publishes
  separately (`highest`/`lowest` tactics rating, best Puzzle Rush score).
- **Rating deltas** — best-ever rating minus current rating per section, i.e.
  how far below peak each pool sits.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: the stats endpoint publishes only aggregates — last/best rating and
W/D/L per section — so there is no per-game variant history here. Variant
_games_ do appear in the monthly archives, but the archive JSON does not tag
them; this notebook stays stats-only.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `DATA_DIR` is where payloads are written. `SPEED_SUFFIXES`
lists the recognised speed tails used to split a stats section name into variant
and speed; `TRAINER_SECTIONS` names the non-chess sections handled separately.

Helpers match the other chess.com notebooks: `jget`/`jstr`/`ji64` typed JSON
accessors, `civil_from_days`/`ymd_hms`/`iso_now` date math without chrono,
`pyround` banker's rounding, `get_json` the GET wrapper, `fmt_date` epoch →
`YYYY-MM-DD`.

```rust
use std::collections::HashMap;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
let data_dir = std::env::current_dir().unwrap().join("data");
std::fs::create_dir_all(&data_dir).unwrap();

// Speed tails recognised in stats section names, longest first so
// "bullet" is not shadowed by a shorter suffix.
const SPEED_SUFFIXES: [&str; 5] = ["_daily", "_rapid", "_blitz", "_bullet", "_standard"];
const TRAINER_SECTIONS: [&str; 2] = ["tactics", "puzzle_rush"];

fn jget<'a>(v: &'a serde_json::Value, k: &str) -> &'a serde_json::Value {
    static NULL: serde_json::Value = serde_json::Value::Null;
    v.get(k).unwrap_or(&NULL)
}

fn jstr<'a>(v: &'a serde_json::Value, k: &str) -> &'a str {
    jget(v, k).as_str().unwrap_or("")
}

fn ji64(v: &serde_json::Value, k: &str) -> Option<i64> {
    jget(v, k).as_i64()
}

// Howard Hinnant's civil-from-days algorithm — no chrono needed.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn ymd_hms(ts: i64) -> (i64, u32, u32, u32, u32, u32) {
    let days = ts.div_euclid(86400);
    let secs = ts.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    (y, m, d, (secs / 3600) as u32, (secs % 3600 / 60) as u32, (secs % 60) as u32)
}

fn iso_now() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() as i64;
    let (y, mo, d, h, mi, s) = ymd_hms(secs);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}+00:00")
}

fn pyround(x: f64) -> f64 {
    let f = x.floor();
    let diff = x - f;
    if diff > 0.5 {
        f + 1.0
    } else if diff < 0.5 {
        f
    } else if (f as i64) % 2 == 0 {
        f
    } else {
        f + 1.0
    }
}

fn r1(x: f64) -> f64 {
    pyround(x * 10.0) / 10.0
}
```

### `get_json` and `fmt_date`

The GET wrapper centralises the User-Agent chess.com requires; `fmt_date`
renders epoch seconds as `YYYY-MM-DD` for the `last`/`best` timestamps each
section carries.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-variants-notebook/0.1")
        .timeout(Duration::from_secs(60))
        .call()
        .ok()?
        .into_json()
        .ok()
}

fn get_json(url: &str) -> serde_json::Value {
    get_json_opt(url).expect("get_json failed")
}

fn fmt_date(seconds: i64) -> String {
    let (y, m, d, ..) = ymd_hms(seconds);
    format!("{y:04}-{m:02}-{d:02}")
}
```

### `split_section` and `variant_label`

`split_section` decodes a stats key into `(variant, speed)`: it strips a
recognised speed suffix (`_daily`, `_rapid`, `_blitz`, `_bullet`, `_standard`)
and treats whatever remains as the variant name. Sections with no speed tail —
`tactics`, `puzzle_rush` — return speed `"-"`. `variant_label` prettifies the
slug (`chess960` → `Chess960`, `king_of_the_hill` → `King of the Hill`).

```rust
fn split_section(key: &str) -> (String, String) {
    for suffix in SPEED_SUFFIXES {
        if let Some(variant) = key.strip_suffix(suffix) {
            return (variant.to_string(), suffix[1..].to_string());
        }
    }
    (key.to_string(), "-".to_string())
}

fn py_capitalize(w: &str) -> String {
    let mut c = w.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + &c.as_str().to_lowercase(),
        None => String::new(),
    }
}

fn variant_label(variant: &str) -> String {
    variant
        .split('_')
        .filter(|w| !w.is_empty())
        .map(py_capitalize)
        .collect::<Vec<_>>()
        .join(" ")
}
```

## Fetch profile and stats

`GET /player/{user}` gives the canonical username; `GET /player/{user}/stats`
returns an object keyed by section. Each chess section carries `last` (current
rating, RD, last-played date), `best` (peak rating and the game URL) and
`record` (W/D/L, plus `time_per_move`/`timeout_percent` on daily sections).
Trainer sections have their own shapes handled later.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = profile
    .get("username")
    .and_then(|v| v.as_str())
    .unwrap_or(USER)
    .to_string();
println!("Player: {} ({})", canonical, jstr(&profile, "name"));

let stats = get_json(&format!("{BASE}/player/{canonical}/stats"));
let mut section_names: Vec<String> = stats
    .as_object()
    .map(|o| o.keys().cloned().collect())
    .unwrap_or_default();
section_names.sort();
println!("Stats sections: {}", section_names.len());
for s in &section_names {
    println!("  {s}");
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Stats sections: 7
  chess960_daily
  chess_blitz
  chess_bullet
  chess_daily
  chess_rapid
  puzzle_rush
  tactics
```

## Normalise sections into records

`Section` flattens one stats object: variant, speed, last/best rating with
dates, W/D/L record, and the trainer-only fields left as optional. Chess
sections are separated from `TRAINER_SECTIONS` so tactics and Puzzle Rush can be
analysed on their own terms.

```rust
#[derive(Clone)]
struct Section {
    key: String,
    variant: String,
    speed: String,
    last_rating: i64,
    last_rd: i64,
    last_date: i64,
    last_date_str: String,
    best_rating: i64,
    best_date: i64,
    wins: i64,
    draws: i64,
    losses: i64,
    time_per_move: i64,
    timeout_percent: i64,
}

let mut chess_sections: Vec<Section> = Vec::new();
let mut trainer_sections: Vec<(String, serde_json::Value)> = Vec::new();

if let Some(obj) = stats.as_object() {
    for (key, sec) in obj {
        if TRAINER_SECTIONS.contains(&key.as_str()) {
            trainer_sections.push((key.clone(), sec.clone()));
            continue;
        }
        let (variant, speed) = split_section(key);
        let last = jget(sec, "last");
        let best = jget(sec, "best");
        let record = jget(sec, "record");
        let last_date = ji64(last, "date").unwrap_or(0);
        chess_sections.push(Section {
            key: key.clone(),
            variant,
            speed,
            last_rating: ji64(last, "rating").unwrap_or(0),
            last_rd: ji64(last, "rd").unwrap_or(0),
            last_date,
            last_date_str: if last_date == 0 { String::new() } else { fmt_date(last_date) },
            best_rating: ji64(best, "rating").unwrap_or(0),
            best_date: ji64(best, "date").unwrap_or(0),
            wins: ji64(record, "win").unwrap_or(0),
            draws: ji64(record, "draw").unwrap_or(0),
            losses: ji64(record, "loss").unwrap_or(0),
            time_per_move: ji64(record, "time_per_move").unwrap_or(0),
            timeout_percent: ji64(record, "timeout_percent").unwrap_or(0),
        });
    }
}
chess_sections.sort_by(|a, b| a.key.cmp(&b.key));
println!("Chess sections: {}, trainers: {}", chess_sections.len(), trainer_sections.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Stats sections: 7
  chess960_daily
  chess_blitz
  chess_bullet
  chess_daily
  chess_rapid
  puzzle_rush
  tactics
Chess sections: 5, trainers: 2
```

## Section table

`sections_table` is the per-section view sorted by variant then speed: key,
variant label, speed, last rating + RD, best rating, W/D/L, score, games played,
and `peak_delta` = best − last rating (how far below peak the pool currently
sits).

```rust
fn score_pct(s: &Section) -> f64 {
    let games = s.wins + s.draws + s.losses;
    if games == 0 {
        0.0
    } else {
        (s.wins as f64 + 0.5 * s.draws as f64) / games as f64
    }
}

let mut table_secs = chess_sections.clone();
table_secs.sort_by(|a, b| {
    a.variant.cmp(&b.variant).then_with(|| a.speed.cmp(&b.speed))
});

let sections_table: Vec<serde_json::Value> = table_secs
    .iter()
    .map(|s| {
        json!({
            "key": s.key.as_str(),
            "variant": variant_label(&s.variant),
            "variant_slug": s.variant.as_str(),
            "speed": s.speed.as_str(),
            "last_rating": s.last_rating,
            "rd": s.last_rd,
            "last_played": s.last_date_str.as_str(),
            "best_rating": s.best_rating,
            "best_date": if s.best_date == 0 { String::new() } else { fmt_date(s.best_date) },
            "wins": s.wins,
            "draws": s.draws,
            "losses": s.losses,
            "games": s.wins + s.draws + s.losses,
            "score_pct": r1(score_pct(s) * 100.0),
            "peak_delta": s.best_rating - s.last_rating,
            "time_per_move": s.time_per_move,
            "timeout_percent": s.timeout_percent,
        })
    })
    .collect();
println!("{}", serde_json::to_string_pretty(&sections_table).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Stats sections: 7
  chess960_daily
  chess_blitz
  chess_bullet
  chess_daily
  chess_rapid
  puzzle_rush
  tactics
Chess sections: 5, trainers: 2
[
  {
    "key": "chess_blitz",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "blitz",
    "last_rating": 2046,
    "rd": 69,
    "last_played": "2026-10-12",
    "best_rating": 2201,
    "best_date": "2025-12-31",
    "wins": 3161,
    "draws": 661,
    "losses": 2759,
    "games": 6581,
    "score_pct": 53.1,
    "peak_delta": 155,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_bullet",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "bullet",
    "last_rating": 2126,
    "rd": 17,
    "last_played": "2026-12-02",
    "best_rating": 2336,
    "best_date": "2026-10-03",
    "wins": 16284,
    "draws": 2366,
    "losses": 14774,
    "games": 33424,
    "score_pct": 52.3,
    "peak_delta": 210,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_daily",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "daily",
    "last_rating": 1273,
    "rd": 61,
    "last_played": "2024-07-31",
    "best_rating": 1309,
    "best_date": "2023-03-10",
    "wins": 37,
    "draws": 7,
    "losses": 18,
    "games": 62,
    "score_pct": 65.3,
    "peak_delta": 36,
    "time_per_move": 13341,
    "timeout_percent": 0
  },
  {
    "key": "chess_rapid",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "rapid",
    "last_rating": 2006,
    "rd": 41,
    "last_played": "2026-11-01",
    "best_rating": 2071,
    "best_date": "2025-05-19",
    "wins": 423,
    "draws": 96,
    "losses": 305,
    "games": 824,
    "score_pct": 57.2,
    "peak_delta": 65,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess960_daily",
    "variant": "Chess960",
    "variant_slug": "chess960",
    "speed": "daily",
    "last_rating": 747,
    "rd": 199,
    "last_played": "2023-05-11",
    "best_rating": 747,
    "best_date": "2023-05-11",
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "games": 5,
    "score_pct": 90.0,
    "peak_delta": 0,
    "time_per_move": 13341,
    "timeout_percent": 0
  }
]
```

## Variant rollup

`by_variant` aggregates sections sharing a variant slug: total games, W/D/L,
score, the best rating seen in any speed, the most recent `last_played`, and
per-speed last ratings kept as a nested map so the mini-app can render a matrix
without re-parsing.

```rust
#[derive(Default)]
struct VariantAgg {
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
    best_rating: i64,
    last_played: i64,
    speeds: HashMap<String, i64>,
    sections: Vec<String>,
}

let mut by_variant: HashMap<String, VariantAgg> = HashMap::new();
for s in &chess_sections {
    let agg = by_variant.entry(s.variant.clone()).or_default();
    agg.games += s.wins + s.draws + s.losses;
    agg.wins += s.wins;
    agg.draws += s.draws;
    agg.losses += s.losses;
    if s.best_rating > agg.best_rating {
        agg.best_rating = s.best_rating;
    }
    if s.last_date > agg.last_played {
        agg.last_played = s.last_date;
    }
    agg.speeds.insert(s.speed.clone(), s.last_rating);
    agg.sections.push(s.key.clone());
}

let speed_order = ["bullet", "blitz", "rapid", "daily", "standard", "-"];
let mut variant_names: Vec<String> = by_variant.keys().cloned().collect();
variant_names.sort_by(|a, b| {
    // standard chess first, then alphabetical
    let rank = |v: &str| if v == "chess" { 0 } else { 1 };
    rank(a).cmp(&rank(b)).then_with(|| a.cmp(b))
});

let mut by_variant_json = serde_json::Map::new();
for v in &variant_names {
    let agg = &by_variant[v];
    let mut speeds = serde_json::Map::new();
    for sp in speed_order {
        if let Some(r) = agg.speeds.get(sp) {
            speeds.insert(sp.to_string(), json!(r));
        }
    }
    // any speeds outside the known order
    let mut extra: Vec<&String> = agg.speeds.keys().filter(|k| !speed_order.contains(&k.as_str())).collect();
    extra.sort();
    for sp in extra {
        speeds.insert(sp.clone(), json!(agg.speeds[sp]));
    }
    by_variant_json.insert(variant_label(v), json!({
        "slug": v.as_str(),
        "games": agg.games,
        "wins": agg.wins,
        "draws": agg.draws,
        "losses": agg.losses,
        "score_pct": if agg.games == 0 { 0.0 } else { r1((agg.wins as f64 + 0.5 * agg.draws as f64) / agg.games as f64 * 100.0) },
        "best_rating": agg.best_rating,
        "last_played": if agg.last_played == 0 { String::new() } else { fmt_date(agg.last_played) },
        "speeds": speeds,
        "sections": agg.sections,
    }));
}
println!("{}", serde_json::to_string_pretty(&serde_json::Value::Object(by_variant_json.clone())).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Stats sections: 7
  chess960_daily
  chess_blitz
  chess_bullet
  chess_daily
  chess_rapid
  puzzle_rush
  tactics
Chess sections: 5, trainers: 2
[
  {
    "key": "chess_blitz",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "blitz",
    "last_rating": 2046,
    "rd": 69,
    "last_played": "2026-10-12",
    "best_rating": 2201,
    "best_date": "2025-12-31",
    "wins": 3161,
    "draws": 661,
    "losses": 2759,
    "games": 6581,
    "score_pct": 53.1,
    "peak_delta": 155,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_bullet",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "bullet",
    "last_rating": 2126,
    "rd": 17,
    "last_played": "2026-12-02",
    "best_rating": 2336,
    "best_date": "2026-10-03",
    "wins": 16284,
    "draws": 2366,
    "losses": 14774,
    "games": 33424,
    "score_pct": 52.3,
    "peak_delta": 210,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_daily",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "daily",
    "last_rating": 1273,
    "rd": 61,
    "last_played": "2024-07-31",
    "best_rating": 1309,
    "best_date": "2023-03-10",
    "wins": 37,
    "draws": 7,
    "losses": 18,
    "games": 62,
    "score_pct": 65.3,
    "peak_delta": 36,
    "time_per_move": 13341,
    "timeout_percent": 0
  },
  {
    "key": "chess_rapid",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "rapid",
    "last_rating": 2006,
    "rd": 41,
    "last_played": "2026-11-01",
    "best_rating": 2071,
    "best_date": "2025-05-19",
    "wins": 423,
    "draws": 96,
    "losses": 305,
    "games": 824,
    "score_pct": 57.2,
    "peak_delta": 65,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess960_daily",
    "variant": "Chess960",
    "variant_slug": "chess960",
    "speed": "daily",
    "last_rating": 747,
    "rd": 199,
    "last_played": "2023-05-11",
    "best_rating": 747,
    "best_date": "2023-05-11",
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "games": 5,
    "score_pct": 90.0,
    "peak_delta": 0,
    "time_per_move": 13341,
    "timeout_percent": 0
  }
]
{
  "Chess": {
    "slug": "chess",
    "games": 40891,
    "wins": 19905,
    "draws": 3130,
    "losses": 17856,
    "score_pct": 52.5,
    "best_rating": 2336,
    "last_played": "2026-12-02",
    "speeds": {
      "bullet": 2126,
      "blitz": 2046,
      "rapid": 2006,
      "daily": 1273
    },
    "sections": [
      "chess_blitz",
      "chess_bullet",
      "chess_daily",
      "chess_rapid"
    ]
  },
  "Chess960": {
    "slug": "chess960",
    "games": 5,
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "score_pct": 90.0,
    "best_rating": 747,
    "last_played": "2023-05-11",
    "speeds": {
      "daily": 747
    },
    "sections": [
      "chess960_daily"
    ]
  }
}
```

## Trainer sections

`tactics` and `puzzle_rush` are not variant×speed sections — the stats endpoint
publishes their own shapes. `trainers` normalises whatever is present: for
tactics, `highest`/`lowest` rating with dates; for Puzzle Rush, `best` attempts
and score. Unknown trainer sections pass through verbatim so the payload stays
future-proof.

```rust
let mut trainers_json = serde_json::Map::new();
for (key, sec) in &trainer_sections {
    let mut entry = serde_json::Map::new();
    if key == "tactics" {
        for sub in ["highest", "lowest"] {
            let s = jget(sec, sub);
            let date = ji64(s, "date").unwrap_or(0);
            entry.insert(sub.to_string(), json!({
                "rating": ji64(s, "rating").unwrap_or(0),
                "date": if date == 0 { String::new() } else { fmt_date(date) },
            }));
        }
    } else if key == "puzzle_rush" {
        let best = jget(sec, "best");
        entry.insert("best".to_string(), json!({
            "score": ji64(best, "score").unwrap_or(0),
            "total_attempts": ji64(best, "total_attempts").unwrap_or(0),
        }));
        // keep any extra fields verbatim
        if let Some(obj) = sec.as_object() {
            for (k, v) in obj {
                if k != "best" {
                    entry.insert(k.clone(), v.clone());
                }
            }
        }
    } else {
        trainers_json.insert(key.clone(), sec.clone());
        continue;
    }
    trainers_json.insert(key.clone(), serde_json::Value::Object(entry));
}
println!("{}", serde_json::to_string_pretty(&serde_json::Value::Object(trainers_json.clone())).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Stats sections: 7
  chess960_daily
  chess_blitz
  chess_bullet
  chess_daily
  chess_rapid
  puzzle_rush
  tactics
Chess sections: 5, trainers: 2
[
  {
    "key": "chess_blitz",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "blitz",
    "last_rating": 2046,
    "rd": 69,
    "last_played": "2026-10-12",
    "best_rating": 2201,
    "best_date": "2025-12-31",
    "wins": 3161,
    "draws": 661,
    "losses": 2759,
    "games": 6581,
    "score_pct": 53.1,
    "peak_delta": 155,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_bullet",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "bullet",
    "last_rating": 2126,
    "rd": 17,
    "last_played": "2026-12-02",
    "best_rating": 2336,
    "best_date": "2026-10-03",
    "wins": 16284,
    "draws": 2366,
    "losses": 14774,
    "games": 33424,
    "score_pct": 52.3,
    "peak_delta": 210,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_daily",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "daily",
    "last_rating": 1273,
    "rd": 61,
    "last_played": "2024-07-31",
    "best_rating": 1309,
    "best_date": "2023-03-10",
    "wins": 37,
    "draws": 7,
    "losses": 18,
    "games": 62,
    "score_pct": 65.3,
    "peak_delta": 36,
    "time_per_move": 13341,
    "timeout_percent": 0
  },
  {
    "key": "chess_rapid",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "rapid",
    "last_rating": 2006,
    "rd": 41,
    "last_played": "2026-11-01",
    "best_rating": 2071,
    "best_date": "2025-05-19",
    "wins": 423,
    "draws": 96,
    "losses": 305,
    "games": 824,
    "score_pct": 57.2,
    "peak_delta": 65,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess960_daily",
    "variant": "Chess960",
    "variant_slug": "chess960",
    "speed": "daily",
    "last_rating": 747,
    "rd": 199,
    "last_played": "2023-05-11",
    "best_rating": 747,
    "best_date": "2023-05-11",
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "games": 5,
    "score_pct": 90.0,
    "peak_delta": 0,
    "time_per_move": 13341,
    "timeout_percent": 0
  }
]
{
  "Chess": {
    "slug": "chess",
    "games": 40891,
    "wins": 19905,
    "draws": 3130,
    "losses": 17856,
    "score_pct": 52.5,
    "best_rating": 2336,
    "last_played": "2026-12-02",
    "speeds": {
      "bullet": 2126,
      "blitz": 2046,
      "rapid": 2006,
      "daily": 1273
    },
    "sections": [
      "chess_blitz",
      "chess_bullet",
      "chess_daily",
      "chess_rapid"
    ]
  },
  "Chess960": {
    "slug": "chess960",
    "games": 5,
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "score_pct": 90.0,
    "best_rating": 747,
    "last_played": "2023-05-11",
    "speeds": {
      "daily": 747
    },
    "sections": [
      "chess960_daily"
    ]
  }
}
{
  "tactics": {
    "highest": {
      "rating": 2165,
      "date": "2026-11-27"
    },
    "lowest": {
      "rating": 1910,
      "date": "2026-05-25"
    }
  },
  "puzzle_rush": {
    "best": {
      "score": 47,
      "total_attempts": 50
    }
  }
}
```

## Summary

`summary` is the compact payload: variant count, section count, the
standard-chess speed ratings (bullet/blitz/rapid/daily last ratings), the
non-standard variants present, and trainer highlights.

```rust
let chess_last = |speed: &str| -> i64 {
    chess_sections
        .iter()
        .find(|s| s.variant == "chess" && s.speed == speed)
        .map(|s| s.last_rating)
        .unwrap_or(0)
};

let nonstandard: Vec<&str> = variant_names
    .iter()
    .filter(|v| v.as_str() != "chess")
    .map(|v| variant_label(v).leak() as &str)
    .collect();

let summary = json!({
    "player": canonical.as_str(),
    "variants": by_variant.len(),
    "sections": chess_sections.len(),
    "chess": {
        "bullet": chess_last("bullet"),
        "blitz": chess_last("blitz"),
        "rapid": chess_last("rapid"),
        "daily": chess_last("daily"),
    },
    "nonstandard_variants": nonstandard,
    "trainers": trainer_sections.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>(),
    "generated": iso_now(),
});
println!("{}", serde_json::to_string_pretty(&summary).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Stats sections: 7
  chess960_daily
  chess_blitz
  chess_bullet
  chess_daily
  chess_rapid
  puzzle_rush
  tactics
Chess sections: 5, trainers: 2
[
  {
    "key": "chess_blitz",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "blitz",
    "last_rating": 2046,
    "rd": 69,
    "last_played": "2026-10-12",
    "best_rating": 2201,
    "best_date": "2025-12-31",
    "wins": 3161,
    "draws": 661,
    "losses": 2759,
    "games": 6581,
    "score_pct": 53.1,
    "peak_delta": 155,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_bullet",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "bullet",
    "last_rating": 2126,
    "rd": 17,
    "last_played": "2026-12-02",
    "best_rating": 2336,
    "best_date": "2026-10-03",
    "wins": 16284,
    "draws": 2366,
    "losses": 14774,
    "games": 33424,
    "score_pct": 52.3,
    "peak_delta": 210,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_daily",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "daily",
    "last_rating": 1273,
    "rd": 61,
    "last_played": "2024-07-31",
    "best_rating": 1309,
    "best_date": "2023-03-10",
    "wins": 37,
    "draws": 7,
    "losses": 18,
    "games": 62,
    "score_pct": 65.3,
    "peak_delta": 36,
    "time_per_move": 13341,
    "timeout_percent": 0
  },
  {
    "key": "chess_rapid",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "rapid",
    "last_rating": 2006,
    "rd": 41,
    "last_played": "2026-11-01",
    "best_rating": 2071,
    "best_date": "2025-05-19",
    "wins": 423,
    "draws": 96,
    "losses": 305,
    "games": 824,
    "score_pct": 57.2,
    "peak_delta": 65,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess960_daily",
    "variant": "Chess960",
    "variant_slug": "chess960",
    "speed": "daily",
    "last_rating": 747,
    "rd": 199,
    "last_played": "2023-05-11",
    "best_rating": 747,
    "best_date": "2023-05-11",
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "games": 5,
    "score_pct": 90.0,
    "peak_delta": 0,
    "time_per_move": 13341,
    "timeout_percent": 0
  }
]
{
  "Chess": {
    "slug": "chess",
    "games": 40891,
    "wins": 19905,
    "draws": 3130,
    "losses": 17856,
    "score_pct": 52.5,
    "best_rating": 2336,
    "last_played": "2026-12-02",
    "speeds": {
      "bullet": 2126,
      "blitz": 2046,
      "rapid": 2006,
      "daily": 1273
    },
    "sections": [
      "chess_blitz",
      "chess_bullet",
      "chess_daily",
      "chess_rapid"
    ]
  },
  "Chess960": {
    "slug": "chess960",
    "games": 5,
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "score_pct": 90.0,
    "best_rating": 747,
    "last_played": "2023-05-11",
    "speeds": {
      "daily": 747
    },
    "sections": [
      "chess960_daily"
    ]
  }
}
{
  "tactics": {
    "highest": {
      "rating": 2165,
      "date": "2026-11-27"
    },
    "lowest": {
      "rating": 1910,
      "date": "2026-05-25"
    }
  },
  "puzzle_rush": {
    "best": {
      "score": 47,
      "total_attempts": 50
    }
  }
}
{
  "player": "redeyesdarknessmetaldrago",
  "variants": 2,
  "sections": 5,
  "chess": {
    "bullet": 2126,
    "blitz": 2046,
    "rapid": 2006,
    "daily": 1273
  },
  "nonstandard_variants": [
    "Chess960"
  ],
  "trainers": [
    "tactics",
    "puzzle_rush"
  ],
  "generated": "2026-12-03T01:31:01+00:00"
}
```

## Write the payloads

Two JSON files under `data/`: `{user}_variants.json` is the full report — every
section row, the variant rollup, trainer details and the summary — while
`{user}_variants_summary.json` is the slim aggregate a static mini-app would
consume.

```rust
let slug = canonical.to_lowercase().replace(|c: char| !c.is_ascii_alphanumeric(), "");

let player_json = json!({
    "username": canonical.as_str(),
    "name": jstr(&profile, "name"),
    "country": jstr(&profile, "country"),
    "url": jstr(&profile, "url"),
});

let payload = json!({
    "player": player_json,
    "summary": summary,
    "sections": sections_table,
    "by_variant": by_variant_json,
    "trainers": trainers_json,
});

let out = data_dir.join(format!("{slug}_variants.json"));
std::fs::write(&out, serde_json::to_string_pretty(&payload).unwrap() + "
").unwrap();
println!("{}", out.display());

let slim = json!({
    "player": canonical.as_str(),
    "summary": jget(&payload, "summary"),
    "by_variant": jget(&payload, "by_variant"),
});
let out2 = data_dir.join(format!("{slug}_variants_summary.json"));
std::fs::write(&out2, serde_json::to_string_pretty(&slim).unwrap() + "
").unwrap();
println!("{}", out2.display());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Stats sections: 7
  chess960_daily
  chess_blitz
  chess_bullet
  chess_daily
  chess_rapid
  puzzle_rush
  tactics
Chess sections: 5, trainers: 2
[
  {
    "key": "chess_blitz",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "blitz",
    "last_rating": 2046,
    "rd": 69,
    "last_played": "2026-10-12",
    "best_rating": 2201,
    "best_date": "2025-12-31",
    "wins": 3161,
    "draws": 661,
    "losses": 2759,
    "games": 6581,
    "score_pct": 53.1,
    "peak_delta": 155,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_bullet",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "bullet",
    "last_rating": 2126,
    "rd": 17,
    "last_played": "2026-12-02",
    "best_rating": 2336,
    "best_date": "2026-10-03",
    "wins": 16284,
    "draws": 2366,
    "losses": 14774,
    "games": 33424,
    "score_pct": 52.3,
    "peak_delta": 210,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_daily",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "daily",
    "last_rating": 1273,
    "rd": 61,
    "last_played": "2024-07-31",
    "best_rating": 1309,
    "best_date": "2023-03-10",
    "wins": 37,
    "draws": 7,
    "losses": 18,
    "games": 62,
    "score_pct": 65.3,
    "peak_delta": 36,
    "time_per_move": 13341,
    "timeout_percent": 0
  },
  {
    "key": "chess_rapid",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "rapid",
    "last_rating": 2006,
    "rd": 41,
    "last_played": "2026-11-01",
    "best_rating": 2071,
    "best_date": "2025-05-19",
    "wins": 423,
    "draws": 96,
    "losses": 305,
    "games": 824,
    "score_pct": 57.2,
    "peak_delta": 65,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess960_daily",
    "variant": "Chess960",
    "variant_slug": "chess960",
    "speed": "daily",
    "last_rating": 747,
    "rd": 199,
    "last_played": "2023-05-11",
    "best_rating": 747,
    "best_date": "2023-05-11",
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "games": 5,
    "score_pct": 90.0,
    "peak_delta": 0,
    "time_per_move": 13341,
    "timeout_percent": 0
  }
]
{
  "Chess": {
    "slug": "chess",
    "games": 40891,
    "wins": 19905,
    "draws": 3130,
    "losses": 17856,
    "score_pct": 52.5,
    "best_rating": 2336,
    "last_played": "2026-12-02",
    "speeds": {
      "bullet": 2126,
      "blitz": 2046,
      "rapid": 2006,
      "daily": 1273
    },
    "sections": [
      "chess_blitz",
      "chess_bullet",
      "chess_daily",
      "chess_rapid"
    ]
  },
  "Chess960": {
    "slug": "chess960",
    "games": 5,
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "score_pct": 90.0,
    "best_rating": 747,
    "last_played": "2023-05-11",
    "speeds": {
      "daily": 747
    },
    "sections": [
      "chess960_daily"
    ]
  }
}
{
  "tactics": {
    "highest": {
      "rating": 2165,
      "date": "2026-11-27"
    },
    "lowest": {
      "rating": 1910,
      "date": "2026-05-25"
    }
  },
  "puzzle_rush": {
    "best": {
      "score": 47,
      "total_attempts": 50
    }
  }
}
{
  "player": "redeyesdarknessmetaldrago",
  "variants": 2,
  "sections": 5,
  "chess": {
    "bullet": 2126,
    "blitz": 2046,
    "rapid": 2006,
    "daily": 1273
  },
  "nonstandard_variants": [
    "Chess960"
  ],
  "trainers": [
    "tactics",
    "puzzle_rush"
  ],
  "generated": "2026-12-03T01:31:02+00:00"
}
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_variants.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_variants_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
println!(
    "{}: {} variants, {} sections",
    canonical,
    by_variant.len(),
    chess_sections.len(),
);
for sp in ["bullet", "blitz", "rapid", "daily"] {
    println!("  chess {}: {}", sp, chess_last(sp));
}
for (k, sec) in &trainer_sections {
    println!("  trainer {k}: {}", serde_json::to_string(sec).unwrap());
}


// --- Markdown recap (rendered as tables in the exported post) ---
fn md_num(n: i64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

fn md_table(headers: &[&str], rows: &[Vec<String>]) -> String {
    let mut s = String::new();
    s.push_str("| ");
    s.push_str(&headers.join(" | "));
    s.push_str(" |\n|");
    for _ in headers {
        s.push_str(" --- |");
    }
    s.push('\n');
    for r in rows {
        s.push_str("| ");
        s.push_str(&r.join(" | "));
        s.push_str(" |\n");
    }
    s
}

fn jnum(v: &serde_json::Value, k: &str) -> String {
    v.get(k)
        .and_then(|x| x.as_i64())
        .map(|n| n.to_string())
        .unwrap_or_else(|| "-".into())
}

println!("\n### {canonical} — Variants\n");
let sp = ["bullet", "blitz", "rapid", "daily"];
let chess_rows: Vec<Vec<String>> = sp
    .iter()
    .map(|s| vec![s.to_string(), chess_last(s).to_string()])
    .collect();
println!("{}", md_table(&["Speed", "Last rating"], &chess_rows));

let st_rows: Vec<Vec<String>> = sections_table
    .iter()
    .map(|s| {
        vec![
            jstr(s, "variant").to_string(),
            jstr(s, "speed").to_string(),
            jget(s, "last_rating").to_string(),
            jget(s, "best_rating").to_string(),
            md_num(jget(s, "wins").as_i64().unwrap_or(0)),
            md_num(jget(s, "draws").as_i64().unwrap_or(0)),
            md_num(jget(s, "losses").as_i64().unwrap_or(0)),
            jget(s, "score_pct").to_string(),
            jget(s, "peak_delta").to_string(),
            jstr(s, "last_played").to_string(),
        ]
    })
    .collect();
if !st_rows.is_empty() {
    println!("\n### Sections\n");
    println!("{}", md_table(&["Variant", "Speed", "Last", "Best", "W", "D", "L", "Score %", "Peak Δ", "Last played"], &st_rows));
}

let bv_rows: Vec<Vec<String>> = by_variant_json
    .iter()
    .map(|(k, v)| {
        vec![
            k.clone(),
            md_num(jget(v, "games").as_i64().unwrap_or(0)),
            md_num(jget(v, "wins").as_i64().unwrap_or(0)),
            md_num(jget(v, "draws").as_i64().unwrap_or(0)),
            md_num(jget(v, "losses").as_i64().unwrap_or(0)),
            jget(v, "score_pct").to_string(),
            jget(v, "best_rating").to_string(),
            jstr(v, "last_played").to_string(),
        ]
    })
    .collect();
if !bv_rows.is_empty() {
    println!("\n### By variant\n");
    println!("{}", md_table(&["Variant", "Games", "W", "D", "L", "Score %", "Best", "Last played"], &bv_rows));
}

let tr_rows: Vec<Vec<String>> = trainers_json
    .iter()
    .map(|(k, v)| vec![k.clone(), serde_json::to_string(v).unwrap()])
    .collect();
if !tr_rows.is_empty() {
    println!("\n### Trainers\n");
    println!("{}", md_table(&["Trainer", "Data"], &tr_rows));
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Stats sections: 7
  chess960_daily
  chess_blitz
  chess_bullet
  chess_daily
  chess_rapid
  puzzle_rush
  tactics
Chess sections: 5, trainers: 2
[
  {
    "key": "chess_blitz",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "blitz",
    "last_rating": 2046,
    "rd": 69,
    "last_played": "2026-10-12",
    "best_rating": 2201,
    "best_date": "2025-12-31",
    "wins": 3161,
    "draws": 661,
    "losses": 2759,
    "games": 6581,
    "score_pct": 53.1,
    "peak_delta": 155,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_bullet",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "bullet",
    "last_rating": 2126,
    "rd": 17,
    "last_played": "2026-12-02",
    "best_rating": 2336,
    "best_date": "2026-10-03",
    "wins": 16284,
    "draws": 2366,
    "losses": 14774,
    "games": 33424,
    "score_pct": 52.3,
    "peak_delta": 210,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_daily",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "daily",
    "last_rating": 1273,
    "rd": 61,
    "last_played": "2024-07-31",
    "best_rating": 1309,
    "best_date": "2023-03-10",
    "wins": 37,
    "draws": 7,
    "losses": 18,
    "games": 62,
    "score_pct": 65.3,
    "peak_delta": 36,
    "time_per_move": 13341,
    "timeout_percent": 0
  },
  {
    "key": "chess_rapid",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "rapid",
    "last_rating": 2006,
    "rd": 41,
    "last_played": "2026-11-01",
    "best_rating": 2071,
    "best_date": "2025-05-19",
    "wins": 423,
    "draws": 96,
    "losses": 305,
    "games": 824,
    "score_pct": 57.2,
    "peak_delta": 65,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess960_daily",
    "variant": "Chess960",
    "variant_slug": "chess960",
    "speed": "daily",
    "last_rating": 747,
    "rd": 199,
    "last_played": "2023-05-11",
    "best_rating": 747,
    "best_date": "2023-05-11",
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "games": 5,
    "score_pct": 90.0,
    "peak_delta": 0,
    "time_per_move": 13341,
    "timeout_percent": 0
  }
]
{
  "Chess": {
    "slug": "chess",
    "games": 40891,
    "wins": 19905,
    "draws": 3130,
    "losses": 17856,
    "score_pct": 52.5,
    "best_rating": 2336,
    "last_played": "2026-12-02",
    "speeds": {
      "bullet": 2126,
      "blitz": 2046,
      "rapid": 2006,
      "daily": 1273
    },
    "sections": [
      "chess_blitz",
      "chess_bullet",
      "chess_daily",
      "chess_rapid"
    ]
  },
  "Chess960": {
    "slug": "chess960",
    "games": 5,
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "score_pct": 90.0,
    "best_rating": 747,
    "last_played": "2023-05-11",
    "speeds": {
      "daily": 747
    },
    "sections": [
      "chess960_daily"
    ]
  }
}
{
  "tactics": {
    "highest": {
      "rating": 2165,
      "date": "2026-11-27"
    },
    "lowest": {
      "rating": 1910,
      "date": "2026-05-25"
    }
  },
  "puzzle_rush": {
    "best": {
      "score": 47,
      "total_attempts": 50
    }
  }
}
{
  "player": "redeyesdarknessmetaldrago",
  "variants": 2,
  "sections": 5,
  "chess": {
    "bullet": 2126,
    "blitz": 2046,
    "rapid": 2006,
    "daily": 1273
  },
  "nonstandard_variants": [
    "Chess960"
  ],
  "trainers": [
    "tactics",
    "puzzle_rush"
  ],
  "generated": "2026-12-03T01:31:02+00:00"
}
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_variants.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_variants_summary.json
redeyesdarknessmetaldrago: 2 variants, 5 sections
  chess bullet: 2126
  chess blitz: 2046
  chess rapid: 2006
  chess daily: 1273
  trainer tactics: {"highest":{"rating":2165,"date":1795818026},"lowest":{"rating":1910,"date":1779678452}}
  trainer puzzle_rush: {"best":{"total_attempts":50,"score":47}}

### redeyesdarknessmetaldrago — Variants

| Speed | Last rating |
| --- | --- |
| bullet | 2126 |
| blitz | 2046 |
| rapid | 2006 |
| daily | 1273 |


### Sections

| Variant | Speed | Last | Best | W | D | L | Score % | Peak Δ | Last played |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Chess | blitz | 2046 | 2201 | 3,161 | 661 | 2,759 | 53.1 | 155 | 2026-10-12 |
| Chess | bullet | 2126 | 2336 | 16,284 | 2,366 | 14,774 | 52.3 | 210 | 2026-12-02 |
| Chess | daily | 1273 | 1309 | 37 | 7 | 18 | 65.3 | 36 | 2024-07-31 |
| Chess | rapid | 2006 | 2071 | 423 | 96 | 305 | 57.2 | 65 | 2026-11-01 |
| Chess960 | daily | 747 | 747 | 4 | 1 | 0 | 90.0 | 0 | 2023-05-11 |


### By variant

| Variant | Games | W | D | L | Score % | Best | Last played |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Chess | 40,891 | 19,905 | 3,130 | 17,856 | 52.5 | 2336 | 2026-12-02 |
| Chess960 | 5 | 4 | 1 | 0 | 90.0 | 747 | 2023-05-11 |


### Trainers

| Trainer | Data |
| --- | --- |
| tactics | {"highest":{"rating":2165,"date":"2026-11-27"},"lowest":{"rating":1910,"date":"2026-05-25"}} |
| puzzle_rush | {"best":{"score":47,"total_attempts":50}} |

()
```

## How it works

- `GET /player/{user}` resolves the canonical username;
  `GET /player/{user}/stats` returns one object per variant×speed section plus
  the `tactics` and `puzzle_rush` trainers.
- `split_section` decodes keys like `chess960_daily` into variant `chess960` +
  speed `daily`; unknown suffixes fall back to speed `-`.
- Chess sections roll up per variant (games, W/D/L, best rating, per-speed last
  ratings); trainer sections pass through with light normalisation.
- Payloads: `data/<user>_variants.json` (full report) and
  `data/<user>_variants_summary.json` (aggregates only).

Honest gaps: stats are aggregates only — no per-game variant history, no
opening-level variant splits, and sections the endpoint does not publish (e.g.
private pools) simply do not appear. Archive games are not tagged by variant in
the public JSON, so a game-level variant analysis is not possible from this
endpoint pair.
