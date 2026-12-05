---
title: 'chess.com Rivalries (Rust Version)'
description:
  'Who a Chess.com player faces the most — most played opponents, dead heats,
  best scores, and worst matchups, computed from the public API.'
author: 'hieudoan'
date: '2026-11-29'
order: 1
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com']
---

# chess.com Rivalries

Who does a Chess.com player face the most — and who are their biggest rivals?
This notebook is the Mars port of the `rivalries` mini-app: it fetches the
player's monthly game archives from the public chess.com API, aggregates results
per opponent, enriches profiles, ranks the matchups, and exports the payload
that feeds the static mini-app.

Set `USER` in the setup cell, then run the cells top to bottom. The final
payload is also written to `data/<user>_rivalries.json` for the static mini-app.

## Setup

Imports and shared helpers. `USER` is the Chess.com username to analyse.
`MIN_GAMES` is the minimum head-to-head length before an opponent can appear in
the score-ranked tables — without it, a single lucky game would top every
ranking. `JSON_TOP` caps how many rows each table ships.

The helpers encode chess.com's result semantics: the winner's `result` is
`"win"`/`"won"`/`"variantwin"`, while `"resigned"`, `"checkmated"` and
`"timeout"` belong to the _losing_ side — so `outcome_for` needs both players'
result fields to classify a game. `side_of` picks out the user's side of a game
JSON; `add_wdl`/`score_of` are the aggregation primitives; `enrich_profile`
fetches title/avatar/name for display later.

```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const MAX_WORKERS: usize = 8;
const MIN_GAMES: i64 = 5;    // minimum games for score-based rankings (filters 1-game flukes)
const JSON_TOP: usize = 100; // rows shipped per score-ranked table
let data_dir = std::env::current_dir().unwrap().join("data");
std::fs::create_dir_all(&data_dir).unwrap();

// On the Chess.com API the winner's result is "win"/"won"/"variantwin";
// "resigned"/"checkmated"/"timeout"/"abandoned" are the loser's results.
const WIN_RESULTS: [&str; 3] = ["win", "won", "variantwin"];
const DRAW_RESULTS: [&str; 4] = ["agreed", "repetition", "insufficient", "startingposition"];
```

### `get_json`

Thin GET wrapper — centralises the User-Agent header chess.com requires and the
JSON decoding.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-rivalries-notebook/0.1")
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

### `iso_date`

Convert epoch seconds to `YYYY-MM-DD` — used for the first/last-seen bounds on
each opponent.

```rust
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

fn iso_date(ts: i64) -> String {
    if ts == 0 {
        return String::new();
    }
    let (y, m, d, ..) = ymd_hms(ts);
    format!("{y:04}-{m:02}-{d:02}")
}
```

### `outcome_for`

Classify a game from the user's perspective using **both** players' `result`
fields: the winner's result is `"win"`/`"won"`/`"variantwin"`, the loser's names
the method, and draws share a draw-method string. Classifying from both sides is
what makes timeout/resignation losses come out correctly.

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

### `side_of`

Return `(user_side, opponent_side)` for a game JSON, or `None` when `USER` isn't
one of the two players — the filter that decides which games count.

```rust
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

fn side_of<'a>(game: &'a serde_json::Value, user_lower: &str) -> Option<(&'a serde_json::Value, &'a serde_json::Value)> {
    let white = jget(game, "white");
    let black = jget(game, "black");
    if jstr(white, "username").to_lowercase() == user_lower {
        Some((white, black))
    } else if jstr(black, "username").to_lowercase() == user_lower {
        Some((black, white))
    } else {
        None
    }
}
```

### `add_wdl`

Increment an aggregation bucket's game count and the matching wins/draws/losses
counter in one place.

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
```

### `score_of`

Score = (wins + 0.5 × draws) / games — the chess.com convention used for every
ranking below.

```rust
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

fn score_of(w: &Wdl) -> f64 {
    if w.games == 0 {
        0.0
    } else {
        r4((w.wins as f64 + 0.5 * w.draws as f64) / w.games as f64)
    }
}

