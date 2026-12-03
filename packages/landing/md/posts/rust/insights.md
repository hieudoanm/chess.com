---
title: 'chess.com Insights (Rust Version)'
description:
  'A chess.com and lichess.org-style insights dashboard rebuilt from the public
  chess.com API — accuracy, openings, time controls, colour splits, rating
  history, form and streaks.'
author: 'hieudoan'
date: '2026-11-29'
order: 3
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'lichess']
---

# chess.com Insights

Chess.com's 2021 **Insights** launch promised three things: identify your
strengths, pinpoint your weaknesses, and discover whimsical stats. This notebook
rebuilds as much of that as the public API allows, alongside the
lichess.org-style performance dashboard:

- **Strengths / weaknesses** — score by time control, colour, opening, time of
  day (UTC), a wild-vs-solid proxy, and frequent opponents' countries.
- **Whimsical stats** — daypart splits, streaks, and best/worst buckets.
- **lichess.org Insights analogue** — accuracy, rating history and monthly form
  (accuracy is sparse: chess.com publishes it for few games).

Set `USER` in the setup cell, then run the cells top to bottom. The aggregated
payload is written to `data/` as JSON.

Honest gaps: no engine evals, no blunder / mistake / inaccuracy counts, no
official sharp-vs-solid or piece-hanging stats, and opponent country is enriched
only for the most frequent opponents (`COUNTRY_TOP_OPPONENTS`).

## Setup

Imports and shared helpers. `USER` is the Chess.com username; `DATA_DIR` is
where payloads land. Beyond the usual `get_json` fetch wrapper, this notebook
needs two extras:

- `pgn_wildness` — a wild-vs-solid _proxy_: it strips PGN headers and comments
  from the movetext, then measures capture/check density (`x`, `+`, `#` tokens
  per move). Chess.com's official style stats are not public, so this is an
  approximation, documented as such.
- `daypart` / `fmt_date` / `opening_name` — bucket an epoch hour into
  night/morning/afternoon/evening (UTC), format dates, and decode ECO URL slugs
  into opening names.

`outcome_for` maps a single side's `result` string to win/draw/loss — note this
notebook uses the _player's own_ result field (the newer notebooks use both
sides; see the How-it-works cell for the semantics).

```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const MAX_WORKERS: usize = 8;
let data_dir = std::env::current_dir().unwrap().join("data");
std::fs::create_dir_all(&data_dir).unwrap();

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
```

### `get_json`

Thin GET wrapper — every API call in the notebook goes through here so the
User-Agent header (which chess.com requires) and the JSON decoding live in
exactly one place.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-insights-notebook/0.1")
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

### `outcome_for`

Map a player's own `result` string to win/draw/loss. Note the one-sided
semantics this relies on: the winner's result is `"win"` while the loser's names
the method (`"resigned"`, `"checkmated"`, `"timeout"`). This helper is applied
to the user's side only — the newer notebooks in this folder classify from
_both_ sides' result fields instead, which is more robust.

```rust
fn outcome_for(player_result: &str) -> &'static str {
    if matches!(player_result, "win" | "won" | "variantwin") {
        "win"
    } else if matches!(
        player_result,
        "draw" | "agreed" | "repetition" | "insufficient" | "stalemate"
            | "timevsinsufficient" | "variantdraw" | "startingposition"
    ) {
        "draw"
    } else {
        "loss"
    }
}
```

### `fmt_date`

Convert epoch seconds to a `YYYY.MM.DD` label — the format used for monthly
grouping and display throughout.

```rust
fn fmt_date(seconds: i64) -> String {
    let (y, m, d, ..) = ymd_hms(seconds);
    format!("{y:04}.{m:02}.{d:02}")
}
```

### `opening_name`

Decode an ECO URL slug such as `Nimzowitsch-Larsen-Attack-Classical-Variation`
into a readable opening title by splitting on dashes and capitalising.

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
    slug.split('-')
        .filter(|w| !w.is_empty())
        .map(py_capitalize)
        .collect::<Vec<_>>()
        .join(" ")
}
```

### `pgn_wildness`

Wild-vs-solid _proxy_: strip PGN headers and comments from the movetext, then
measure capture/check density (`x`, `+`, `#` tokens per move). Chess.com's
official sharp-vs-solid classification is not public, so this token-density
measure stands in for it — treat the split as approximate.

```rust
fn pgn_wildness(pgn: &str) -> f64 {
    // strip PGN header lines (starting with '['), then {comments},
    // then move numbers (digits followed by dots).
    let mut text = String::new();
    for ln in pgn.replace("\r\n", "\n").split('\n') {
        if !ln.starts_with('[') {
            text.push_str(ln);
            text.push('\n');
        }
    }
    // remove {...} comments
    let mut no_comments = String::with_capacity(text.len());
    let mut in_comment = false;
    for ch in text.chars() {
        if in_comment {
            if ch == '}' {
                in_comment = false;
            }
        } else if ch == '{' {
            in_comment = true;
        } else {
            no_comments.push(ch);
        }
    }
    // remove \d+\.+ (move numbers)
    let chars: Vec<char> = no_comments.chars().collect();
    let mut movetext = String::with_capacity(no_comments.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i].is_ascii_digit() {
            let mut j = i;
            while j < chars.len() && chars[j].is_ascii_digit() {
                j += 1;
            }
            let mut k = j;
            while k < chars.len() && chars[k] == '.' {
                k += 1;
            }
            if k > j {
                // digits followed by at least one dot: a move number
                i = k;
                continue;
            }
            // plain digits (e.g. castling 0-0): keep
            for c in &chars[i..j] {
                movetext.push(*c);
            }
            i = j;
        } else {
            movetext.push(chars[i]);
            i += 1;
        }
    }
    let tokens: Vec<&str> = movetext
        .split_whitespace()
        .filter(|t| !matches!(*t, "1-0" | "0-1" | "1/2-1/2" | "*"))
        .collect();
    if tokens.is_empty() {
        return 0.0;
    }
    let tactical: usize = tokens
        .iter()
        .map(|t| {
            (t.contains('x') as usize)
                + ((t.contains('+') || t.contains('#')) as usize)
        })
        .sum();
    r4(tactical as f64 / tokens.len() as f64)
}
```

