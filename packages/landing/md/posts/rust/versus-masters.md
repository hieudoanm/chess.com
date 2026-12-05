---
title: 'chess.com Versus Masters (Rust Version)'
description:
  'A Chess.com player’s record against titled players — GMs, IMs, FMs, CMs, NMs
  and the women titles — broken down by title, opening, and time control.'
author: 'hieudoan'
date: '2026-11-29'
order: 2
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com']
---

# chess.com Versus Masters

What is a Chess.com player's record against titled players? This notebook is the
Mars port of the `versus-masters` mini-app: it downloads the public
titled-player lists, scans every monthly game archive for games against GMs,
IMs, FMs, CMs and NMs (plus the women titles), aggregates the results by speed,
title and opening, and exports the payloads that feed the static mini-app and
CSVs.

Set `USER` in the setup cell, then run the cells top to bottom. CSVs and the
JSON payload are written to `data/` for the static mini-app.

## Setup

Imports and shared helpers. `TITLES` is the set of FIDE-style titles the
analysis covers — the ten most common on chess.com. `SPEEDS` is the fixed
ordering used for every time-control split.

`get_json`/`get_text` are the two fetch primitives (JSON vs raw PGN). `speed_of`
buckets `TimeControl` into bullet/blitz/rapid/other. `iter_games` is a small
state machine that yields the `[Tag "value"]` header dict of each game inside a
multi-game PGN blob — the archive PGN endpoint returns one big text file, not
JSON, which is why this notebook parses PGN instead of the JSON archives the
other notebooks use.

```rust
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const TITLES: [&str; 10] = ["GM", "IM", "FM", "CM", "NM", "WGM", "WIM", "WFM", "WCM", "WNM"];
const MAX_WORKERS: usize = 8;
const SPEEDS: [&str; 4] = ["bullet", "blitz", "rapid", "-"];
let data_dir = std::env::current_dir().unwrap().join("data");
std::fs::create_dir_all(&data_dir).unwrap();

fn jget<'a>(v: &'a serde_json::Value, k: &str) -> &'a serde_json::Value {
    static NULL: serde_json::Value = serde_json::Value::Null;
    v.get(k).unwrap_or(&NULL)
}

fn jstr<'a>(v: &'a serde_json::Value, k: &str) -> &'a str {
    jget(v, k).as_str().unwrap_or("")
}

fn ji64(v: &serde_json::Value, k: &str) -> i64 {
    jget(v, k).as_i64().unwrap_or(0)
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

fn r4(x: f64) -> f64 {
    pyround(x * 10000.0) / 10000.0
}
```

### `speed_of`

Classify a `base+increment` time control string as bullet (<3 min), blitz (<10
min) or rapid — the speed buckets used for every split below.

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
    } else {
        "rapid"
    }
}
```

### `get_json`

GET wrapper returning parsed JSON — used for the titled-player lists and profile
endpoints.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-versus-notebook/0.1")
        .timeout(Duration::from_secs(30))
        .call()
        .ok()?
        .into_json()
        .ok()
}

fn get_json(url: &str) -> serde_json::Value {
    get_json_opt(url).expect("get_json failed")
}
```

### `get_text`

GET wrapper returning raw text — needed because the archive PGN endpoint doesn't
return JSON.

```rust
fn get_text_opt(url: &str) -> Option<String> {
    ureq::get(url)
        .set("User-Agent", "chess-versus-notebook/0.1")
        .timeout(Duration::from_secs(60))
        .call()
        .ok()?
        .into_string()
        .ok()
}
```

### `iter_games`

State machine that yields each game's `[Tag "value"]` header dict from a
multi-game PGN blob. PGN archives are one big text file, so games are delimited
by blank lines — this is the parser that recovers per-game metadata (White,
Black, Result, ECO, TimeControl, Date).

```rust
fn iter_games(pgn: &str) -> Vec<HashMap<String, String>> {
    let mut games = Vec::new();
    let mut headers: HashMap<String, String> = HashMap::new();
    for line in pgn.lines() {
        let line = line.trim();
        if line.starts_with('[') && line.ends_with(']') && line.len() >= 2 {
            let inner = &line[1..line.len() - 1];
            if let Some(sp) = inner.find(char::is_whitespace) {
                let tag = &inner[..sp];
                let rest = inner[sp..].trim();
                if rest.len() >= 2 && rest.starts_with('"') && rest.ends_with('"') {
                    headers.insert(tag.to_string(), rest[1..rest.len() - 1].to_string());
                }
            }
        } else if line.is_empty() || !line.starts_with('[') {
            if !headers.is_empty() {
                games.push(std::mem::take(&mut headers));
            }
        }
    }
    if !headers.is_empty() {
        games.push(headers);
    }
    games
}
```