fn wdl_json(w: &Wdl) -> serde_json::Value {
    json!({
        "games": w.games, "wins": w.wins, "draws": w.draws,
        "losses": w.losses, "score": score_of(w),
    })
}
```

### `enrich_profile`

One `GET /player/{opp}` call → title/avatar/name for the opponents shown in the
tables; returns `{}` on failure so enrichment never breaks the run.

```rust
fn enrich_profile(username: &str) -> serde_json::Value {
    match get_json_opt(&format!("{BASE}/player/{username}")) {
        Some(p) => serde_json::json!({
            "title": jstr(&p, "title"),
            "avatar": jstr(&p, "avatar"),
            "name": jstr(&p, "name"),
        }),
        None => serde_json::json!({}),
    }
}
```

## Fetch the profile and archive list

`GET /player/{user}` resolves the canonical username, and
`GET /player/{user}/games/archives` lists every monthly archive — one JSON blob
of games per month. For an active account this is 50+ archives; the next cell
scans them all in parallel.

```rust
let user_lower = USER.to_lowercase();
let profile = get_json(&format!("{BASE}/player/{USER}"));
let archives = jget(&get_json(&format!("{BASE}/player/{USER}/games/archives")), "archives")
    .as_array()
    .map(|a| a.iter().filter_map(|u| u.as_str().map(String::from)).collect::<Vec<_>>())
    .unwrap_or_default();
println!("{}: {} archives", USER, archives.len());
```

```text
RedEyesDarknessMetalDrago: 55 archives
```

## Scan archives for the user's games

`scan_archive` pulls one archive's JSON and keeps only games where `side_of`
finds `USER` on either side, recording the opponent's username and both sides'
raw `result` strings plus the game date. The `ThreadPoolExecutor` fans the
archive requests out across `MAX_WORKERS = 8` connections — the dominant cost of
the notebook, since each archive can hold hundreds of games.

### `scan_archive`

Pull one archive's JSON and keep only games involving `USER`, recording the
opponent's username, both sides' raw `result` strings, and the game date.
Classification is deferred to the aggregation step.

```rust
#[derive(Clone)]
struct Rec {
    opponent: String,
    opp_result: String,
    user_result: String,
    date: String,
}

fn scan_archive(url: &str, user_lower: &str) -> Vec<Rec> {
    let data = match get_json_opt(url) {
        Some(d) => d,
        None => {
            println!("  archive failed {url}");
            return Vec::new();
        }
    };
    let mut found = Vec::new();
    for g in jget(&data, "games").as_array().into_iter().flatten() {
        let Some((user_side, opp_side)) = side_of(g, user_lower) else { continue };
        let opp = jstr(opp_side, "username");
        if opp.is_empty() {
            continue;
        }
        found.push(Rec {
            opponent: opp.to_string(),
            opp_result: jstr(opp_side, "result").to_string(),
            user_result: jstr(user_side, "result").to_string(),
            date: iso_date(ji64(g, "end_time").unwrap_or(0)),
        });
    }
    found
}
```

```text
RedEyesDarknessMetalDrago: 55 archives
```

## Scan all archives

Run `scan_archive` over every monthly archive in parallel, concatenate the kept
games — each a `(opponent, result, date)` triple — for the aggregation step.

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
let mut games: Vec<Rec> = Vec::new();
for chunk in chunks {
    games.extend(chunk);
}
games.sort_by(|a, b| a.date.cmp(&b.date));
println!("{}: {} games total", USER, games.len());
```

```text
RedEyesDarknessMetalDrago: 55 archives
RedEyesDarknessMetalDrago: 40974 games total
```

## Aggregate results per opponent

Every scanned game is classified win/draw/loss and folded into a per- opponent
bucket: games, W/D/L, and the first/last date seen (archives arrive
oldest-first, so the bounds fall out for free). `score_of` is the
chess.com-style score — wins count 1, draws 0.5.

