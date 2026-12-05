---
title: 'chess.com Stalkers (Rust Version)'
description:
  'An opponent scouting report for a Chess.com player — opening repertoire,
  nemesis detection, time trouble, psychological profile and a predictability
  score, computed from the public API.'
author: 'hieudoan'
date: '2026-11-30'
order: 4
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'chessstalker']
---

# chess.com Stalkers

What would an opponent's scouting report on a Chess.com player look like?
Inspired by [chessstalker.com](https://chessstalker.com/) — which analyses
openings, weaknesses, blunder patterns, psychological profile, nemeses and
predictability for any Lichess/Chess.com/FIDE player — this notebook rebuilds
the scoutable parts of that report from the public chess.com API alone:

- **Opening repertoire** — every ECO opening faced, with W/D/L and share.
- **Nemesis detection** — the opponents you lose to most often.
- **Time trouble** — results by time control and how your losses happen (flag,
  resignation, mate, abandonment).
- **Psychological profile** — performance after losses, win/loss streaks, rating
  collapses and record against higher-rated opponents.
- **Predictability score** — how concentrated the opening repertoire is.
- **Head-to-head context** — record by opponent rating band.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps vs chessstalker.com: the public API exposes no engine evaluations,
so true blunder/mistake counts and engine-backed "common blunders" are
impossible — per-game accuracies exist for only a minority of games and are used
where present. There is also no move list in the archive JSON beyond the PGN, so
no twin bot and no deep psychological modelling — the psychology section is
built from results, ratings and streaks only.

## Setup

Imports and shared configuration. `USER` is the Chess.com username to analyse;
`BASE` is the public API root. The constants tune the analysis: `MIN_OPP_GAMES`
is the minimum head-to-head length before an opponent can appear in the nemesis
ranking, `OPENING_MIN_GAMES` gates the best/worst opening tables, and `DATA_DIR`
is where payloads are written (relative to the notebook's working directory).

The helper functions wrap the repetitive parts: `get_json` does an
authenticated-style GET with a User-Agent (the API requires one), `fmt_date`
converts epoch seconds to `YYYY-MM-DD`, `speed_of` buckets a `base+increment`
time control into bullet/blitz/rapid/daily, and `opening_name` turns an ECO URL
slug into a readable opening title.

`outcome_for` classifies a game from the user's side using **both** players'
`result` fields — this matters because chess.com reports the _method_ on the
losing side (`timeout`, `resigned`, `checkmated`, `abandoned`) while the
winner's result is simply `"win"`. `wdl` is the standard
games/wins/draws/losses/score rollup used everywhere below. The
`WIN_RESULTS`/`DRAW_RESULTS`/`LOSS_METHODS` sets encode those semantics once.

```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const MAX_WORKERS: usize = 8;
const MIN_OPP_GAMES: i64 = 5;       // minimum games for nemesis / score rankings
const OPENING_MIN_GAMES: i64 = 10;  // minimum games for best/worst opening tables
let data_dir = std::env::current_dir().unwrap().join("data");
std::fs::create_dir_all(&data_dir).unwrap();

// chess.com per-side result semantics (verified against the archive JSON):
// the winner's result is "win"; the loser's result names the method
// ("timeout", "resigned", "checkmated", "abandoned"); both sides share the
// draw method on draws ("repetition", "agreed", "insufficient", ...).
const WIN_RESULTS: [&str; 3] = ["win", "won", "variantwin"];
const DRAW_RESULTS: [&str; 6] = ["agreed", "repetition", "insufficient",
    "startingposition", "stalemate", "timevsinsufficient"];
const LOSS_METHODS: [&str; 4] = ["timeout", "resigned", "checkmated", "abandoned"];
const SPEEDS: [&str; 5] = ["bullet", "blitz", "rapid", "daily", "-"];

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

// Python's round() is banker's rounding — replicate for identical scores.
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

fn r4(x: f64) -> f64 {
    pyround(x * 10000.0) / 10000.0
}

fn commas(n: i64) -> String {
    let s = n.to_string();
    let neg = s.starts_with('-');
    let digits = if neg { &s[1..] } else { &s[..] };
    let mut out = String::new();
    if neg {
        out.push('-');
    }
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}
```

### `get_json`

Thin GET wrapper — centralises the User-Agent header chess.com requires and the
JSON decoding.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-stalkers-notebook/0.1")
        .timeout(Duration::from_secs(60))
        .call()
        .ok()?
        .into_json()
        .ok()
}

fn get_json(url: &str) -> serde_json::Value {
    get_json_opt(url).expect("get_json failed")
}
```

### `fmt_date`

Convert epoch seconds to `YYYY-MM-DD` — the date format used across every
record.

```rust
fn fmt_date(seconds: i64) -> String {
    let (y, m, d, ..) = ymd_hms(seconds);
    format!("{y:04}-{m:02}-{d:02}")
}
```

### `speed_of`

Classify a `base+increment` time control as bullet/blitz/rapid/daily — the speed
buckets used for the time-trouble analysis.

```rust
fn speed_of(time_control: &str) -> &'static str {
    let base = time_control.split('+').next().unwrap_or("").trim();
    if base.is_empty() || !base.bytes().all(|b| b.is_ascii_digit()) {
        return "-";
    }
    let secs: i64 = base.parse().unwrap_or(0);
    if secs < 180 {
        "bullet"
    } else if secs < 600 {
        "blitz"
    } else if secs < 900 {
        "rapid"
    } else {
        "daily"
    }
}
```

### `opening_name`

Decode an ECO URL slug into a readable opening title by splitting on dashes and
capitalising.

```rust
fn py_capitalize(w: &str) -> String {
    let mut c = w.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + &c.as_str().to_lowercase(),
        None => String::new(),
    }
}

fn opening_name(eco_url: &str) -> String {
    let slug = eco_url.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    let name: Vec<String> = slug
        .split('-')
        .filter(|w| !w.is_empty())
        .map(py_capitalize)
        .collect();
    if name.is_empty() {
        "?".to_string()
    } else {
        name.join(" ")
    }
}
```

### `outcome_for`

Classify a game from the user's perspective using **both** players' `result`
fields: the winner's result is `"win"`, the loser's names the method (`timeout`,
`resigned`, `checkmated`, `abandoned`), and draws share a draw-method string.
Verified against live archive data — this is what makes the loss-method
breakdown possible.

```rust
fn outcome_for(user_result: &str, opp_result: &str) -> &'static str {
    if WIN_RESULTS.contains(&user_result) {
        "win"
    } else if WIN_RESULTS.contains(&opp_result) {
        "loss"
    } else if DRAW_RESULTS.contains(&user_result) || DRAW_RESULTS.contains(&opp_result) {
        "draw"
    } else {
        "loss"
    }
}
```

### `wdl`

Standard rollup — games / wins / draws / losses plus score (wins + half draws
over games).

```rust
#[derive(Clone, Default)]
struct Wdl {
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
}