## Fetch the titled-player lists

`GET /titled/{title}` returns every chess.com username holding that title. The
loop builds `titled`: a lowercase-username → set-of-titles map used later to
decide whether a game opponent "counts" as a master. A player can hold several
titles, hence the set.

```rust
println!("Fetching titled players...");
let mut titled: HashMap<String, HashSet<String>> = HashMap::new();
for t in TITLES {
    let resp = get_json(&format!("{BASE}/titled/{t}"));
    let players = jget(&resp, "players");
    let n = players.as_array().map(|a| a.len()).unwrap_or(0);
    if let Some(arr) = players.as_array() {
        for p in arr {
            if let Some(name) = p.as_str() {
                titled.entry(name.to_lowercase()).or_default().insert(t.to_string());
            }
        }
    }
    println!("  {t}: {n} players");
}
println!("Total titled usernames: {}", titled.len());
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
```

## Fetch the profile and archive list

Standard preamble shared with the other notebooks: resolve the canonical
username, build `player_info` for the payload, and list the monthly game
archives. `user_lower` is the lowercase form used for all matching.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = profile
    .get("username")
    .and_then(|v| v.as_str())
    .unwrap_or(USER)
    .to_string();
let player_info = json!({
    "name": jstr(&profile, "name"),
    "country": jstr(&profile, "country"),
    "joined": ji64(&profile, "joined"),
    "last_online": ji64(&profile, "last_online"),
    "status": jstr(&profile, "status"),
    "url": jstr(&profile, "url"),
    "avatar": jstr(&profile, "avatar"),
});
println!("Player: {canonical} ({})", jstr(&profile, "name"));

let arch_resp = get_json(&format!("{BASE}/player/{canonical}/games/archives"));
let mut archives = jget(&arch_resp, "archives")
    .as_array()
    .map(|a| a.iter().filter_map(|u| u.as_str().map(String::from)).collect::<Vec<_>>())
    .unwrap_or_default();
archives.sort();
println!("Archives to scan: {}", archives.len());

let user_lower = canonical.to_lowercase();
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
```

## Scan PGN archives for titled opponents

For each archive, `get_text(f"{url}/pgn")` downloads the raw PGN and
`iter_games` yields per-game headers. `game_outcome` checks whether the user is
White or Black and returns the opponent — then `titled` decides if that opponent
holds a title. Surviving games record opponent, titles, date, result, outcome
(derived from the PGN `Result` tag plus colour), ECO and speed.

Archives are scanned in parallel with progress every ten.

### `game_outcome`

Return `(opponent, user_is_white)` when the game involves `USER`, else `None`.
Knowing the user's colour is what lets the PGN `Result` tag be oriented
correctly — `1-0` means White won, which is only a user win when the user is
White.

```rust
fn game_outcome<'a>(g: &'a HashMap<String, String>, user_lower: &str) -> Option<(&'a str, bool)> {
    let white = g.get("White").map(|s| s.as_str()).unwrap_or("").to_lowercase();
    let black = g.get("Black").map(|s| s.as_str()).unwrap_or("").to_lowercase();
    if white == user_lower {
        g.get("Black").map(|s| s.as_str()).map(|o| (o, true))
    } else if black == user_lower {
        g.get("White").map(|s| s.as_str()).map(|o| (o, false))
    } else {
        None
    }
}
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
```

### `scan_archive`

Download one archive's PGN, yield its games, and keep only those against titled
opponents. Outcome comes from the `Result` tag plus the user's colour; each kept
game records opponent, titles, date, ECO and speed.

```rust
#[derive(Clone)]
struct GRec {
    opponent: String,
    title: String,
    date: String,
    result: String,
    outcome: String,
    eco: String,
    time_control: String,
    speed: String,
}