```rust
// Per-opponent W/D/L aggregation. `order` preserves Python dict
// insertion order so stable sorts break ties identically.
#[derive(Clone)]
struct Opp {
    opponent: String,
    wdl: Wdl,
    first_date: String,
    last_date: String,
    score: f64,
    title: Option<String>,
    avatar: Option<String>,
    name: Option<String>,
}

let mut agg: HashMap<String, Opp> = HashMap::new();
let mut order: Vec<String> = Vec::new();
for g in &games {
    let key = g.opponent.to_lowercase();
    if !agg.contains_key(&key) {
        order.push(key.clone());
        agg.insert(key.clone(), Opp {
            opponent: g.opponent.clone(),
            wdl: Wdl::default(),
            first_date: g.date.clone(),
            last_date: g.date.clone(),
            score: 0.0,
            title: None,
            avatar: None,
            name: None,
        });
    }
    let o = agg.get_mut(&key).unwrap();
    o.wdl.add(outcome_for(&g.user_result, &g.opp_result));
    // Archives arrive oldest->newest, so first/last seen are the bounds.
    if !g.date.is_empty() {
        if o.first_date.is_empty() {
            o.first_date = g.date.clone();
        }
        o.last_date = g.date.clone();
    }
}

let mut opponents: Vec<Opp> = order.iter().map(|k| agg.remove(k).unwrap()).collect();
opponents.sort_by(|a, b| {
    b.wdl.games.cmp(&a.wdl.games)
        .then_with(|| a.opponent.to_lowercase().cmp(&b.opponent.to_lowercase()))
});
for o in &mut opponents {
    o.score = score_of(&o.wdl);
}
```

```text
RedEyesDarknessMetalDrago: 55 archives
RedEyesDarknessMetalDrago: 40974 games total
```

## Rank the opponents

From the aggregated table, four views emerge:

- `most` / `most_played` — sheer volume: who you play most.
- `best` / `worst` — score rankings restricted to `MIN_GAMES` games, the "who do
  you beat / who beats you" tables.
- `dead_heat` — the opponent whose score is closest to 50%, i.e. the true rival.
- `beat_me_most` — simply the worst matchup, for the callout card.

```rust
let contenders: Vec<usize> = (0..opponents.len())
    .filter(|&i| opponents[i].wdl.games >= MIN_GAMES)
    .collect();

let mut best_idx = contenders.clone();
best_idx.sort_by(|&a, &b| {
    opponents[b].score.partial_cmp(&opponents[a].score).unwrap()
        .then_with(|| opponents[b].wdl.games.cmp(&opponents[a].wdl.games))
        .then_with(|| opponents[a].opponent.to_lowercase().cmp(&opponents[b].opponent.to_lowercase()))
});
best_idx.truncate(JSON_TOP);

let mut worst_idx = contenders.clone();
worst_idx.sort_by(|&a, &b| {
    opponents[a].score.partial_cmp(&opponents[b].score).unwrap()
        .then_with(|| opponents[b].wdl.games.cmp(&opponents[a].wdl.games))
        .then_with(|| opponents[a].opponent.to_lowercase().cmp(&opponents[b].opponent.to_lowercase()))
});
worst_idx.truncate(JSON_TOP);

let dead_heat_idx = contenders
    .iter()
    .copied()
    .min_by(|&a, &b| {
        let da = (opponents[a].score - 0.5).abs();
        let db = (opponents[b].score - 0.5).abs();
        da.partial_cmp(&db).unwrap()
            .then_with(|| opponents[b].wdl.games.cmp(&opponents[a].wdl.games))
    });

let most_played_idx = if opponents.is_empty() { None } else { Some(0usize) };
let beat_me_most_idx = worst_idx.first().copied();
let most_idx: Vec<usize> = (0..opponents.len().min(JSON_TOP)).collect();
println!("({}, {})", opponents.len(), contenders.len());
```

```text
RedEyesDarknessMetalDrago: 55 archives
RedEyesDarknessMetalDrago: 40974 games total
(24730, 1066)
```

## Enrich opponent profiles

The rankings only carry usernames. Every opponent that appears in a callout or
table gets one `GET /player/{opponent}` call (parallel) to attach title, avatar
and display name — the fields the static mini-app renders.