impl Wdl {
    fn add(&mut self, outcome: &str) {
        self.games += 1;
        match outcome {
            "win" => self.wins += 1,
            "draw" => self.draws += 1,
            _ => self.losses += 1,
        }
    }
}

fn wdl_json(w: &Wdl) -> serde_json::Value {
    json!({
        "games": w.games, "wins": w.wins, "draws": w.draws,
        "losses": w.losses,
        "score": if w.games == 0 { 0.0 } else {
            r4((w.wins as f64 + 0.5 * w.draws as f64) / w.games as f64)
        },
    })
}
```

## Fetch the player profile and archive list

Two cheap calls establish the analysis target: `GET /player/{user}` gives the
canonical username and profile card, and `GET /player/{user}/stats` yields the
current rating per time control (bullet/blitz/rapid/daily are separate rating
pools on chess.com). The archives endpoint then lists every monthly game archive
the player has — for an active account this is 50+ archives covering tens of
thousands of games.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = profile
    .get("username")
    .and_then(|v| v.as_str())
    .unwrap_or(USER)
    .to_string();
let player_info = json!({
    "name": jstr(&profile, "name"),
    "username": canonical.as_str(),
    "country": jstr(&profile, "country"),
    "joined": ji64(&profile, "joined").unwrap_or(0),
    "last_online": ji64(&profile, "last_online").unwrap_or(0),
    "status": jstr(&profile, "status"),
    "url": jstr(&profile, "url"),
    "avatar": jstr(&profile, "avatar"),
});

let stats_resp = get_json(&format!("{BASE}/player/{canonical}/stats"));
let mut ratings = serde_json::Map::new();
if let Some(obj) = stats_resp.as_object() {
    for (key, section) in obj {
        if let Some(last) = jget(section, "last").as_object() {
            if key.starts_with("chess_") {
                if let Some(r) = last.get("rating").and_then(|v| v.as_i64()) {
                    if r != 0 {
                        ratings.insert(key[6..].to_string(), json!(r));
                    }
                }
            }
        }
    }
}
let ratings_s = ratings
    .iter()
    .map(|(k, v)| format!("'{k}': {}", v.as_i64().unwrap_or(0)))
    .collect::<Vec<_>>()
    .join(", ");
println!("Player: {canonical} ({})  ratings={{{ratings_s}}}", jstr(&profile, "name"));

let arch_resp = get_json(&format!("{BASE}/player/{canonical}/games/archives"));
let mut archives = jget(&arch_resp, "archives")
    .as_array()
    .map(|a| a.iter().filter_map(|u| u.as_str().map(String::from)).collect::<Vec<_>>())
    .unwrap_or_default();
archives.sort();
println!("Archives to scan: {}", archives.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

## Scan archives into per-game records

Each archive URL returns a JSON blob of games. `scan_archive` keeps only games
involving `USER` and flattens each into a record: opponent, colour, outcome, the
game-ending method, opening name (from the `eco` URL), time control, rating
snapshots for both sides, and accuracy where chess.com publishes it.

All archives are fetched in parallel (`MAX_WORKERS = 8`) because the payloads
are large and independent. The records are then sorted by end time — the
ordering matters for the streak and rating-delta analysis that follows.

```rust
let user_lower = canonical.to_lowercase();
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

### `scan_archive`

Flatten one archive's games into scouting records: opponent, colour, outcome,
the game-ending method, opening name, time control, rating snapshots for both
sides, and accuracy where published. Only games involving `USER` are kept.

```rust
#[derive(Clone)]
struct Game {
    date: String,
    ts: i64,
    opponent: String,
    opp_result: String,
    color: String,
    outcome: String,
    result: String,
    end_method: String,
    opening: String,
    time_class: String,
    time_control: String,
    speed: String,
    rated: bool,
    rating: Option<i64>,
    opp_rating: Option<i64>,
    accuracy: Option<f64>,
    url: String,
    rating_delta: Option<i64>,
}

fn scan_archive(url: &str, user_lower: &str) -> Vec<Game> {
    let data = match get_json_opt(url) {
        Some(d) => d,
        None => {
            println!("  archive failed {url}");
            return Vec::new();
        }
    };
    let mut found = Vec::new();
    for g in jget(&data, "games").as_array().into_iter().flatten() {
        let white = jget(g, "white");
        let black = jget(g, "black");
        let wuser = jstr(white, "username").eq_ignore_ascii_case(user_lower);
        let buser = jstr(black, "username").eq_ignore_ascii_case(user_lower);
        if !(wuser || buser) {
            continue;
        }
        let (me, opp) = if wuser { (white, black) } else { (black, white) };
        let color = if wuser { "white" } else { "black" };
        let ures = jstr(me, "result").to_string();
        let ores = jstr(opp, "result").to_string();
        let outcome = outcome_for(&ures, &ores);
        // how the game ended, from the loser's perspective:
        // user loss -> user's own result names the method;
        // user win  -> opponent's result names the method.
        let end_method = if outcome == "loss" {
            ures.clone()
        } else if outcome == "win" {
            ores.clone()
        } else {
            "draw".to_string()
        };
        let acc = jget(g, "accuracies");
        let rated = match g.get("rated") {
            None => true,
            Some(v) => v.as_bool().unwrap_or(false),
        };
        found.push(Game {
            date: fmt_date(ji64(g, "end_time").unwrap_or(0)),
            ts: ji64(g, "end_time").unwrap_or(0),
            opponent: jstr(opp, "username").to_string(),
            opp_result: ores,
            color: color.to_string(),
            outcome: outcome.to_string(),
            result: ures,
            end_method,
            opening: opening_name(jstr(g, "eco")),
            time_class: {
                let tc = jstr(g, "time_class");
                if tc.is_empty() { "-".to_string() } else { tc.to_string() }
            },
            time_control: {
                let tc = jstr(g, "time_control");
                if tc.is_empty() { "-".to_string() } else { tc.to_string() }
            },
            speed: speed_of(jstr(g, "time_control")).to_string(),
            rated,
            rating: ji64(me, "rating"),
            opp_rating: ji64(opp, "rating"),
            accuracy: jget(acc, color).as_f64(),
            url: jstr(g, "url").to_string(),
            rating_delta: None,
        });
    }
    found
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

## Scan all archives

Run `scan_archive` over every monthly archive in parallel, sort the records by
end time, and report the total — the ordering matters for the streak and
rating-delta analyses that follow.

```rust
fn par_map<T, R, F>(items: &[T], workers: usize, f: F) -> Vec<R>
where
    T: Sync,
    R: Send,
    F: Fn(&T) -> R + Sync,
{
    let n = items.len();
    if n == 0 {
        return Vec::new();
    }
    let next = AtomicUsize::new(0);
    let (tx, rx) = std::sync::mpsc::channel::<(usize, R)>();
    let next = &next;
    let f = &f;
    std::thread::scope(|s| {
        for _ in 0..workers.min(n) {
            let tx = tx.clone();
            s.spawn(move || loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                if i >= n {
                    break;
                }
                if tx.send((i, f(&items[i]))).is_err() {
                    break;
                }
            });
        }
        drop(tx);
        let mut map = HashMap::new();
        for (i, r) in rx {
            map.insert(i, r);
        }
        (0..n).map(|i| map.remove(&i).unwrap()).collect()
    })
}