fn scan_archive(url: &str, user_lower: &str, titled: &HashMap<String, HashSet<String>>) -> Vec<GRec> {
    let pgn = match get_text_opt(&format!("{url}/pgn")) {
        Some(t) => t,
        None => {
            println!("  archive failed {url}");
            return Vec::new();
        }
    };
    let mut found = Vec::new();
    for g in iter_games(&pgn) {
        let Some((opp, is_white)) = game_outcome(&g, user_lower) else { continue };
        let Some(titles) = titled.get(&opp.to_lowercase()) else { continue };
        let mut ts: Vec<&str> = titles.iter().map(|s| s.as_str()).collect();
        ts.sort();
        let result = g.get("Result").cloned().unwrap_or_else(|| "*".to_string());
        let outcome = if result == "1/2-1/2" {
            "draw"
        } else if (is_white && result == "1-0") || (!is_white && result == "0-1") {
            "win"
        } else {
            "loss"
        };
        let tc = g.get("TimeControl").cloned().unwrap_or_else(|| "-".to_string());
        found.push(GRec {
            opponent: opp.to_string(),
            title: ts.join("/"),
            date: g.get("Date").cloned().unwrap_or_default(),
            result,
            outcome: outcome.to_string(),
            eco: g.get("ECO").cloned().unwrap_or_default(),
            speed: speed_of(&tc).to_string(),
            time_control: tc,
        });
    }
    found
}
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
```

## Scan all archives

Run `scan_archive` over every monthly archive in parallel (PGN is much larger
than JSON, hence the progress prints), then sort the kept games by date.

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

let chunks = par_map(&archives, MAX_WORKERS, |url| scan_archive(url, &user_lower, &titled));
let mut games: Vec<GRec> = Vec::new();
for chunk in chunks {
    games.extend(chunk);
}
games.sort_by(|a, b| a.date.cmp(&b.date));
println!("Games vs titled players: {}", games.len());
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games vs titled players: 187
```

## Aggregate per opponent

Fold the kept games into one W/D/L bucket per opponent title-combo, tracking
first/last date, then emit a sorted `opponents` list with score. This is the
per-opponent table behind the mini-app's opponent view.

```rust
// Per-opponent W/D/L aggregation
#[derive(Clone)]
struct Opp {
    opponent: String,
    title: String,
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
    first: String,
    last: String,
    score: f64,
}

let mut agg: HashMap<String, Opp> = HashMap::new();
let mut order: Vec<String> = Vec::new();
for g in &games {
    if !agg.contains_key(&g.opponent) {
        order.push(g.opponent.clone());
        agg.insert(g.opponent.clone(), Opp {
            opponent: g.opponent.clone(),
            title: g.title.clone(),
            games: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            first: String::new(),
            last: String::new(),
            score: 0.0,
        });
    }
    let e = agg.get_mut(&g.opponent).unwrap();
    e.games += 1;
    match g.outcome.as_str() {
        "win" => e.wins += 1,
        "draw" => e.draws += 1,
        _ => e.losses += 1,
    }
    if e.first.is_empty() || g.date < e.first {
        e.first = g.date.clone();
    }
    if g.date > e.last {
        e.last = g.date.clone();
    }
}

let mut opponents: Vec<Opp> = order.iter().map(|k| agg.remove(k).unwrap()).collect();
opponents.sort_by(|a, b| {
    b.games.cmp(&a.games).then_with(|| a.opponent.cmp(&b.opponent))
});
for o in &mut opponents {
    o.score = r4((o.wins as f64 + 0.5 * o.draws as f64) / o.games as f64);
}
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games vs titled players: 187
```

## Split by speed, title and opening

Three breakdowns of the same game set:

- `by_speed` — record per time-control bucket.
- `by_title` — record against holders of each title, including how many distinct
  players hold it and a per-speed sub-split.
- `by_eco` — record per ECO opening code.

`wdl` is the shared rollup helper. The `stats` dict assembles everything into
the payload shape the static app consumes.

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

fn wdl(rows: &[GRec]) -> Wdl {
    let mut w = Wdl::default();
    for g in rows {
        w.games += 1;
        match g.outcome.as_str() {
            "win" => w.wins += 1,
            "draw" => w.draws += 1,
            _ => w.losses += 1,
        }
    }
    w
}