```rust
// Enrich every opponent the dashboard displays (callouts + both tables).
let mut shown_order: Vec<String> = Vec::new();
let mut shown_set: HashMap<String, ()> = HashMap::new();
let mut mark_shown = |o: &Opp| {
    let k = o.opponent.to_lowercase();
    if !shown_set.contains_key(&k) {
        shown_set.insert(k.clone(), ());
        shown_order.push(k);
    }
};
for i in [most_played_idx, dead_heat_idx, beat_me_most_idx]
    .into_iter()
    .flatten()
{
    mark_shown(&opponents[i]);
}
for &i in most_idx.iter().chain(best_idx.iter()).chain(worst_idx.iter()) {
    mark_shown(&opponents[i]);
}

let shown_opponents: Vec<String> = shown_order
    .iter()
    .map(|k| {
        // recover the display username: first occurrence in `opponents`
        opponents
            .iter()
            .find(|o| o.opponent.to_lowercase() == *k)
            .unwrap()
            .opponent
            .clone()
    })
    .collect();
let profiles = par_map(&shown_opponents, MAX_WORKERS, |u| enrich_profile(u));

// Apply profiles back onto the shared opponent objects.
for (k, prof) in shown_order.iter().zip(profiles.iter()) {
    if prof.as_object().map(|m| m.is_empty()).unwrap_or(true) {
        continue;
    }
    if let Some(o) = opponents.iter_mut().find(|o| o.opponent.to_lowercase() == *k) {
        o.title = Some(jstr(prof, "title").to_string());
        o.avatar = Some(jstr(prof, "avatar").to_string());
        o.name = Some(jstr(prof, "name").to_string());
    }
}
```

```text
RedEyesDarknessMetalDrago: 55 archives
RedEyesDarknessMetalDrago: 40974 games total
(24730, 1066)
```

## Build and write the payload

The final `*_rivalries.json` assembles the profile, the three callouts, both
score tables and the most-played table into one document. This is the file the
`/apps/rivalries/` mini-app consumes — kept next to the notebook under `data/`
(gitignored; the curated copy lives in `src/components/apps/rivalries/`).

```rust
fn opp_json(o: &Opp) -> serde_json::Value {
    let mut m = serde_json::Map::new();
    m.insert("opponent".into(), json!(o.opponent));
    m.insert("games".into(), json!(o.wdl.games));
    m.insert("wins".into(), json!(o.wdl.wins));
    m.insert("draws".into(), json!(o.wdl.draws));
    m.insert("losses".into(), json!(o.wdl.losses));
    m.insert("first_date".into(), json!(o.first_date));
    m.insert("last_date".into(), json!(o.last_date));
    m.insert("score".into(), json!(o.score));
    if let Some(t) = &o.title {
        m.insert("title".into(), json!(t));
    }
    if let Some(a) = &o.avatar {
        m.insert("avatar".into(), json!(a));
    }
    if let Some(n) = &o.name {
        m.insert("name".into(), json!(n));
    }
    serde_json::Value::Object(m)
}

let pick = |idx: Option<usize>| idx.map(|i| opp_json(&opponents[i]));
let list = |idxs: &[usize]| idxs.iter().map(|&i| opp_json(&opponents[i])).collect::<Vec<_>>();

let uname = jstr(&profile, "username");
let uname = if uname.is_empty() { USER } else { uname };
let payload = serde_json::json!({
    "username": uname,
    "player": {
        "name": jstr(&profile, "name"),
        "username": uname,
        "avatar": jstr(&profile, "avatar"),
        "url": format!("https://www.chess.com/member/{USER}"),
    },
    "generated_at": iso_now(),
    "opponents": opponents.len(),
    "min_games": MIN_GAMES,
    "most_played": pick(most_played_idx),
    "most": list(&most_idx),
    "dead_heat": pick(dead_heat_idx),
    "beat_me_most": pick(beat_me_most_idx),
    "best": list(&best_idx),
    "worst": list(&worst_idx),
});

let out = data_dir.join(format!("{}_rivalries.json", user_lower));
std::fs::write(&out, serde_json::to_string_pretty(&payload).unwrap() + "\n").unwrap();
out
```