let chunks = par_map(&archives, MAX_WORKERS, |url| scan_archive(url, &user_lower));
let mut games: Vec<Game> = Vec::new();
for chunk in chunks {
    games.extend(chunk);
}
games.sort_by(|a, b| a.ts.cmp(&b.ts).then_with(|| a.url.cmp(&b.url)));
for g in &mut games {
    g.ts = 0; // popped in Python after sorting; kept internal here
}
println!("Games analysed: {}", games.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Rating deltas per time control

Each game's `rating` field is the player's rating _for that time class_ after
the game. Because chess.com keeps separate pools per time control, a delta is
only meaningful between consecutive games of the same class — so `last_rating`
is tracked per `time_class`. The resulting `rating_delta` feeds the "biggest
rating collapses" section of the psychology profile.

```rust
// Rating deltas per time class — chess.com ratings are per-time-control
// pools, so only consecutive games of the same class are comparable.
let mut last_rating: HashMap<String, i64> = HashMap::new();
for g in &mut games {
    let cls = if g.time_class.is_empty() { "-" } else { g.time_class.as_str() };
    if let Some(r) = g.rating {
        g.rating_delta = match last_rating.get(cls) {
            Some(&prev) => Some(r - prev),
            None => None,
        };
        last_rating.insert(cls.to_string(), r);
    } else {
        g.rating_delta = None;
    }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Opening repertoire

Group every game by its ECO opening and compute W/D/L plus the share of all
games each opening represents. `repertoire` is the top 15 by volume — the
openings an opponent would actually need to prepare for — while
`best_openings`/`worst_openings` rank by score subject to `OPENING_MIN_GAMES` so
one-off flukes don't dominate.

```rust
// ---------- openings: repertoire, best and worst ----------
#[derive(Default)]
struct OpeningAgg {
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
}
let mut opening_agg: HashMap<String, OpeningAgg> = HashMap::new();
let mut opening_order: Vec<String> = Vec::new();
for g in &games {
    if !opening_agg.contains_key(&g.opening) {
        opening_order.push(g.opening.clone());
        opening_agg.insert(g.opening.clone(), OpeningAgg::default());
    }
    let e = opening_agg.get_mut(&g.opening).unwrap();
    e.games += 1;
    match g.outcome.as_str() {
        "win" => e.wins += 1,
        "draw" => e.draws += 1,
        _ => e.losses += 1,
    }
}

let total = games.len() as f64;
let mut openings: Vec<serde_json::Value> = opening_order
    .iter()
    .map(|name| {
        let e = &opening_agg[name];
        json!({
            "name": name,
            "games": e.games,
            "wins": e.wins,
            "draws": e.draws,
            "losses": e.losses,
            "score": r4((e.wins as f64 + 0.5 * e.draws as f64) / e.games as f64),
            "share": r4(e.games as f64 / total),
        })
    })
    .collect();
openings.sort_by(|a, b| {
    jget(b, "games").as_i64().cmp(&jget(a, "games").as_i64())
        .then_with(|| jstr(a, "name").cmp(jstr(b, "name")))
});
let repertoire: Vec<serde_json::Value> = openings.iter().take(15).cloned().collect();

let mut best_openings: Vec<serde_json::Value> = openings
    .iter()
    .filter(|o| jget(o, "games").as_i64().unwrap_or(0) >= OPENING_MIN_GAMES)
    .cloned()
    .collect();
best_openings.sort_by(|a, b| {
    jget(b, "score").as_f64().partial_cmp(&jget(a, "score").as_f64()).unwrap()
        .then_with(|| jget(b, "games").as_i64().cmp(&jget(a, "games").as_i64()))
});
best_openings.truncate(10);

let mut worst_openings: Vec<serde_json::Value> = openings
    .iter()
    .filter(|o| jget(o, "games").as_i64().unwrap_or(0) >= OPENING_MIN_GAMES)
    .cloned()
    .collect();
worst_openings.sort_by(|a, b| {
    jget(a, "score").as_f64().partial_cmp(&jget(b, "score").as_f64()).unwrap()
        .then_with(|| jget(b, "games").as_i64().cmp(&jget(a, "games").as_i64()))
});
worst_openings.truncate(10);
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Predictability score

How scoutable is the player's opening selection? The score is a weighted blend
of the top-1, top-3 and top-5 opening shares (`0.4·s1 + 0.3·s3 + 0.3·s5`, scaled
to 100): a player who nearly always plays the same two openings scores high,
while a wide repertoire scores low. `distinct_openings` and `most_played_share`
are reported alongside so the number is interpretable rather than magic.

```rust
// ---------- predictability: how concentrated is the repertoire? ----------
let opening_games = |n: usize| -> i64 {
    openings.iter().take(n).map(|o| jget(o, "games").as_i64().unwrap_or(0)).sum()
};
let s1 = if total > 0.0 { opening_games(1) as f64 / total } else { 0.0 };
let s3 = if total > 0.0 { opening_games(3) as f64 / total } else { 0.0 };
let s5 = if total > 0.0 { opening_games(5) as f64 / total } else { 0.0 };
let predictability = r1(100.0 * (0.4 * s1 + 0.3 * s3 + 0.3 * s5));
let predictability_info = json!({
    "score": predictability,
    "top1_share": r4(s1),
    "top3_share": r4(s3),
    "top5_share": r4(s5),
    "distinct_openings": openings.len(),
    "most_played": if openings.is_empty() { String::new() } else { jstr(&openings[0], "name").to_string() },
    "most_played_share": r4(s1),
});
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Time trouble

Two cuts of the same data. `by_class` gives the W/D/L record per speed bucket —
bullet players live or die by time management, so score by speed is the first
place a scout looks. `loss_methods` counts _how_ losses end: chess.com stamps
the method on the losing side, so a high `timeout` count is a flagging problem,
`resigned` suggests positional collapse, and `checkmated` means getting mated.
`win_methods` is the mirror image — how often the player converts.

```rust
// ---------- time trouble ----------
let mut by_class = serde_json::Map::new();
for c in SPEEDS {
    if games.iter().any(|g| g.speed == c) {
        let sub: Vec<Game> = games.iter().filter(|g| g.speed == c).cloned().collect();
        let mut w = Wdl::default();
        for g in &sub {
            w.add(&g.outcome);
        }
        by_class.insert(c.to_string(), wdl_json(&w));
    }
}

let mut loss_methods: HashMap<String, i64> = HashMap::new();
let mut loss_order: Vec<String> = Vec::new();
let mut win_methods: HashMap<String, i64> = HashMap::new();
let mut win_order: Vec<String> = Vec::new();
for g in &games {
    if g.outcome == "loss" {
        let m = if LOSS_METHODS.contains(&g.result.as_str()) { g.result.as_str() } else { "other" };
        if !loss_methods.contains_key(m) {
            loss_order.push(m.to_string());
        }
        *loss_methods.entry(m.to_string()).or_insert(0) += 1;
    } else if g.outcome == "win" {
        let m = if LOSS_METHODS.contains(&g.end_method.as_str()) { g.end_method.as_str() } else { "other" };
        if !win_methods.contains_key(m) {
            win_order.push(m.to_string());
        }
        *win_methods.entry(m.to_string()).or_insert(0) += 1;
    }
}
loss_order.sort_by(|a, b| loss_methods[b].cmp(&loss_methods[a]));
win_order.sort_by(|a, b| win_methods[b].cmp(&win_methods[a]));
let count_map = |order: &[String], map: &HashMap<String, i64>| -> serde_json::Value {
    let mut m = serde_json::Map::new();
    for k in order {
        m.insert(k.clone(), json!(map[k]));
    }
    serde_json::Value::Object(m)
};
let timeout_losses = *loss_methods.get("timeout").unwrap_or(&0);
let total_losses = games.iter().filter(|g| g.outcome == "loss").count() as i64;
let time_trouble = json!({
    "by_class": serde_json::Value::Object(by_class),
    "loss_methods": count_map(&loss_order, &loss_methods),
    "win_methods": count_map(&win_order, &win_methods),
    "timeout_losses": timeout_losses,
    "total_losses": total_losses,
});
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Psychological profile

Proxies for tilt and resilience, all computable from results alone:

- `after_loss` / `after_2plus_losses` — score in the game immediately following
  a loss (or a loss streak). A big drop vs the overall score is a tilt signal.
- `best_win_streak` / `worst_loss_streak` — longest runs in either direction.
- `mean_rating_delta` — average rating change after a win/draw/loss, showing
  whether wins are dominant or grinders.
- `biggest_drops` — the five largest single-game rating falls with opponent and
  speed context.

```rust
// ---------- psychology ----------
// performance in the game immediately after a loss / after 2+ losses
let mut after_loss: Vec<&str> = Vec::new();
let mut after_2loss: Vec<&str> = Vec::new();
let mut run = 0i64;
for (i, g) in games.iter().enumerate() {
    run = if g.outcome == "loss" { run + 1 } else { 0 };
    if i > 0 && games[i - 1].outcome == "loss" {
        after_loss.push(g.outcome.as_str());
    }
    if i > 0 && run >= 2 {
        after_2loss.push(g.outcome.as_str());
    }
}

// longest streaks
let (mut best_w, mut best_l, mut cur_w, mut cur_l) = (0i64, 0i64, 0i64, 0i64);
for g in &games {
    if g.outcome == "win" {
        cur_w += 1;
        cur_l = 0;
        best_w = best_w.max(cur_w);
    } else if g.outcome == "loss" {
        cur_l += 1;
        cur_w = 0;
        best_l = best_l.max(cur_l);
    } else {
        cur_w = 0;
        cur_l = 0;
    }
}

// rating collapses (per time class)
let mut drops: Vec<&Game> = games
    .iter()
    .filter(|g| g.rating_delta.map(|d| d < 0).unwrap_or(false))
    .collect();
drops.sort_by_key(|g| g.rating_delta.unwrap());
drops.truncate(5);

let mean_delta = |o: &str| -> serde_json::Value {
    let vals: Vec<i64> = games
        .iter()
        .filter(|g| g.outcome == o)
        .filter_map(|g| g.rating_delta)
        .collect();
    json!(r1(vals.iter().sum::<i64>() as f64 / vals.len().max(1) as f64))
};

let count_outcome = |v: &[&str], o: &str| v.iter().filter(|&&x| x == o).count() as i64;
let after_loss_score = if after_loss.is_empty() {
    serde_json::Value::Null
} else {
    json!(r4(count_outcome(&after_loss, "win") as f64 / after_loss.len() as f64))
};
let after_2loss_score = if after_2loss.is_empty() {
    serde_json::Value::Null
} else {
    json!(r4(count_outcome(&after_2loss, "win") as f64 / after_2loss.len() as f64))
};

let psychology = json!({
    "after_loss": {
        "games": after_loss.len(),
        "score": after_loss_score,
        "wins": count_outcome(&after_loss, "win"),
        "draws": count_outcome(&after_loss, "draw"),
        "losses": count_outcome(&after_loss, "loss"),
    },
    "after_2plus_losses": {
        "games": after_2loss.len(),
        "score": after_2loss_score,
    },
    "best_win_streak": best_w,
    "worst_loss_streak": best_l,
    "mean_rating_delta": {
        "win": mean_delta("win"),
        "draw": mean_delta("draw"),
        "loss": mean_delta("loss"),
    },
    "biggest_drops": drops.iter().map(|g| json!({
        "date": g.date,
        "opponent": g.opponent,
        "speed": g.speed,
        "delta": g.rating_delta,
        "rating": g.rating,
    })).collect::<Vec<_>>(),
});
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Nemesis detection

Aggregate games per opponent and rank by score — the chessstalker.com "nemesis"
concept. `MIN_OPP_GAMES` filters out one-game flukes; the result is the ten
opponents the player scores worst against, with game counts, date span and the
opponent's average rating so a 0% score against a 2400 is read differently from
one against a 1200. `most_played` is kept separately: frequency and difficulty
are different axes.

```rust
// ---------- nemesis: who beats you most ----------
#[derive(Clone)]
struct NemesisAgg {
    opponent: String,
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
    first_date: String,
    last_date: String,
    opp_ratings: Vec<i64>,
}
let mut opp_agg: HashMap<String, NemesisAgg> = HashMap::new();
let mut opp_order: Vec<String> = Vec::new();
for g in &games {
    let key = g.opponent.to_lowercase();
    if !opp_agg.contains_key(&key) {
        opp_order.push(key.clone());
        opp_agg.insert(key.clone(), NemesisAgg {
            opponent: g.opponent.clone(),
            games: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            first_date: String::new(),
            last_date: String::new(),
            opp_ratings: Vec::new(),
        });
    }
    let o = opp_agg.get_mut(&key).unwrap();
    o.games += 1;
    match g.outcome.as_str() {
        "win" => o.wins += 1,
        "draw" => o.draws += 1,
        _ => o.losses += 1,
    }
    if let Some(r) = g.opp_rating {
        o.opp_ratings.push(r);
    }
    if o.first_date.is_empty() || g.date < o.first_date {
        o.first_date = g.date.clone();
    }
    if g.date > o.last_date {
        o.last_date = g.date.clone();
    }
}

let nemesis_score = |o: &NemesisAgg| r4((o.wins as f64 + 0.5 * o.draws as f64) / o.games as f64);

let mut nemesis_candidates: Vec<serde_json::Value> = opp_order
    .iter()
    .map(|k| opp_agg.get(k).unwrap().clone())
    .filter(|o| o.games >= MIN_OPP_GAMES)
    .map(|o| {
        let avg = if o.opp_ratings.is_empty() {
            serde_json::Value::Null
        } else {
            json!(pyround(o.opp_ratings.iter().sum::<i64>() as f64 / o.opp_ratings.len() as f64) as i64)
        };
        json!({
            "opponent": o.opponent,
            "games": o.games,
            "wins": o.wins,
            "draws": o.draws,
            "losses": o.losses,
            "score": nemesis_score(&o),
            "first_date": o.first_date,
            "last_date": o.last_date,
            "avg_opp_rating": avg,
        })
    })
    .collect();
nemesis_candidates.sort_by(|a, b| {
    jget(a, "score").as_f64().partial_cmp(&jget(b, "score").as_f64()).unwrap()
        .then_with(|| jget(b, "games").as_i64().cmp(&jget(a, "games").as_i64()))
});
nemesis_candidates.truncate(10);

// most_played: opponent with most games (ties -> lowercase name)
let mut mp_vec: Vec<&NemesisAgg> = opp_order
    .iter()
    .map(|k| opp_agg.get(k).unwrap())
    .collect();
mp_vec.sort_by(|a, b| {
    b.games.cmp(&a.games)
        .then_with(|| a.opponent.to_lowercase().cmp(&b.opponent.to_lowercase()))
});
let most_played = mp_vec.first().map(|o| {
    json!({
        "opponent": o.opponent,
        "games": o.games,
        "wins": o.wins,
        "draws": o.draws,
        "losses": o.losses,
        "first_date": o.first_date,
        "last_date": o.last_date,
        "score": r4((o.wins as f64 + 0.5 * o.draws as f64) / o.games as f64),
    })
});
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Head-to-head context

`by_rating_band` buckets opponents by their rating at game time, showing whether
the player dominates lower-rated fields and where the score drops off.
`upset_record` isolates games where the opponent was rated _above_ the player —
the true measure of performance against stronger opposition, including the
average rating gap.

```rust
// ---------- head-to-head context: record by opponent rating ----------
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

### `band`

Bucket an opponent's rating into `<1500` … `2200+` bands — the grouping used for
the head-to-head context table.

```rust
fn band(r: Option<i64>) -> &'static str {
    let Some(r) = r else { return "unknown" };
    if r < 1500 { "<1500" }
    else if r < 1700 { "1500-1700" }
    else if r < 1800 { "1700-1800" }
    else if r < 1900 { "1800-1900" }
    else if r < 2000 { "1900-2000" }
    else if r < 2100 { "2000-2100" }
    else if r < 2200 { "2100-2200" }
    else { "2200+" }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Rating bands and upsets

Apply `band` to every game's opponent rating, roll up W/D/L per band, then
isolate games where the opponent was rated _above_ the player — the
`upset_record` that measures performance against stronger opposition.

```rust
let band_order = ["<1500", "1500-1700", "1700-1800", "1800-1900",
    "1900-2000", "2000-2100", "2100-2200", "2200+", "unknown"];
let mut band_map: HashMap<&str, Vec<&Game>> = HashMap::new();
for g in &games {
    band_map.entry(band(g.opp_rating)).or_default().push(g);
}
let mut by_rating_band = Vec::new();
for b in band_order {
    if let Some(rows) = band_map.get(b) {
        let mut w = Wdl::default();
        for g in rows {
            w.add(&g.outcome);
        }
        let mut e = serde_json::Map::new();
        e.insert("band".into(), json!(b));
        if let serde_json::Value::Object(m) = wdl_json(&w) {
            for (k, v) in m {
                e.insert(k, v);
            }
        }
        by_rating_band.push(serde_json::Value::Object(e));
    }
}

// record against higher-rated opponents (using the user's rating at game time)
let upsets: Vec<&Game> = games
    .iter()
    .filter(|g| {
        match (g.opp_rating, g.rating) {
            (Some(o), Some(r)) => o > r,
            _ => false,
        }
    })
    .collect();
let mut upset_w = Wdl::default();
for g in &upsets {
    upset_w.add(&g.outcome);
}
let mut upset_record = serde_json::Map::new();
if let serde_json::Value::Object(m) = wdl_json(&upset_w) {
    for (k, v) in m {
        upset_record.insert(k, v);
    }
}
upset_record.insert(
    "avg_rating_gap".into(),
    if upsets.is_empty() {
        serde_json::Value::Null
    } else {
        json!(pyround(upsets.iter().map(|g| g.opp_rating.unwrap() - g.rating.unwrap()).sum::<i64>() as f64 / upsets.len() as f64) as i64)
    },
);
let upset_record = serde_json::Value::Object(upset_record);
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Accuracy (sparse)

chess.com publishes per-game accuracies for only a minority of games — here
roughly 2%. Where present, `accuracy` summarises the mean, the mean per outcome,
and the count of "sloppy" games below 70. This is the closest the public API
gets to chessstalker.com's blunder analysis; true engine evaluations are not
exposed.

```rust
// ---------- accuracy (sparse in the public API) ----------
let acc_games: Vec<&Game> = games.iter().filter(|g| g.accuracy.is_some()).collect();
let acc_outcome = |o: &str| -> f64 {
    let vals: Vec<f64> = acc_games
        .iter()
        .filter(|g| g.outcome == o)
        .filter_map(|g| g.accuracy)
        .collect();
    r1(vals.iter().sum::<f64>() / vals.len().max(1) as f64)
};
let accuracy = json!({
    "games": acc_games.len(),
    "mean": if acc_games.is_empty() {
        serde_json::Value::Null
    } else {
        json!(r1(acc_games.iter().filter_map(|g| g.accuracy).sum::<f64>() / acc_games.len() as f64))
    },
    "by_outcome": {
        "win": acc_outcome("win"),
        "draw": acc_outcome("draw"),
        "loss": acc_outcome("loss"),
    },
    "sloppy": acc_games.iter().filter(|g| g.accuracy.unwrap() < 70.0).count(),
});

let mut totals_w = Wdl::default();
for g in &games {
    totals_w.add(&g.outcome);
}
let totals = wdl_json(&totals_w);
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Export payloads

Two artefacts per run. `*_games.csv`/`*.json` are the full per-game record set
for ad-hoc analysis; `*_stalkers.json` is the complete report and
`*_stalkers_summary.json` is the slim aggregate that feeds the static
`/apps/stalkers/` mini-app — the summary drops the per-game array but keeps
every table the dashboard renders.

```rust
// ---------- exports ----------
fn game_json(g: &Game) -> serde_json::Value {
    json!({
        "date": g.date,
        "opponent": g.opponent,
        "opp_result": g.opp_result,
        "color": g.color,
        "outcome": g.outcome,
        "result": g.result,
        "end_method": g.end_method,
        "opening": g.opening,
        "time_class": g.time_class,
        "time_control": g.time_control,
        "speed": g.speed,
        "rated": g.rated,
        "rating": g.rating,
        "opp_rating": g.opp_rating,
        "accuracy": g.accuracy,
        "url": g.url,
        "rating_delta": g.rating_delta,
    })
}

let slug = canonical.to_lowercase();
let opt_str = |v: &serde_json::Value| -> String {
    match v {
        serde_json::Value::Null => "None".to_string(),
        serde_json::Value::Bool(b) => if *b { "True" } else { "False" }.to_string(),
        serde_json::Value::String(s) => s.replace(',', ";"),
        other => other.to_string().replace(',', ";"),
    }
};
let mut csv = String::from(
    "date,opponent,color,outcome,result,end_method,opening,time_class,time_control,rating,opp_rating,rating_delta,accuracy,rated,url\n",
);
for g in &games {
    let gj = game_json(g);
    let fields = [
        "date", "opponent", "color", "outcome", "result", "end_method",
        "opening", "time_class", "time_control", "rating", "opp_rating",
        "rating_delta", "accuracy", "rated", "url",
    ]
    .iter()
    .map(|k| opt_str(&gj[k]))
    .collect::<Vec<_>>()
    .join(",");
    csv.push_str(&fields);
    csv.push('\n');
}
std::fs::write(data_dir.join(format!("{slug}_games.csv")), csv).unwrap();
std::fs::write(
    data_dir.join(format!("{slug}_games.json")),
    serde_json::to_string_pretty(&games.iter().map(game_json).collect::<Vec<_>>()).unwrap() + "\n",
).unwrap();

let payload = json!({
    "username": canonical.as_str(),
    "player": &player_info,
    "ratings": &serde_json::Value::Object(ratings.clone()),
    "generated_at": iso_now(),
    "totals": &totals,
    "openings": {
        "count": openings.len(),
        "repertoire": &repertoire,
        "best": &best_openings,
        "worst": &worst_openings,
    },
    "predictability": &predictability_info,
    "time_trouble": &time_trouble,
    "psychology": &psychology,
    "nemesis": &nemesis_candidates,
    "most_played": &most_played,
    "by_rating_band": &by_rating_band,
    "upset_record": &upset_record,
    "accuracy": &accuracy,
    "games_count": games.len(),
});
let out = data_dir.join(format!("{slug}_stalkers.json"));
std::fs::write(&out, serde_json::to_string_pretty(&payload).unwrap() + "\n").unwrap();

let summary = json!({
    "username": canonical.as_str(),
    "player": jget(&payload, "player"),
    "ratings": jget(&payload, "ratings"),
    "generated_at": jget(&payload, "generated_at"),
    "totals": jget(&payload, "totals"),
    "predictability": jget(&payload, "predictability"),
    "repertoire": jget(jget(&payload, "openings"), "repertoire"),
    "best_openings": jget(jget(&payload, "openings"), "best"),
    "worst_openings": jget(jget(&payload, "openings"), "worst"),
    "nemesis": jget(&payload, "nemesis"),
    "most_played": jget(&payload, "most_played"),
    "by_class": jget(&time_trouble, "by_class"),
    "loss_methods": jget(&time_trouble, "loss_methods"),
    "psychology": jget(&payload, "psychology"),
    "by_rating_band": jget(&payload, "by_rating_band"),
    "upset_record": jget(&payload, "upset_record"),
    "accuracy": jget(&payload, "accuracy"),
    "games_count": jget(&payload, "games_count"),
});
let out2 = data_dir.join(format!("{slug}_stalkers_summary.json"));
std::fs::write(&out2, serde_json::to_string_pretty(&summary).unwrap() + "\n").unwrap();
println!("{}", out.display());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_stalkers.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
println!(
    "{}: {} games, score {:.1}% ({}W {}D {}L)",
    canonical,
    commas(jget(&totals, "games").as_i64().unwrap_or(0)),
    jget(&totals, "score").as_f64().unwrap_or(0.0) * 100.0,
    jget(&totals, "wins").as_i64().unwrap_or(0),
    jget(&totals, "draws").as_i64().unwrap_or(0),
    jget(&totals, "losses").as_i64().unwrap_or(0),
);
let ratings_str = ratings
    .iter()
    .map(|(k, v)| format!("'{k}': {}", v.as_i64().unwrap_or(0)))
    .collect::<Vec<_>>()
    .join(", ");
println!("Ratings: {{{ratings_str}}}");
println!(
    "\nPredictability: {}/100 — top-1/3/5 opening share {:.1}%/{:.1}%/{:.1}% ({} distinct openings)",
    jget(&predictability_info, "score").as_f64().unwrap_or(0.0),
    jget(&predictability_info, "top1_share").as_f64().unwrap_or(0.0) * 100.0,
    jget(&predictability_info, "top3_share").as_f64().unwrap_or(0.0) * 100.0,
    jget(&predictability_info, "top5_share").as_f64().unwrap_or(0.0) * 100.0,
    jget(&predictability_info, "distinct_openings").as_i64().unwrap_or(0),
);
println!("\nTop openings by volume:");
for o in repertoire.iter().take(5) {
    println!(
        "  {:>5.1}%  score {:>5.1}%  {}",
        jget(o, "share").as_f64().unwrap_or(0.0) * 100.0,
        jget(o, "score").as_f64().unwrap_or(0.0) * 100.0,
        jstr(o, "name"),
    );
}
println!("\nWorst openings (min 10 games):");
for o in worst_openings.iter().take(5) {
    println!(
        "  {:>5.1}%  ({}g)  {}",
        jget(o, "score").as_f64().unwrap_or(0.0) * 100.0,
        jget(o, "games").as_i64().unwrap_or(0),
        jstr(o, "name"),
    );
}
println!("\nNemesis (worst score, min 5 games):");
for n in nemesis_candidates.iter().take(5) {
    println!(
        "  {:>5.1}%  ({}g)  {}",
        jget(n, "score").as_f64().unwrap_or(0.0) * 100.0,
        jget(n, "games").as_i64().unwrap_or(0),
        jstr(n, "opponent"),
    );
}
println!(
    "\nAfter a loss: score {:.1}% over {} games",
    jget(&psychology["after_loss"], "score").as_f64().unwrap_or(0.0) * 100.0,
    commas(jget(&psychology["after_loss"], "games").as_i64().unwrap_or(0)),
);
println!(
    "Time trouble: {} timeout losses of {} total",
    commas(timeout_losses),
    commas(total_losses),
);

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

println!("\n### {canonical} — Stalkers\n");
let t = &totals;
let headline = md_table(
    &["Metric", "Value"],
    &[
        vec!["Games".into(), md_num(jget(t, "games").as_i64().unwrap_or(0))],
        vec!["W / D / L".into(), format!("{} / {} / {}", md_num(jget(t, "wins").as_i64().unwrap_or(0)), md_num(jget(t, "draws").as_i64().unwrap_or(0)), md_num(jget(t, "losses").as_i64().unwrap_or(0)))],
        vec!["Score".into(), format!("{:.1}%", jget(t, "score").as_f64().unwrap_or(0.0) * 100.0)],
        vec!["Predictability".into(), format!("{}/100", jget(&predictability_info, "score").as_f64().unwrap_or(0.0))],
        vec!["Timeout losses".into(), format!("{} of {}", md_num(jget(&time_trouble, "timeout_losses").as_i64().unwrap_or(0)), md_num(jget(&time_trouble, "total_losses").as_i64().unwrap_or(0)))],
    ],
);
println!("{headline}");

let rep_rows: Vec<Vec<String>> = repertoire
    .iter()
    .take(10)
    .map(|o| {
        vec![
            jstr(o, "name").to_string(),
            format!("{:.1}%", jget(o, "share").as_f64().unwrap_or(0.0) * 100.0),
            md_num(jget(o, "games").as_i64().unwrap_or(0)),
            format!("{:.1}%", jget(o, "score").as_f64().unwrap_or(0.0) * 100.0),
        ]
    })
    .collect();
if !rep_rows.is_empty() {
    println!("\n### Repertoire (top 10)\n");
    println!("{}", md_table(&["Opening", "Share", "Games", "Score"], &rep_rows));
}

let wo_rows: Vec<Vec<String>> = worst_openings
    .iter()
    .take(10)
    .map(|o| {
        vec![
            jstr(o, "name").to_string(),
            md_num(jget(o, "games").as_i64().unwrap_or(0)),
            format!("{:.1}%", jget(o, "score").as_f64().unwrap_or(0.0) * 100.0),
        ]
    })
    .collect();
if !wo_rows.is_empty() {
    println!("\n### Worst openings (min 10 games)\n");
    println!("{}", md_table(&["Opening", "Games", "Score"], &wo_rows));
}

let ne_rows: Vec<Vec<String>> = nemesis_candidates
    .iter()
    .take(10)
    .map(|n| {
        vec![
            jstr(n, "opponent").to_string(),
            md_num(jget(n, "games").as_i64().unwrap_or(0)),
            md_num(jget(n, "wins").as_i64().unwrap_or(0)),
            md_num(jget(n, "draws").as_i64().unwrap_or(0)),
            md_num(jget(n, "losses").as_i64().unwrap_or(0)),
            format!("{:.1}%", jget(n, "score").as_f64().unwrap_or(0.0) * 100.0),
            jget(n, "avg_opp_rating").as_i64().map(|r| r.to_string()).unwrap_or_else(|| "-".into()),
        ]
    })
    .collect();
if !ne_rows.is_empty() {
    println!("\n### Nemeses (worst score, min 5 games)\n");
    println!("{}", md_table(&["Nemesis", "Games", "W", "D", "L", "Score", "Avg opp rating"], &ne_rows));
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_stalkers.json
redeyesdarknessmetaldrago: 40,974 games, score 52.5% (19952W 3125D 17897L)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}

Predictability: 12.8/100 — top-1/3/5 opening share 5.8%/14.2%/20.7% (1836 distinct openings)

Top openings by volume:
    5.8%  score  50.1%  Modern Defense With 1 E4 2.d4 Bg7 3.nf3
    5.0%  score  52.7%  Nimzowitsch Larsen Attack Modern Variation 2.bb2 Nc6
    3.4%  score  47.0%  Modern Defense Standard Line
    3.4%  score  57.2%  Nimzowitsch Larsen Attack Classical Variation 2.bb2 C5
    3.1%  score  50.1%  Modern Defense With 1 D4 2.c4 Bg7 3.nc3

Worst openings (min 10 games):
   21.4%  (14g)  Ruy Lopez Opening Morphy Defense Exchange Lutikov Variation
   23.1%  (13g)  Modern Defense With 1 E4 2.bc4 Bg7 3.qf3
   27.3%  (11g)  Reti Opening Nimzo Larsen Variation 2...b6 3.bb2 Bb7 4.e3
   28.9%  (19g)  Modern Defense With 1 D4...3.bf4 D6 4.e3 Nf6
   29.2%  (12g)  Indian Game Knights Variation...4.bg2 G6 5.o O Bg7

Nemesis (worst score, min 5 games):
    0.0%  (8g)  ashwinikumar1081
    0.0%  (7g)  davidammi
    0.0%  (7g)  bekim009
    0.0%  (6g)  studenteyasmin
    0.0%  (6g)  Alex_kot

After a loss: score 48.5% over 17,896 games
Time trouble: 4,710 timeout losses of 17,897 total

### redeyesdarknessmetaldrago — Stalkers

| Metric | Value |
| --- | --- |
| Games | 40,974 |
| W / D / L | 19,952 / 3,125 / 17,897 |
| Score | 52.5% |
| Predictability | 12.8/100 |
| Timeout losses | 4,710 of 17,897 |


### Repertoire (top 10)

| Opening | Share | Games | Score |
| --- | --- | --- | --- |
| Modern Defense With 1 E4 2.d4 Bg7 3.nf3 | 5.8% | 2,373 | 50.1% |
| Nimzowitsch Larsen Attack Modern Variation 2.bb2 Nc6 | 5.0% | 2,042 | 52.7% |
| Modern Defense Standard Line | 3.4% | 1,404 | 47.0% |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2 C5 | 3.4% | 1,377 | 57.2% |
| Modern Defense With 1 D4 2.c4 Bg7 3.nc3 | 3.1% | 1,272 | 50.1% |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2 E6 | 2.8% | 1,154 | 55.6% |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2 Nf6 | 2.8% | 1,147 | 54.6% |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2 | 2.7% | 1,091 | 53.3% |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2 C6 | 2.6% | 1,048 | 55.0% |
| Reti Opening Kingside Fianchetto Variation 2.e4 Bg7 | 2.4% | 993 | 50.0% |


### Worst openings (min 10 games)

| Opening | Games | Score |
| --- | --- | --- |
| Ruy Lopez Opening Morphy Defense Exchange Lutikov Variation | 14 | 21.4% |
| Modern Defense With 1 E4 2.bc4 Bg7 3.qf3 | 13 | 23.1% |
| Reti Opening Nimzo Larsen Variation 2...b6 3.bb2 Bb7 4.e3 | 11 | 27.3% |
| Modern Defense With 1 D4...3.bf4 D6 4.e3 Nf6 | 19 | 28.9% |
| Indian Game Knights Variation...4.bg2 G6 5.o O Bg7 | 12 | 29.2% |
| Caro Kann Defense Exchange Variation 3...cxd5 4.nf3 Nc6 | 10 | 30.0% |
| Scotch Game Scotch Gambit London Defense 5.c3 Dxc3 6.bxc3 | 10 | 30.0% |
| Kings Indian Attack Yugoslav Variation...6.d3 H6 7.nbd2 E6 8.o O | 13 | 30.8% |
| Birds Opening 1...g6 2.nf3 Bg7 3.g3 | 16 | 31.2% |
| Ponziani Opening | 14 | 32.1% |


### Nemeses (worst score, min 5 games)

| Nemesis | Games | W | D | L | Score | Avg opp rating |
| --- | --- | --- | --- | --- | --- | --- |
| ashwinikumar1081 | 8 | 0 | 0 | 8 | 0.0% | 1699 |
| davidammi | 7 | 0 | 0 | 7 | 0.0% | 2098 |
| bekim009 | 7 | 0 | 0 | 7 | 0.0% | 2108 |
| studenteyasmin | 6 | 0 | 0 | 6 | 0.0% | 1696 |
| Alex_kot | 6 | 0 | 0 | 6 | 0.0% | 2138 |
| dritjonhoxha | 5 | 0 | 0 | 5 | 0.0% | 1993 |
| woodstret2 | 5 | 0 | 0 | 5 | 0.0% | 1727 |
| anandpaxon | 5 | 0 | 0 | 5 | 0.0% | 2044 |
| Dexo_Chess | 5 | 0 | 0 | 5 | 0.0% | 2098 |
| Amnay86 | 5 | 0 | 0 | 5 | 0.0% | 2038 |

()
```

## How it works

- `GET /player/{user}` and `/player/{user}/stats` supply the profile and current
  rating per time control.
- `GET /player/{user}/games/archives` lists monthly archives; each archive's
  JSON games are scanned in parallel and normalised into per-game records:
  opponent, colour, outcome (from both players' `result` fields — the winner is
  `"win"`, the loser names the method), opening (from the `eco` URL slug), time
  control, rating snapshots and accuracy where published.
- **Openings** group games by ECO slug; **nemesis** ranks opponents by score
  over a minimum game count; **predictability** is a weighted share of the
  top-1/3/5 openings; **psychology** uses post-loss performance, streaks,
  per-time-control rating deltas and the record against higher-rated opponents;
  **time trouble** splits results by speed and counts how losses end (timeout /
  resignation / mate / abandonment).
- Payloads: `data/<user>_games.{csv,json}`, `data/<user>_stalkers.json` (full
  report) and `data/<user>_stalkers_summary.json` (aggregates only) — the
  summary feeds the static `/apps/stalkers/` page.

Honest gaps vs chessstalker.com: no engine evaluations exist in the public API,
so "common blunders" cannot be counted — per-game accuracies are used where
chess.com publishes them (a small minority of games). There is no move-level
data in the aggregate, so no Twin Bot and no deep psychological modelling; the
FIDE/OTB database and Lichess sources are out of scope. The original mini-app
scripts this notebook mirrors live in the profile repo under
`page/mini-apps/chess/`.