### `daypart`

Bucket a UTC hour into night/morning/afternoon/evening — the time-of-day
dimension used by the whimsical stats.

```rust
fn daypart(hour: u32) -> &'static str {
    if (6..12).contains(&hour) {
        "morning"
    } else if (12..18).contains(&hour) {
        "afternoon"
    } else if (18..22).contains(&hour) {
        "evening"
    } else {
        "night"
    }
}
```

## Fetch profile, ratings and archives

`GET /player/{user}` + `/stats` give the profile card and current rating per
time control. The archives endpoint lists the monthly game archives to scan.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = jstr(&profile, "username");
let canonical = if canonical.is_empty() { USER } else { canonical }.to_string();
let player_info = json!({
    "name": jstr(&profile, "name"),
    "country": jstr(&profile, "country"),
    "joined": ji64(&profile, "joined").unwrap_or(0),
    "url": jstr(&profile, "url"),
    "avatar": jstr(&profile, "avatar"),
});
let stats_resp = get_json(&format!("{BASE}/player/{canonical}/stats"));
let mut ratings = serde_json::Map::new();
if let Some(obj) = stats_resp.as_object() {
    for (key, section) in obj {
        if key.starts_with("chess_") {
            if let Some(r) = jget(jget(section, "last"), "rating").as_i64() {
                if r != 0 {
                    ratings.insert(key[6..].to_string(), json!(r));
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
println!("Player: {canonical} ({})", jstr(&profile, "name"));
println!("Ratings: {{{ratings_s}}}");

let arch_resp = get_json(&format!("{BASE}/player/{canonical}/games/archives"));
let mut archives = jget(&arch_resp, "archives")
    .as_array()
    .map(|a| a.iter().filter_map(|u| u.as_str().map(String::from)).collect::<Vec<_>>())
    .unwrap_or_default();
archives.sort();
println!("Archives to scan: {}", archives.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

## Normalise each game

`fetch_archive` wraps one archive call with error tolerance. `normalize`
flattens a game JSON into an insight record: date, UTC hour (for daypart
splits), `wildness` from the PGN, opponent, colour, outcome, opening, time
class/control, rating snapshots for both sides, and accuracies where published.
Games not involving `USER` return `None`.

```rust
let user_lower = canonical.to_lowercase();
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

### `fetch_archive`

Fetch one monthly archive's game list, returning an empty list on failure so a
single bad archive can't abort the whole scan.

```rust
fn fetch_archive(url: &str) -> Vec<serde_json::Value> {
    match get_json_opt(url) {
        Some(d) => jget(&d, "games")
            .as_array()
            .cloned()
            .unwrap_or_default(),
        None => {
            println!("  archive failed {url}");
            Vec::new()
        }
    }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

### `normalize`

Flatten one game JSON into an insight record: date, UTC hour (for daypart
splits), `wildness` from the PGN, opponent, colour, outcome, opening name, time
class/control, rating snapshots for both sides, and accuracies where published.
Returns `None` for games that don't involve `USER` — the caller filters those
out.

```rust
fn normalize(g: &serde_json::Value, user_lower: &str) -> Option<serde_json::Value> {
    let white = jget(g, "white");
    let black = jget(g, "black");
    let (me, opp, color) = if jstr(white, "username").eq_ignore_ascii_case(user_lower) {
        (white, black, "white")
    } else if jstr(black, "username").eq_ignore_ascii_case(user_lower) {
        (black, white, "black")
    } else {
        return None;
    };
    let end = ji64(g, "end_time").unwrap_or(0);
    let (_, _, _, hour, _, _) = ymd_hms(end);
    let acc = jget(g, "accuracies");
    let tc = jstr(g, "time_class");
    let tctl = jstr(g, "time_control");
    Some(json!({
        "date": fmt_date(end),
        "end_time": jget(g, "end_time"),
        "hour_utc": hour,
        "wildness": pgn_wildness(jstr(g, "pgn")),
        "opponent": jstr(opp, "username"),
        "color": color,
        "outcome": outcome_for(jstr(me, "result")),
        "result": jstr(g, "result"),
        "opening": opening_name(jstr(g, "eco")),
        "time_class": if tc.is_empty() { "-" } else { tc },
        "time_control": if tctl.is_empty() { "-" } else { tctl },
        "rated": jget(g, "rated").as_bool().unwrap_or(false),
        "my_rating": jget(me, "rating"),
        "opp_rating": jget(opp, "rating"),
        "accuracy": jget(acc, color),
        "opp_accuracy": jget(acc, if color == "white" { "black" } else { "white" }),
    }))
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

## Scan all archives

Fan the archive requests out over `MAX_WORKERS` threads, normalise every game,
drop non-matches, and sort by date — the ordering the streak and form analyses
rely on.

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

let mut games: Vec<serde_json::Value> = Vec::new();
for chunk in par_map(&archives, MAX_WORKERS, |url| fetch_archive(url)) {
    for g in chunk {
        if let Some(r) = normalize(&g, &user_lower) {
            games.push(r);
        }
    }
}
games.sort_by(|a, b| jstr(a, "date").cmp(jstr(b, "date")));
println!("Games analysed: {}", games.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Core W/D/L splits

`wdl` is the standard rollup; `mean` is its numeric cousin for accuracies. The
first aggregates are the bread-and-butter splits every insights dashboard leads
with: `totals`, `by_class` (time control) and `by_color`.

### `wdl`

The standard rollup used everywhere below: games / wins / draws / losses plus
`score` (wins + half draws, over games) — the chess.com scoring convention.

```rust
fn wdl(rows: &[&serde_json::Value]) -> serde_json::Value {
    let w = rows.iter().filter(|g| jstr(g, "outcome") == "win").count() as i64;
    let d = rows.iter().filter(|g| jstr(g, "outcome") == "draw").count() as i64;
    let l = rows.iter().filter(|g| jstr(g, "outcome") == "loss").count() as i64;
    let n = rows.len() as i64;
    json!({
        "games": n, "wins": w, "draws": d, "losses": l,
        "score": if n == 0 { 0.0 } else {
            r4((w as f64 + 0.5 * d as f64) / n as f64)
        },
    })
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

### `mean`

Numeric mean that skips `None` values — needed because accuracies exist for only
a small share of games.

```rust
fn mean(vals: Vec<f64>) -> serde_json::Value {
    if vals.is_empty() {
        serde_json::Value::Null
    } else {
        json!(r1(vals.iter().sum::<f64>() / vals.len() as f64))
    }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Apply the core splits

Roll the classified games up three ways: `totals` overall, `by_class` per time
control, and `by_color` as White vs Black — the splits every insights dashboard
leads with.

```rust
let totals = wdl(&games.iter().collect::<Vec<_>>());
let mut by_class = serde_json::Map::new();
for c in ["bullet", "blitz", "rapid", "daily"] {
    let rows: Vec<&serde_json::Value> = games
        .iter()
        .filter(|g| jstr(g, "time_class") == c)
        .collect();
    by_class.insert(c.to_string(), wdl(&rows));
}
let mut by_color = serde_json::Map::new();
for c in ["white", "black"] {
    let rows: Vec<&serde_json::Value> = games
        .iter()
        .filter(|g| jstr(g, "color") == c)
        .collect();
    by_color.insert(c.to_string(), wdl(&rows));
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Opening performance

Aggregate W/D/L per ECO opening, sorted by volume — the "score by opening" table
lichess Insights is known for.

```rust
#[derive(Default, Clone)]
struct OpeningAgg {
    name: String,
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
}
let mut opening_agg: HashMap<String, OpeningAgg> = HashMap::new();
for g in &games {
    let opening = jstr(g, "opening");
    let key = if opening.is_empty() { "?".to_string() } else { opening.to_string() };
    let e = opening_agg.entry(key).or_insert_with(|| OpeningAgg {
        name: opening.to_string(),
        ..Default::default()
    });
    e.games += 1;
    match jstr(g, "outcome") {
        "win" => e.wins += 1,
        "draw" => e.draws += 1,
        _ => e.losses += 1,
    }
}
let mut by_opening: Vec<serde_json::Value> = opening_agg
    .values()
    .map(|e| {
        json!({
            "name": e.name,
            "games": e.games,
            "wins": e.wins,
            "draws": e.draws,
            "losses": e.losses,
            "score": r4((e.wins as f64 + 0.5 * e.draws as f64) / e.games as f64),
        })
    })
    .collect();
by_opening.sort_by(|a, b| {
    jget(b, "games").as_i64().cmp(&jget(a, "games").as_i64())
        .then_with(|| jstr(a, "name").cmp(jstr(b, "name")))
});
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Accuracy profile

chess.com publishes per-game accuracies for only a small share of games. Where
present: overall mean, mean per outcome, and the count of sloppy games (<70) —
plus the ten worst for inspection.

```rust
let acc_games: Vec<&serde_json::Value> = games
    .iter()
    .filter(|g| !jget(g, "accuracy").is_null())
    .collect();
let acc_vals = |o: Option<&str>| -> Vec<f64> {
    acc_games
        .iter()
        .filter(|g| match o {
            Some(x) => jstr(g, "outcome") == x,
            None => true,
        })
        .filter_map(|g| jget(g, "accuracy").as_f64())
        .collect()
};
let mut worst_acc: Vec<&serde_json::Value> = acc_games.clone();
worst_acc.sort_by(|a, b| {
    jget(a, "accuracy").as_f64().partial_cmp(&jget(b, "accuracy").as_f64()).unwrap()
});
worst_acc.truncate(10);
let accuracy = json!({
    "games": acc_games.len(),
    "mean": mean(acc_vals(None)),
    "by_outcome": {
        "win": mean(acc_vals(Some("win"))),
        "draw": mean(acc_vals(Some("draw"))),
        "loss": mean(acc_vals(Some("loss"))),
    },
    "sloppy": acc_games
        .iter()
        .filter(|g| jget(g, "accuracy").as_f64().unwrap_or(0.0) < 70.0)
        .count(),
    "worst": worst_acc.iter().map(|g| (*g).clone()).collect::<Vec<_>>(),
});
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Rating history

Each game's `rating` field is the player's rating _for that time class_ after
the game, so the per-game series is a genuine rating history — the analogue of
the lichess Insights graph. Series are kept per `time_class` and sorted by date.

```rust
let mut rating_history: serde_json::Map<String, serde_json::Value> =
    serde_json::Map::new();
let mut rating_class_order: Vec<String> = Vec::new();
for g in &games {
    if jget(g, "my_rating").is_null() {
        continue;
    }
    let cls = jstr(g, "time_class").to_string();
    if !rating_history.contains_key(&cls) {
        rating_class_order.push(cls.clone());
        rating_history.insert(cls.clone(), json!([]));
    }
    if let serde_json::Value::Array(rows) = rating_history.get_mut(&cls).unwrap() {
        rows.push(json!({
            "date": jstr(g, "date"),
            "rating": jget(g, "my_rating"),
            "opponent": jget(g, "opp_rating"),
        }));
    }
}
for cls in &rating_class_order {
    if let Some(serde_json::Value::Array(rows)) = rating_history.get_mut(cls) {
        rows.sort_by(|a, b| jstr(a, "date").cmp(jstr(b, "date")));
    }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Monthly form and streaks

`form` rolls W/D/L up per calendar month for the form table. `streaks` tracks
the longest unbeaten run, longest win streak and worst losing skid across the
whole chronology.

```rust
#[derive(Default)]
struct MonthlyAgg {
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
}
let mut monthly: HashMap<String, MonthlyAgg> = HashMap::new();
for g in &games {
    let m = jstr(g, "date")[..7].to_string();
    let e = monthly.entry(m).or_default();
    e.games += 1;
    match jstr(g, "outcome") {
        "win" => e.wins += 1,
        "draw" => e.draws += 1,
        _ => e.losses += 1,
    }
}
let mut month_keys: Vec<&String> = monthly.keys().collect();
month_keys.sort();
let form: Vec<serde_json::Value> = month_keys
    .iter()
    .map(|m| {
        let e = &monthly[*m];
        json!({
            "month": *m,
            "games": e.games,
            "wins": e.wins,
            "draws": e.draws,
            "losses": e.losses,
            "score": r4((e.wins as f64 + 0.5 * e.draws as f64) / e.games as f64),
        })
    })
    .collect();

let mut best_unbeaten = 0i64;
let mut best_wins = 0i64;
let mut best_skid = 0i64;
let (mut cu, mut cw, mut cs) = (0i64, 0i64, 0i64);
for g in &games {
    let o = jstr(g, "outcome");
    if o == "loss" {
        cu = 0;
        cw = 0;
        cs += 1;
        best_skid = best_skid.max(cs);
    } else if o == "win" {
        cu += 1;
        cw += 1;
        cs = 0;
        best_wins = best_wins.max(cw);
    } else {
        cu += 1;
        cs = 0;
    }
    best_unbeaten = best_unbeaten.max(cu);
}
let streaks = json!({
    "unbeaten": best_unbeaten,
    "wins_between_defeats": best_wins,
    "worst_skid": best_skid,
});
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
```

## Write the payloads

`insights` assembles the full document (including the raw `games` array) into
`*_insights.json`; `summary` is the slim version — aggregates, the
monthly-thinned rating history and the 50 most recent games — that feeds the
static `/apps/insights/` page.

```rust
let generated_at = iso_now();
let mut insights = json!({
    "username": canonical.as_str(),
    "player": &player_info,
    "generated_at": generated_at,
    "ratings": serde_json::Value::Object(ratings.clone()),
    "totals": &totals,
    "by_class": serde_json::Value::Object(by_class.clone()),
    "by_color": serde_json::Value::Object(by_color.clone()),
    "by_opening": &by_opening,
    "accuracy": &accuracy,
    "rating_history": serde_json::Value::Object(rating_history.clone()),
    "form": &form,
    "streaks": &streaks,
    "games": &games,
});
let slug = canonical.to_lowercase();
std::fs::write(
    data_dir.join(format!("{slug}_insights.json")),
    serde_json::to_string_pretty(&insights).unwrap() + "\n",
)
.unwrap();

// Slim payload for the static /posts/insights/ page — aggregates only,
// with rating history thinned to last rating per month.
let mut rating_monthly = serde_json::Map::new();
for cls in &rating_class_order {
    let mut by_month: HashMap<String, serde_json::Value> = HashMap::new();
    if let Some(serde_json::Value::Array(rows)) = rating_history.get(cls) {
        for r in rows {
            by_month.insert(jstr(r, "date")[..7].to_string(), jget(r, "rating").clone());
        }
    }
    let mut months: Vec<&String> = by_month.keys().collect();
    months.sort();
    rating_monthly.insert(
        cls.clone(),
        json!(months
            .iter()
            .map(|m| json!({"month": *m, "rating": by_month[*m]}))
            .collect::<Vec<_>>()),
    );
}
let recent: Vec<serde_json::Value> = games.iter().rev().take(50).cloned().collect();
let mut summary = json!({
    "username": canonical.as_str(),
    "player": &player_info,
    "generated_at": generated_at,
    "ratings": serde_json::Value::Object(ratings.clone()),
    "totals": &totals,
    "by_class": serde_json::Value::Object(by_class.clone()),
    "by_color": serde_json::Value::Object(by_color.clone()),
    "by_opening": by_opening.iter().take(50).cloned().collect::<Vec<_>>(),
    "accuracy": &accuracy,
    "rating_monthly": serde_json::Value::Object(rating_monthly),
    "form": &form,
    "streaks": &streaks,
    "recent": recent,
});
std::fs::write(
    data_dir.join(format!("{slug}_insights_summary.json")),
    serde_json::to_string_pretty(&summary).unwrap() + "\n",
)
.unwrap();
println!("({}, {})", games.len(), totals);
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

## Strengths, weaknesses and whimsical stats

The article-inspired layer on top of the raw splits. Constants at the top tune
the callouts: `MIN_GROUP_GAMES` is the minimum bucket size before it can be
named a strength/weakness, `OPENING_MIN_GAMES` gates the opening callouts, and
the `COUNTRY_*` knobs bound the extra API calls for opponent-country enrichment.

`best_row`/`worst_row` pick the extreme buckets; `by_time_of_day` and `by_style`
(wild vs solid, split at the median `wildness`) are computed purely from data
already fetched.

```rust
const DAYPARTS: [&str; 4] = ["night", "morning", "afternoon", "evening"];
const CLASS_ORDER: [&str; 4] = ["bullet", "blitz", "rapid", "daily"];
const MIN_GROUP_GAMES: i64 = 20;
const OPENING_MIN_GAMES: i64 = 20;
const COUNTRY_TOP_OPPONENTS: usize = 200;
const COUNTRY_MIN_GAMES: i64 = 3;
const COUNTRY_MIN_SCORE_GAMES: i64 = 5;

fn class_label(c: &str) -> &str {
    match c {
        "bullet" => "Bullet",
        "blitz" => "Blitz",
        "rapid" => "Rapid",
        "daily" => "Daily",
        _ => c,
    }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

### `wdl_named`

Attach a display `name` to a WDL bucket so result tables can label each row
(e.g. `Bullet`, `White`).

```rust
fn wdl_named(name: &str, s: &serde_json::Value) -> serde_json::Value {
    let mut m = serde_json::Map::new();
    m.insert("name".to_string(), json!(name));
    if let serde_json::Value::Object(obj) = s {
        for (k, v) in obj {
            m.insert(k.clone(), v.clone());
        }
    }
    serde_json::Value::Object(m)
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

### `best_row`

Pick the highest-score bucket among rows with at least `min_games` games — the
"strength" callout. Ties break toward the larger sample.

```rust
fn best_row(rows: &[serde_json::Value], min_games: i64) -> serde_json::Value {
    let mut best: Option<&serde_json::Value> = None;
    for r in rows {
        if jget(r, "games").as_i64().unwrap_or(0) < min_games {
            continue;
        }
        let better = match best {
            None => true,
            Some(b) => {
                let (rs, gs) = (jget(r, "score").as_f64().unwrap_or(0.0), jget(r, "games").as_i64().unwrap_or(0));
                let (bs, bg) = (jget(b, "score").as_f64().unwrap_or(0.0), jget(b, "games").as_i64().unwrap_or(0));
                rs > bs || (rs == bs && gs > bg)
            }
        };
        if better {
            best = Some(r);
        }
    }
    best.cloned().unwrap_or(serde_json::Value::Null)
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

### `worst_row`

Pick the lowest-score bucket among rows with at least `min_games` games — the
"weakness" callout.

```rust
fn worst_row(rows: &[serde_json::Value], min_games: i64) -> serde_json::Value {
    let mut worst: Option<&serde_json::Value> = None;
    for r in rows {
        if jget(r, "games").as_i64().unwrap_or(0) < min_games {
            continue;
        }
        let worse = match worst {
            None => true,
            Some(w) => {
                let (rs, gs) = (jget(r, "score").as_f64().unwrap_or(0.0), jget(r, "games").as_i64().unwrap_or(0));
                let (ws, wg) = (jget(w, "score").as_f64().unwrap_or(0.0), jget(w, "games").as_i64().unwrap_or(0));
                rs < ws || (rs == ws && gs > wg)
            }
        };
        if worse {
            worst = Some(r);
        }
    }
    worst.cloned().unwrap_or(serde_json::Value::Null)
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

## Time-of-day and style splits

Using the helpers above: `by_time_of_day` buckets games by UTC daypart, and
`by_style` splits at the median `wildness` into wild vs solid halves.

```rust
let mut by_time_of_day = serde_json::Map::new();
for p in DAYPARTS {
    let rows: Vec<&serde_json::Value> = games
        .iter()
        .filter(|g| {
            let h = jget(g, "hour_utc").as_u64().unwrap_or(0) as u32;
            daypart(h) == p
        })
        .collect();
    by_time_of_day.insert(p.to_string(), wdl(&rows));
}

let mut wild_scores: Vec<f64> = games
    .iter()
    .filter_map(|g| jget(g, "wildness").as_f64())
    .collect();
wild_scores.sort_by(|a, b| a.partial_cmp(b).unwrap());
let wild_median = if wild_scores.is_empty() {
    0.0
} else {
    wild_scores[wild_scores.len() / 2]
};
let wild_rows: Vec<&serde_json::Value> = games
    .iter()
    .filter(|g| jget(g, "wildness").as_f64().unwrap_or(0.0) > wild_median)
    .collect();
let solid_rows: Vec<&serde_json::Value> = games
    .iter()
    .filter(|g| jget(g, "wildness").as_f64().unwrap_or(0.0) <= wild_median)
    .collect();
let by_style = json!({
    "wild": wdl(&wild_rows),
    "solid": wdl(&solid_rows),
});
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

## Opponent country enrichment

The one section needing extra API calls: for the `COUNTRY_TOP_OPPONENTS` most
frequent opponents (min `COUNTRY_MIN_GAMES` games each), fetch
`GET /player/{opp}` for the country URL and `GET /country/{code}` for its name,
then aggregate the user's record by opponent country. `country_coverage` records
how many games that represents, since coverage is partial by design.

```rust
let mut opp_counts: HashMap<String, i64> = HashMap::new();
for g in &games {
    *opp_counts
        .entry(jstr(g, "opponent").to_lowercase())
        .or_insert(0) += 1;
}
let mut eligible: Vec<(String, i64)> = opp_counts
    .iter()
    .filter(|(_, c)| **c >= COUNTRY_MIN_GAMES)
    .map(|(u, c)| (u.clone(), *c))
    .collect();
eligible.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
eligible.truncate(COUNTRY_TOP_OPPONENTS);
let top_opponents: Vec<String> = eligible.iter().map(|(u, _)| u.clone()).collect();
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

### `fetch_country_code`

One `GET /player/{opp}` call → the opponent's uppercase country code, or `None`
when the profile has no country set or the call fails.

```rust
fn fetch_country_code(username: &str) -> (String, Option<String>) {
    match get_json_opt(&format!("{BASE}/player/{username}")) {
        Some(p) => {
            let url = jstr(&p, "country");
            let code = url
                .trim_end_matches('/')
                .rsplit('/')
                .next()
                .unwrap_or("")
                .to_uppercase();
            (username.to_lowercase(), if code.is_empty() { None } else { Some(code) })
        }
        None => (username.to_lowercase(), None),
    }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

## Fetch country codes

For each eligible opponent, `fetch_country_code` makes one profile call; the
results are collected in parallel into `opp_country`.

```rust
let opp_country_pairs = par_map(&top_opponents, MAX_WORKERS, |u| fetch_country_code(u));
let mut opp_country: HashMap<String, String> = HashMap::new();
for (u, code) in opp_country_pairs {
    if let Some(c) = code {
        opp_country.insert(u, c);
    }
}
let mut codes: Vec<String> = opp_country.values().cloned().collect();
codes.sort();
codes.dedup();
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

### `fetch_country_name`

One `GET /country/{code}` call → the country's display name, falling back to the
raw code.

```rust
fn fetch_country_name(code: &str) -> (String, String) {
    match get_json_opt(&format!("{BASE}/country/{code}")) {
        Some(d) => {
            let name = jstr(&d, "name");
            (code.to_string(), if name.is_empty() { code.to_string() } else { name.to_string() })
        }
        None => (code.to_string(), code.to_string()),
    }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

## Aggregate by opponent country

Games are folded into per-country W/D/L buckets (skipping opponents with no
country data), then `country_coverage` records how many games the enrichment
actually represents.

```rust
let country_name_pairs = par_map(&codes, MAX_WORKERS, |c| fetch_country_name(c));
let country_names: HashMap<String, String> = country_name_pairs.into_iter().collect();

#[derive(Default)]
struct CountryAgg {
    country: String,
    code: String,
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
}
let mut by_country_map: HashMap<String, CountryAgg> = HashMap::new();
for g in &games {
    let Some(code) = opp_country.get(&jstr(g, "opponent").to_lowercase()) else {
        continue;
    };
    let e = by_country_map.entry(code.clone()).or_insert_with(|| CountryAgg {
        country: country_names.get(code).cloned().unwrap_or_else(|| code.clone()),
        code: code.clone(),
        ..Default::default()
    });
    e.games += 1;
    match jstr(g, "outcome") {
        "win" => e.wins += 1,
        "draw" => e.draws += 1,
        _ => e.losses += 1,
    }
}
let mut by_country: Vec<serde_json::Value> = by_country_map
    .values()
    .map(|e| {
        json!({
            "country": e.country,
            "code": e.code,
            "games": e.games,
            "wins": e.wins,
            "draws": e.draws,
            "losses": e.losses,
            "score": r4((e.wins as f64 + 0.5 * e.draws as f64) / e.games as f64),
        })
    })
    .collect();
by_country.sort_by(|a, b| {
    jget(b, "games").as_i64().cmp(&jget(a, "games").as_i64())
        .then_with(|| jstr(a, "country").cmp(jstr(b, "country")))
});
let country_coverage = json!({
    "opponents": opp_country.len(),
    "games": by_country.iter().map(|e| jget(e, "games").as_i64().unwrap_or(0)).sum::<i64>(),
});
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
```

## Callouts and profile

Named rows are built for every dimension, then `insights_profile` selects the
single best/worst bucket per dimension for the strengths and weaknesses
callouts, plus the whimsical extras (best/worst/most-active time of day,
wild-vs-solid split, best/worst country, most-played opening, streaks). Both
payloads are updated and rewritten, and the strengths/weaknesses are printed for
a quick look.

```rust
let by_class_v = serde_json::Value::Object(by_class.clone());
let by_color_v = serde_json::Value::Object(by_color.clone());
let by_time_of_day_v = serde_json::Value::Object(by_time_of_day.clone());

let mut class_rows: Vec<serde_json::Value> = Vec::new();
for c in CLASS_ORDER {
    let s = &by_class_v[c];
    if jget(s, "games").as_i64().unwrap_or(0) > 0 {
        class_rows.push(wdl_named(class_label(c), s));
    }
}
let mut color_rows: Vec<serde_json::Value> = Vec::new();
for (c, label) in [("white", "White"), ("black", "Black")] {
    let s = &by_color_v[c];
    if jget(s, "games").as_i64().unwrap_or(0) > 0 {
        color_rows.push(wdl_named(label, s));
    }
}
let mut daypart_rows: Vec<serde_json::Value> = Vec::new();
for p in DAYPARTS {
    let s = &by_time_of_day_v[p];
    if jget(s, "games").as_i64().unwrap_or(0) > 0 {
        let label: String = p.chars().next().unwrap().to_uppercase().collect::<String>()
            + &p[1..];
        daypart_rows.push(wdl_named(&label, s));
    }
}
let mut style_rows: Vec<serde_json::Value> = Vec::new();
for (k, v) in [("wild", "Wild games"), ("solid", "Solid games")] {
    style_rows.push(wdl_named(v, &by_style[k]));
}
let country_rows: Vec<serde_json::Value> = by_country
    .iter()
    .map(|e| {
        json!({
            "name": jget(e, "country"),
            "code": jget(e, "code"),
            "games": jget(e, "games"),
            "wins": jget(e, "wins"),
            "draws": jget(e, "draws"),
            "losses": jget(e, "losses"),
            "score": jget(e, "score"),
        })
    })
    .collect();

let mut most_active: serde_json::Value = serde_json::Value::Null;
for r in &daypart_rows {
    if most_active.is_null()
        || jget(r, "games").as_i64().unwrap_or(0)
            > jget(&most_active, "games").as_i64().unwrap_or(0)
    {
        most_active = r.clone();
    }
}

let insights_profile = json!({
    "strengths": {
        "time_control": best_row(&class_rows, MIN_GROUP_GAMES),
        "colour": best_row(&color_rows, MIN_GROUP_GAMES),
        "opening": best_row(&by_opening, OPENING_MIN_GAMES),
        "time_of_day_utc": best_row(&daypart_rows, MIN_GROUP_GAMES),
        "style": best_row(&style_rows, MIN_GROUP_GAMES),
        "country": best_row(&country_rows, COUNTRY_MIN_SCORE_GAMES),
    },
    "weaknesses": {
        "time_control": worst_row(&class_rows, MIN_GROUP_GAMES),
        "colour": worst_row(&color_rows, MIN_GROUP_GAMES),
        "opening": worst_row(&by_opening, OPENING_MIN_GAMES),
        "time_of_day_utc": worst_row(&daypart_rows, MIN_GROUP_GAMES),
        "style": worst_row(&style_rows, MIN_GROUP_GAMES),
        "country": worst_row(&country_rows, COUNTRY_MIN_SCORE_GAMES),
    },
    "whimsical": {
        "best_time_of_day": best_row(&daypart_rows, MIN_GROUP_GAMES),
        "worst_time_of_day": worst_row(&daypart_rows, MIN_GROUP_GAMES),
        "most_active_time_of_day": most_active,
        "wild_vs_solid": &by_style,
        "wildness_median": wild_median,
        "best_country": best_row(&country_rows, COUNTRY_MIN_SCORE_GAMES),
        "worst_country": worst_row(&country_rows, COUNTRY_MIN_SCORE_GAMES),
        "most_played_opening": by_opening.first().cloned().unwrap_or(serde_json::Value::Null),
        "streaks": &streaks,
    },
});

insights["by_time_of_day"] = serde_json::Value::Object(by_time_of_day);
insights["by_style"] = by_style.clone();
insights["by_country"] = json!(&by_country);
insights["country_coverage"] = country_coverage.clone();
insights["insights_profile"] = insights_profile.clone();
summary["by_time_of_day"] = by_time_of_day_v;
summary["by_style"] = by_style.clone();
summary["by_country"] = json!(by_country.iter().take(20).cloned().collect::<Vec<_>>());
summary["country_coverage"] = country_coverage.clone();
summary["insights_profile"] = insights_profile;
std::fs::write(
    data_dir.join(format!("{slug}_insights.json")),
    serde_json::to_string_pretty(&insights).unwrap() + "\n",
)
.unwrap();
std::fs::write(
    data_dir.join(format!("{slug}_insights_summary.json")),
    serde_json::to_string_pretty(&summary).unwrap() + "\n",
)
.unwrap();

println!(
    "Strengths: {}",
    serde_json::to_string_pretty(&insights["insights_profile"]["strengths"]).unwrap()
);
println!(
    "Weaknesses: {}",
    serde_json::to_string_pretty(&insights["insights_profile"]["weaknesses"]).unwrap()
);
println!("{}", country_coverage);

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

println!("\n### {canonical} — Insights\n");
let t = &totals;
let headline = md_table(
    &["Metric", "Value"],
    &[
        vec!["Games".into(), md_num(jget(t, "games").as_i64().unwrap_or(0))],
        vec!["W / D / L".into(), format!("{} / {} / {}", md_num(jget(t, "wins").as_i64().unwrap_or(0)), md_num(jget(t, "draws").as_i64().unwrap_or(0)), md_num(jget(t, "losses").as_i64().unwrap_or(0)))],
        vec!["Score".into(), format!("{:.1}%", jget(t, "score").as_f64().unwrap_or(0.0) * 100.0)],
        vec!["Accuracy mean".into(), jget(&accuracy, "mean").as_f64().map(|v| format!("{v:.1}")).unwrap_or_else(|| "-".into())],
        vec!["Accuracy games".into(), md_num(jget(&accuracy, "games").as_i64().unwrap_or(0))],
    ],
);
println!("{headline}");

let class_label = |c: &str| -> String {
    c.chars().next().map(|f| f.to_uppercase().collect::<String>() + &c[1..]).unwrap_or_default()
};
let null_v = serde_json::Value::Null;
let mut split_rows: Vec<Vec<String>> = Vec::new();
for c in CLASS_ORDER {
    let s = by_class.get(c).unwrap_or(&null_v);
    if jget(s, "games").as_i64().unwrap_or(0) > 0 {
        split_rows.push(vec![
            class_label(c),
            md_num(jget(s, "games").as_i64().unwrap_or(0)),
            md_num(jget(s, "wins").as_i64().unwrap_or(0)),
            md_num(jget(s, "draws").as_i64().unwrap_or(0)),
            md_num(jget(s, "losses").as_i64().unwrap_or(0)),
            format!("{:.1}%", jget(s, "score").as_f64().unwrap_or(0.0) * 100.0),
        ]);
    }
}
for (c, label) in [("white", "White"), ("black", "Black")] {
    let s = by_color.get(c).unwrap_or(&null_v);
    if jget(s, "games").as_i64().unwrap_or(0) > 0 {
        split_rows.push(vec![
            label.to_string(),
            md_num(jget(s, "games").as_i64().unwrap_or(0)),
            md_num(jget(s, "wins").as_i64().unwrap_or(0)),
            md_num(jget(s, "draws").as_i64().unwrap_or(0)),
            md_num(jget(s, "losses").as_i64().unwrap_or(0)),
            format!("{:.1}%", jget(s, "score").as_f64().unwrap_or(0.0) * 100.0),
        ]);
    }
}
for p in DAYPARTS {
    let s = jget(&insights, "by_time_of_day").get(p).unwrap_or(&null_v);
    if jget(s, "games").as_i64().unwrap_or(0) > 0 {
        split_rows.push(vec![
            class_label(p),
            md_num(jget(s, "games").as_i64().unwrap_or(0)),
            md_num(jget(s, "wins").as_i64().unwrap_or(0)),
            md_num(jget(s, "draws").as_i64().unwrap_or(0)),
            md_num(jget(s, "losses").as_i64().unwrap_or(0)),
            format!("{:.1}%", jget(s, "score").as_f64().unwrap_or(0.0) * 100.0),
        ]);
    }
}
if !split_rows.is_empty() {
    println!("\n### Record by split\n");
    println!("{}", md_table(&["Split", "Games", "W", "D", "L", "Score"], &split_rows));
}

let prof = &summary["insights_profile"];
let fmt_call = |r: &serde_json::Value| -> String {
    if r.is_null() {
        return "-".into();
    }
    let nm = jstr(r, "name");
    let nm = if nm.is_empty() { jstr(r, "country") } else { nm };
    let g = jget(r, "games").as_i64().unwrap_or(0);
    let sc = jget(r, "score").as_f64().unwrap_or(0.0) * 100.0;
    if nm.is_empty() {
        "-".into()
    } else {
        format!("{} ({}g, {:.1}%)", nm, g, sc)
    }
};
let aspects = ["time_control", "colour", "opening", "time_of_day_utc", "style", "country"];
let asp_rows: Vec<Vec<String>> = aspects
    .iter()
    .map(|a| {
        vec![
            a.replace('_', " "),
            fmt_call(&prof["strengths"][*a]),
            fmt_call(&prof["weaknesses"][*a]),
        ]
    })
    .collect();
println!("\n### Strengths vs weaknesses\n");
println!("{}", md_table(&["Aspect", "Strength", "Weakness"], &asp_rows));

let cr_rows: Vec<Vec<String>> = country_rows
    .iter()
    .take(15)
    .map(|r| {
        vec![
            jstr(r, "name").to_string(),
            jstr(r, "code").to_string(),
            md_num(jget(r, "games").as_i64().unwrap_or(0)),
            md_num(jget(r, "wins").as_i64().unwrap_or(0)),
            md_num(jget(r, "draws").as_i64().unwrap_or(0)),
            md_num(jget(r, "losses").as_i64().unwrap_or(0)),
            format!("{:.1}%", jget(r, "score").as_f64().unwrap_or(0.0) * 100.0),
        ]
    })
    .collect();
if !cr_rows.is_empty() {
    println!("\n### Opponent countries\n");
    println!("{}", md_table(&["Country", "Code", "Games", "W", "D", "L", "Score"], &cr_rows));
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
Games analysed: 40974
(40974, {"games":40974,"wins":19952,"draws":3125,"losses":17897,"score":0.5251})
Strengths: {
  "time_control": {
    "name": "Daily",
    "games": 70,
    "wins": 43,
    "draws": 8,
    "losses": 19,
    "score": 0.6714
  },
  "colour": {
    "name": "White",
    "games": 20484,
    "wins": 10385,
    "draws": 1656,
    "losses": 8443,
    "score": 0.5474
  },
  "opening": {
    "name": "Giuoco Piano Game Giuoco Pianissimo Italian Four Knights Variation 5...o O",
    "games": 23,
    "wins": 19,
    "draws": 1,
    "losses": 3,
    "score": 0.8478
  },
  "time_of_day_utc": {
    "name": "Morning",
    "games": 18327,
    "wins": 9067,
    "draws": 1355,
    "losses": 7905,
    "score": 0.5317
  },
  "style": {
    "name": "Wild games",
    "games": 20479,
    "wins": 10163,
    "draws": 1584,
    "losses": 8732,
    "score": 0.5349
  },
  "country": {
    "name": "Seychelles",
    "code": "SC",
    "games": 12,
    "wins": 11,
    "draws": 0,
    "losses": 1,
    "score": 0.9167
  }
}
Weaknesses: {
  "time_control": {
    "name": "Bullet",
    "games": 33427,
    "wins": 16284,
    "draws": 2362,
    "losses": 14781,
    "score": 0.5225
  },
  "colour": {
    "name": "Black",
    "games": 20490,
    "wins": 9567,
    "draws": 1469,
    "losses": 9454,
    "score": 0.5028
  },
  "opening": {
    "name": "Modern Defense With 1 D4 2.bf4 Bg7 3.e3",
    "games": 154,
    "wins": 53,
    "draws": 9,
    "losses": 92,
    "score": 0.3734
  },
  "time_of_day_utc": {
    "name": "Night",
    "games": 10664,
    "wins": 5120,
    "draws": 785,
    "losses": 4759,
    "score": 0.5169
  },
  "style": {
    "name": "Solid games",
    "games": 20495,
    "wins": 9789,
    "draws": 1541,
    "losses": 9165,
    "score": 0.5152
  },
  "country": {
    "name": "Uzbekistan",
    "code": "UZ",
    "games": 10,
    "wins": 2,
    "draws": 0,
    "losses": 8,
    "score": 0.2
  }
}
{"opponents":200,"games":3009}

### redeyesdarknessmetaldrago — Insights

| Metric | Value |
| --- | --- |
| Games | 40,974 |
| W / D / L | 19,952 / 3,125 / 17,897 |
| Score | 52.5% |
| Accuracy mean | 74.2 |
| Accuracy games | 938 |


### Record by split

| Split | Games | W | D | L | Score |
| --- | --- | --- | --- | --- | --- |
| Bullet | 33,427 | 16,284 | 2,362 | 14,781 | 52.2% |
| Blitz | 6,652 | 3,202 | 660 | 2,790 | 53.1% |
| Rapid | 825 | 423 | 95 | 307 | 57.0% |
| Daily | 70 | 43 | 8 | 19 | 67.1% |
| White | 20,484 | 10,385 | 1,656 | 8,443 | 54.7% |
| Black | 20,490 | 9,567 | 1,469 | 9,454 | 50.3% |
| Night | 10,664 | 5,120 | 785 | 4,759 | 51.7% |
| Morning | 18,327 | 9,067 | 1,355 | 7,905 | 53.2% |
| Afternoon | 10,371 | 4,991 | 821 | 4,559 | 52.1% |
| Evening | 1,612 | 774 | 164 | 674 | 53.1% |


### Strengths vs weaknesses

| Aspect | Strength | Weakness |
| --- | --- | --- |
| time control | Daily (70g, 67.1%) | Bullet (33427g, 52.2%) |
| colour | White (20484g, 54.7%) | Black (20490g, 50.3%) |
| opening | Giuoco Piano Game Giuoco Pianissimo Italian Four Knights Variation 5...o O (23g, 84.8%) | Modern Defense With 1 D4 2.bf4 Bg7 3.e3 (154g, 37.3%) |
| time of day utc | Morning (18327g, 53.2%) | Night (10664g, 51.7%) |
| style | Wild games (20479g, 53.5%) | Solid games (20495g, 51.5%) |
| country | Seychelles (12g, 91.7%) | Uzbekistan (10g, 20.0%) |


### Opponent countries

| Country | Code | Games | W | D | L | Score |
| --- | --- | --- | --- | --- | --- | --- |
| United States | US | 413 | 211 | 22 | 180 | 53.8% |
| India | IN | 201 | 94 | 16 | 91 | 50.7% |
| Vietnam | VN | 176 | 93 | 9 | 74 | 55.4% |
| Australia | AU | 171 | 84 | 14 | 73 | 53.2% |
| Brazil | BR | 126 | 59 | 16 | 51 | 53.2% |
| Greece | GR | 119 | 61 | 10 | 48 | 55.5% |
| Italy | IT | 119 | 64 | 2 | 53 | 54.6% |
| Philippines | PH | 118 | 62 | 8 | 48 | 55.9% |
| Finland | FI | 82 | 55 | 15 | 12 | 76.2% |
| Indonesia | ID | 77 | 46 | 3 | 28 | 61.7% |
| Ukraine | UA | 77 | 41 | 2 | 34 | 54.5% |
| Romania | RO | 74 | 31 | 6 | 37 | 46.0% |
| France | FR | 71 | 40 | 5 | 26 | 59.9% |
| Germany | DE | 70 | 32 | 3 | 35 | 47.9% |
| Russia | RU | 62 | 38 | 3 | 21 | 63.7% |

()
```

## How it works

- `GET /player/{user}` supplies the profile; `GET /player/{user}/stats` supplies
  the current rating per time control.
- `GET /player/{user}/games/archives` lists monthly archives; fetching an
  archive URL directly returns every game as JSON with per-side `result`,
  `rating` snapshots, `time_class`, `time_control`, an `eco` openings URL, an
  `end_time` epoch, a `pgn` movetext, and — for a minority of games — an
  `accuracies` object.
- W/D/L comes from the player's `result` field on their side of the game;
  opening names are recovered from the ECO URL slug.
- Time-of-day buckets use the game's UTC `end_time`. `wildness` is a
  capture/check density proxy parsed from the PGN movetext — not Chess.com's
  official sharp-vs-solid classification.
- Opponent country is enriched only for the `COUNTRY_TOP_OPPONENTS` most
  frequent opponents via `GET /player/{opponent}` + `GET /country/{code}`;
  `country_coverage` records how many games that represents.
- Two payloads are written: the full `*_insights.json` and a slim
  `*_insights_summary.json` (aggregates + monthly rating history + the insights
  profile) that feeds the interactive `/apps/insights/` page.

The same insights power the static pages on this site where they overlap — see
[/versus-masters/](/apps/versus-masters/) for the titled-opponent breakdown and
[/rivalries/](/apps/rivalries/) for the opponent-frequency view.