```text
RedEyesDarknessMetalDrago: 55 archives
RedEyesDarknessMetalDrago: 40974 games total
(24730, 1066)
"/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_rivalries.json"
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
fn commas(n: i64) -> String {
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

println!(
    "{}: {} distinct opponents, {} games",
    USER,
    payload["opponents"],
    commas(games.len() as i64)
);
println!("\nCallouts:");
for (label, key) in [
    ("Most played", "most_played"),
    ("Dead heat", "dead_heat"),
    ("Beat me most", "beat_me_most"),
]
{
    let o = &payload[key];
    if !o.is_null() {
        println!(
            "  {:<14} {:<24} {:>3}g  score {:>5.1}%",
            label,
            jstr(o, "opponent"),
            jget(o, "games").as_i64().unwrap_or(0),
            jget(o, "score").as_f64().unwrap_or(0.0) * 100.0
        );
    }
}
println!("\nI score against them most (top 5):");
for o in payload["best"].as_array().unwrap().iter().take(5) {
    println!(
        "  {:>5.1}%  ({:>3}g)  {}",
        jget(o, "score").as_f64().unwrap_or(0.0) * 100.0,
        jget(o, "games").as_i64().unwrap_or(0),
        jstr(o, "opponent")
    );
}
println!("\nThey score against me most (top 5):");
for o in payload["worst"].as_array().unwrap().iter().take(5) {
    println!(
        "  {:>5.1}%  ({:>3}g)  {}",
        jget(o, "score").as_f64().unwrap_or(0.0) * 100.0,
        jget(o, "games").as_i64().unwrap_or(0),
        jstr(o, "opponent")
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

println!("\n### {USER} — Rivalries\n");
println!("{} distinct opponents across {} games\n", payload["opponents"], commas(games.len() as i64));

fn opp_cells(o: &serde_json::Value) -> Vec<String> {
    vec![
        jstr(o, "opponent").to_string(),
        md_num(jget(o, "games").as_i64().unwrap_or(0)),
        md_num(jget(o, "wins").as_i64().unwrap_or(0)),
        md_num(jget(o, "draws").as_i64().unwrap_or(0)),
        md_num(jget(o, "losses").as_i64().unwrap_or(0)),
        format!("{:.1}%", jget(o, "score").as_f64().unwrap_or(0.0) * 100.0),
        jstr(o, "first_date").to_string(),
        jstr(o, "last_date").to_string(),
    ]
}

let mut cards: Vec<Vec<String>> = Vec::new();
for (label, key) in [("Most played", "most_played"), ("Dead heat", "dead_heat"), ("Beat me most", "beat_me_most")] {
    let o = &payload[key];
    if !o.is_null() {
        let mut row = vec![label.to_string()];
        row.extend(opp_cells(o));
        cards.push(row);
    }
}
if !cards.is_empty() {
    println!("### Callouts\n");
    println!("{}", md_table(&["Card", "Opponent", "Games", "W", "D", "L", "Score", "First", "Last"], &cards));
}

for (title, key) in [("I score against them most", "best"), ("They score against me most", "worst")] {
    if let Some(arr) = payload[key].as_array() {
        let rows: Vec<Vec<String>> = arr.iter().take(10).map(opp_cells).collect();
        if !rows.is_empty() {
            println!("\n### {title}\n");
            println!("{}", md_table(&["Opponent", "Games", "W", "D", "L", "Score", "First", "Last"], &rows));
        }
    }
}
```