fn wdl_score(w: &Wdl) -> f64 {
    if w.games == 0 {
        0.0
    } else {
        r4((w.wins as f64 + 0.5 * w.draws as f64) / w.games as f64)
    }
}

fn wdl_json(w: &Wdl) -> serde_json::Value {
    json!({
        "games": w.games, "wins": w.wins, "draws": w.draws,
        "losses": w.losses, "score": wdl_score(w),
    })
}

fn speed_map(rows: &[GRec]) -> serde_json::Value {
    let mut m = serde_json::Map::new();
    for s in SPEEDS {
        let sub: Vec<GRec> = rows.iter().filter(|g| g.speed == s).cloned().collect();
        m.insert(s.to_string(), wdl_json(&wdl(&sub)));
    }
    serde_json::Value::Object(m)
}
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games vs titled players: 187
```

## Compute the splits

Using `wdl`: `by_speed` per time-control bucket, `by_title` per title (with
player counts and per-speed sub-splits), `by_eco` per opening — then assemble
everything into the `stats` payload.

```rust
let by_speed = speed_map(&games);

// title -> set of opponent usernames holding it
let mut title_users: HashMap<String, HashSet<String>> = HashMap::new();
for o in &opponents {
    for t in o.title.split('/') {
        title_users.entry(t.to_string()).or_default().insert(o.opponent.clone());
    }
}

let mut by_title = Vec::new();
for t in TITLES {
    let rows: Vec<GRec> = games
        .iter()
        .filter(|g| g.title.split('/').any(|x| x == t))
        .cloned()
        .collect();
    let w = wdl(&rows);
    let users = title_users.get(t);
    let mut usernames: Vec<String> = users
        .map(|s| s.iter().cloned().collect())
        .unwrap_or_default();
    usernames.sort();
    let mut e = serde_json::Map::new();
    e.insert("games".into(), json!(w.games));
    e.insert("wins".into(), json!(w.wins));
    e.insert("draws".into(), json!(w.draws));
    e.insert("losses".into(), json!(w.losses));
    e.insert("score".into(), json!(wdl_score(&w)));
    e.insert("title".into(), json!(t));
    e.insert("players".into(), json!(usernames.len()));
    e.insert("usernames".into(), json!(usernames));
    e.insert("by_speed".into(), speed_map(&rows));
    by_title.push(serde_json::Value::Object(e));
}

#[derive(Default)]
struct EcoAgg {
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
}
let mut eco_agg: HashMap<String, EcoAgg> = HashMap::new();
for g in &games {
    let e = eco_agg.entry(g.eco.clone()).or_default();
    e.games += 1;
    match g.outcome.as_str() {
        "win" => e.wins += 1,
        "draw" => e.draws += 1,
        _ => e.losses += 1,
    }
}
let mut eco_vec: Vec<(String, EcoAgg)> = eco_agg.into_iter().collect();
eco_vec.sort_by(|a, b| b.1.games.cmp(&a.1.games).then_with(|| a.0.cmp(&b.0)));
let by_eco: Vec<serde_json::Value> = eco_vec
    .iter()
    .map(|(eco, e)| {
        json!({
            "eco": eco,
            "games": e.games,
            "wins": e.wins,
            "draws": e.draws,
            "losses": e.losses,
            "score": r4((e.wins as f64 + 0.5 * e.draws as f64) / e.games as f64),
        })
    })
    .collect();