```text
RedEyesDarknessMetalDrago: 55 archives
RedEyesDarknessMetalDrago: 40974 games total
(24730, 1066)
RedEyesDarknessMetalDrago: 24730 distinct opponents, 40,974 games

Callouts:
  Most played    wannabeeplayer            62g  score  76.6%
  Dead heat      Tham4242                  27g  score  50.0%
  Beat me most   ashwinikumar1081           8g  score   0.0%

I score against them most (top 5):
  100.0%  ( 12g)  BigMac9011
  100.0%  (  8g)  astgmtmr
  100.0%  (  8g)  Jay8877
  100.0%  (  6g)  jrphoner
  100.0%  (  6g)  Melvin01

They score against me most (top 5):
    0.0%  (  8g)  ashwinikumar1081
    0.0%  (  8g)  L8_Blooming_CHESS_Prodigy
    0.0%  (  7g)  bekim009
    0.0%  (  7g)  davidammi
    0.0%  (  6g)  Alex_kot

### RedEyesDarknessMetalDrago — Rivalries

24730 distinct opponents across 40,974 games

### Callouts

| Card | Opponent | Games | W | D | L | Score | First | Last |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Most played | wannabeeplayer | 62 | 43 | 9 | 10 | 76.6% | 2025-09-20 | 2026-06-11 |
| Dead heat | Tham4242 | 27 | 13 | 1 | 13 | 50.0% | 2025-09-10 | 2026-11-20 |
| Beat me most | ashwinikumar1081 | 8 | 0 | 0 | 8 | 0.0% | 2022-10-06 | 2023-07-25 |


### I score against them most

| Opponent | Games | W | D | L | Score | First | Last |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BigMac9011 | 12 | 12 | 0 | 0 | 100.0% | 2022-12-24 | 2022-12-24 |
| astgmtmr | 8 | 8 | 0 | 0 | 100.0% | 2021-10-14 | 2021-10-14 |
| Jay8877 | 8 | 8 | 0 | 0 | 100.0% | 2021-10-15 | 2021-10-15 |
| jrphoner | 6 | 6 | 0 | 0 | 100.0% | 2025-08-20 | 2026-08-17 |
| Melvin01 | 6 | 6 | 0 | 0 | 100.0% | 2023-04-10 | 2023-04-10 |
| sambhav | 6 | 6 | 0 | 0 | 100.0% | 2022-03-17 | 2022-07-03 |
| shrish2020 | 6 | 6 | 0 | 0 | 100.0% | 2022-04-21 | 2023-02-21 |
| 1chidi | 5 | 5 | 0 | 0 | 100.0% | 2022-06-07 | 2022-10-10 |
| Crocodile2025 | 5 | 5 | 0 | 0 | 100.0% | 2025-08-21 | 2026-09-13 |
| pdx4343 | 5 | 5 | 0 | 0 | 100.0% | 2022-03-31 | 2023-01-11 |


### They score against me most

| Opponent | Games | W | D | L | Score | First | Last |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ashwinikumar1081 | 8 | 0 | 0 | 8 | 0.0% | 2022-10-06 | 2023-07-25 |
| L8_Blooming_CHESS_Prodigy | 8 | 0 | 0 | 8 | 0.0% | 2026-04-18 | 2026-09-14 |
| bekim009 | 7 | 0 | 0 | 7 | 0.0% | 2025-04-27 | 2026-12-02 |
| davidammi | 7 | 0 | 0 | 7 | 0.0% | 2024-07-24 | 2026-11-24 |
| Alex_kot | 6 | 0 | 0 | 6 | 0.0% | 2025-08-23 | 2026-02-24 |
| studenteyasmin | 6 | 0 | 0 | 6 | 0.0% | 2022-04-21 | 2022-12-25 |
| Amnay86 | 5 | 0 | 0 | 5 | 0.0% | 2026-06-03 | 2026-11-14 |
| anandpaxon | 5 | 0 | 0 | 5 | 0.0% | 2024-01-22 | 2026-04-06 |
| denreyyyyy | 5 | 0 | 0 | 5 | 0.0% | 2026-07-06 | 2026-07-15 |
| Dexo_Chess | 5 | 0 | 0 | 5 | 0.0% | 2026-03-06 | 2026-06-04 |
```

## How it works

- `GET /player/{user}/games/archives` lists monthly archive URLs.
- Each archive's JSON games are scanned in parallel; every game is classified
  win/draw/loss from both players' `result` fields.
- Opponents are aggregated, ranked by games played and by score (min `MIN_GAMES`
  games), then enriched via `GET /player/{opponent}` for title/avatar/name.

The interactive version lives at `/apps/rivalries/` on this site; the original
script is `page/mini-apps/chess/rivalries/rivalries.py` in the profile repo.