let totals = wdl(&games);
let stats = json!({
    "username": canonical.as_str(),
    "player": player_info,
    "generated_at": iso_now(),
    "totals": wdl_json(&totals),
    "by_speed": by_speed,
    "by_title": by_title,
    "by_eco": by_eco,
    "opponents": opponents.iter().map(|o| json!({
        "opponent": o.opponent,
        "title": o.title,
        "games": o.games,
        "wins": o.wins,
        "draws": o.draws,
        "losses": o.losses,
        "score": o.score,
        "first_date": o.first,
        "last_date": o.last,
    })).collect::<Vec<_>>(),
    "games": games.iter().map(|g| json!({
        "opponent": g.opponent,
        "title": g.title,
        "date": g.date,
        "result": g.result,
        "outcome": g.outcome,
        "eco": g.eco,
        "time_control": g.time_control,
        "speed": g.speed,
    })).collect::<Vec<_>>(),
});
println!("({}, {})", opponents.len(), serde_json::to_string(&wdl_json(&totals)).unwrap());
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games vs titled players: 187
(128, {"games":187,"wins":93,"draws":18,"losses":76,"score":0.5455})
```

## Export payloads

Three artefacts: `*_games.csv` (one row per titled-opponent game),
`*_games.json` + `*_opponents.json` (the raw records), and `*_stats.json` — the
aggregated payload that feeds `/apps/versus-masters/`. All written under `data/`
next to the notebook.

```rust
fn csv_field(s: &str) -> String {
    if s.contains(',') || s.contains('"') || s.contains('\n') || s.contains('\r') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

let slug = canonical.to_lowercase();
let mut csv = String::from("opponent,title,date,result,outcome,eco,time_control,speed\n");
for g in &games {
    csv.push_str(&[
        g.opponent.as_str(), g.title.as_str(), g.date.as_str(), g.result.as_str(),
        g.outcome.as_str(), g.eco.as_str(), g.time_control.as_str(), g.speed.as_str(),
    ].iter().map(|f| csv_field(f)).collect::<Vec<_>>().join(","));
    csv.push('\n');
}
std::fs::write(data_dir.join(format!("{slug}_games.csv")), csv).unwrap();
std::fs::write(
    data_dir.join(format!("{slug}_games.json")),
    serde_json::to_string_pretty(&stats["games"]).unwrap() + "\n",
).unwrap();
std::fs::write(
    data_dir.join(format!("{slug}_opponents.json")),
    serde_json::to_string_pretty(&stats["opponents"]).unwrap() + "\n",
).unwrap();
let out = data_dir.join(format!("{slug}_stats.json"));
std::fs::write(&out, serde_json::to_string_pretty(&stats).unwrap() + "\n").unwrap();
println!("{}", out.display());
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games vs titled players: 187
(128, {"games":187,"wins":93,"draws":18,"losses":76,"score":0.5455})
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_stats.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
println!(
    "{canonical}: {} games vs titled players, score {:.1}%",
    jget(&stats["totals"], "games").as_i64().unwrap_or(0),
    jget(&stats["totals"], "score").as_f64().unwrap_or(0.0) * 100.0
);
println!("{} distinct titled opponents", stats["opponents"].as_array().unwrap().len());
println!("\nBy time control:");
for s in SPEEDS {
    let v = &stats["by_speed"][s];
    let n = jget(v, "games").as_i64().unwrap_or(0);
    if n > 0 {
        println!(
            "  {:<7} {:>5}g  score {:>5.1}%",
            s, n,
            jget(v, "score").as_f64().unwrap_or(0.0) * 100.0
        );
    }
}
println!("\nBy title:");
for t in stats["by_title"].as_array().unwrap() {
    let n = jget(t, "games").as_i64().unwrap_or(0);
    if n > 0 {
        println!(
            "  {:<4} {:>5}g vs {:>4} players  score {:>5.1}%",
            jstr(t, "title"), n,
            jget(t, "players").as_i64().unwrap_or(0),
            jget(t, "score").as_f64().unwrap_or(0.0) * 100.0
        );
    }
}
println!("\nTop ECO openings:");
for e in stats["by_eco"].as_array().unwrap().iter().take(5) {
    println!(
        "  {:>5.1}%  ({:>3}g)  {}",
        jget(e, "score").as_f64().unwrap_or(0.0) * 100.0,
        jget(e, "games").as_i64().unwrap_or(0),
        jstr(e, "eco")
    );
}
println!("\nMost played titled opponents:");
for o in stats["opponents"].as_array().unwrap().iter().take(5) {
    println!(
        "  {:>3}g  score {:>5.1}%  {} ({})",
        jget(o, "games").as_i64().unwrap_or(0),
        jget(o, "score").as_f64().unwrap_or(0.0) * 100.0,
        jstr(o, "opponent"),
        jstr(o, "title")
    );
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

println!("\n### {canonical} — vs titled players\n");
let t = &stats["totals"];
let headline = md_table(
    &["Metric", "Value"],
    &[
        vec!["Games vs titled".into(), md_num(jget(t, "games").as_i64().unwrap_or(0))],
        vec!["Distinct titled opponents".into(), md_num(stats["opponents"].as_array().map(|a| a.len() as i64).unwrap_or(0))],
        vec!["W / D / L".into(), format!("{} / {} / {}", md_num(jget(t, "wins").as_i64().unwrap_or(0)), md_num(jget(t, "draws").as_i64().unwrap_or(0)), md_num(jget(t, "losses").as_i64().unwrap_or(0)))],
        vec!["Score".into(), format!("{:.1}%", jget(t, "score").as_f64().unwrap_or(0.0) * 100.0)],
    ],
);
println!("{headline}");

let sp_rows: Vec<Vec<String>> = SPEEDS
    .iter()
    .filter_map(|s| {
        let v = &stats["by_speed"][*s];
        let n = jget(v, "games").as_i64().unwrap_or(0);
        if n > 0 {
            Some(vec![
                if *s == "-" { "other".to_string() } else { s.to_string() },
                md_num(n),
                md_num(jget(v, "wins").as_i64().unwrap_or(0)),
                md_num(jget(v, "draws").as_i64().unwrap_or(0)),
                md_num(jget(v, "losses").as_i64().unwrap_or(0)),
                format!("{:.1}%", jget(v, "score").as_f64().unwrap_or(0.0) * 100.0),
            ])
        } else {
            None
        }
    })
    .collect();
if !sp_rows.is_empty() {
    println!("\n### By time control\n");
    println!("{}", md_table(&["Speed", "Games", "W", "D", "L", "Score"], &sp_rows));
}

let ti_rows: Vec<Vec<String>> = stats["by_title"]
    .as_array()
    .map(|a| {
        a.iter()
            .filter(|x| jget(x, "games").as_i64().unwrap_or(0) > 0)
            .map(|x| {
                vec![
                    jstr(x, "title").to_string(),
                    md_num(jget(x, "games").as_i64().unwrap_or(0)),
                    md_num(jget(x, "players").as_i64().unwrap_or(0)),
                    format!("{:.1}%", jget(x, "score").as_f64().unwrap_or(0.0) * 100.0),
                ]
            })
            .collect()
    })
    .unwrap_or_default();
if !ti_rows.is_empty() {
    println!("\n### By title\n");
    println!("{}", md_table(&["Title", "Games", "Players", "Score"], &ti_rows));
}

let eco_rows: Vec<Vec<String>> = stats["by_eco"]
    .as_array()
    .map(|a| {
        a.iter()
            .take(10)
            .map(|e| {
                vec![
                    jstr(e, "eco").to_string(),
                    md_num(jget(e, "games").as_i64().unwrap_or(0)),
                    format!("{:.1}%", jget(e, "score").as_f64().unwrap_or(0.0) * 100.0),
                ]
            })
            .collect()
    })
    .unwrap_or_default();
if !eco_rows.is_empty() {
    println!("\n### Top ECO openings\n");
    println!("{}", md_table(&["ECO", "Games", "Score"], &eco_rows));
}

let op_rows: Vec<Vec<String>> = stats["opponents"]
    .as_array()
    .map(|a| {
        a.iter()
            .take(10)
            .map(|o| {
                vec![
                    jstr(o, "opponent").to_string(),
                    jstr(o, "title").to_string(),
                    md_num(jget(o, "games").as_i64().unwrap_or(0)),
                    md_num(jget(o, "wins").as_i64().unwrap_or(0)),
                    md_num(jget(o, "draws").as_i64().unwrap_or(0)),
                    md_num(jget(o, "losses").as_i64().unwrap_or(0)),
                    format!("{:.1}%", jget(o, "score").as_f64().unwrap_or(0.0) * 100.0),
                ]
            })
            .collect()
    })
    .unwrap_or_default();
if !op_rows.is_empty() {
    println!("\n### Most played titled opponents\n");
    println!("{}", md_table(&["Opponent", "Title", "Games", "W", "D", "L", "Score"], &op_rows));
}
```

```text
Fetching titled players...
  GM: 1755 players
  IM: 2738 players
  FM: 5020 players
  CM: 2829 players
  NM: 2639 players
  WGM: 274 players
  WIM: 494 players
  WFM: 1006 players
  WCM: 678 players
  WNM: 34 players
Total titled usernames: 17467
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games vs titled players: 187
(128, {"games":187,"wins":93,"draws":18,"losses":76,"score":0.5455})
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_stats.json
redeyesdarknessmetaldrago: 187 games vs titled players, score 54.5%
128 distinct titled opponents

By time control:
  bullet    153g  score  55.9%
  blitz      34g  score  48.5%

By title:
  GM       4g vs    2 players  score   0.0%
  IM       4g vs    3 players  score  75.0%
  FM      42g vs   28 players  score  54.8%
  CM      41g vs   29 players  score  48.8%
  NM      64g vs   42 players  score  57.8%
  WIM      5g vs    4 players  score  80.0%
  WFM      9g vs    9 players  score  72.2%
  WCM     17g vs   10 players  score  50.0%
  WNM      1g vs    1 players  score   0.0%

Top ECO openings:
   57.2%  ( 76g)  A01
   51.1%  ( 45g)  B06
   73.7%  ( 19g)  A40
   50.0%  (  9g)  A04
   31.2%  (  8g)  A06

Most played titled opponents:
    8g  score  81.2%  fpawn (NM)
    5g  score  80.0%  CoachRic (NM)
    4g  score  12.5%  Backtothebeginning (CM)
    4g  score  50.0%  Lilyrishu (WCM)
    4g  score  50.0%  Optimus_Prime120 (FM)

### redeyesdarknessmetaldrago — vs titled players

| Metric | Value |
| --- | --- |
| Games vs titled | 187 |
| Distinct titled opponents | 128 |
| W / D / L | 93 / 18 / 76 |
| Score | 54.5% |


### By time control

| Speed | Games | W | D | L | Score |
| --- | --- | --- | --- | --- | --- |
| bullet | 153 | 78 | 15 | 60 | 55.9% |
| blitz | 34 | 15 | 3 | 16 | 48.5% |


### By title

| Title | Games | Players | Score |
| --- | --- | --- | --- |
| GM | 4 | 2 | 0.0% |
| IM | 4 | 3 | 75.0% |
| FM | 42 | 28 | 54.8% |
| CM | 41 | 29 | 48.8% |
| NM | 64 | 42 | 57.8% |
| WIM | 5 | 4 | 80.0% |
| WFM | 9 | 9 | 72.2% |
| WCM | 17 | 10 | 50.0% |
| WNM | 1 | 1 | 0.0% |


### Top ECO openings

| ECO | Games | Score |
| --- | --- | --- |
| A01 | 76 | 57.2% |
| B06 | 45 | 51.1% |
| A40 | 19 | 73.7% |
| A04 | 9 | 50.0% |
| A06 | 8 | 31.2% |
| A10 | 7 | 71.4% |
| A00 | 3 | 100.0% |
| A07 | 3 | 83.3% |
| A05 | 2 | 75.0% |
| B50 | 2 | 0.0% |


### Most played titled opponents

| Opponent | Title | Games | W | D | L | Score |
| --- | --- | --- | --- | --- | --- | --- |
| fpawn | NM | 8 | 6 | 1 | 1 | 81.2% |
| CoachRic | NM | 5 | 4 | 0 | 1 | 80.0% |
| Backtothebeginning | CM | 4 | 0 | 1 | 3 | 12.5% |
| Lilyrishu | WCM | 4 | 2 | 0 | 2 | 50.0% |
| Optimus_Prime120 | FM | 4 | 2 | 0 | 2 | 50.0% |
| leykunmesfin | FM | 4 | 3 | 0 | 1 | 75.0% |
| CarrotsandPizza | FM | 3 | 0 | 0 | 3 | 0.0% |
| ChessMayhem1 | CM | 3 | 0 | 0 | 3 | 0.0% |
| HomayoonTofighi | GM | 3 | 0 | 0 | 3 | 0.0% |
| dinevmk | FM | 3 | 1 | 0 | 2 | 33.3% |

()
```

## How it works

- `GET /titled/{title}` lists every player holding each FIDE-style title.
- Each monthly archive is fetched as PGN (`{archive}/pgn`) and parsed into
  per-game header tags; games against titled opponents are kept.
- W/D/L is derived from the PGN `Result` tag and the player's colour; speed
  comes from `TimeControl`, openings from `ECO`.
- The payload feeds the interactive `/apps/versus-masters/` page on this site;
  the original script is `page/mini-apps/chess/versus-masters/versus.py` in the
  profile repo.
