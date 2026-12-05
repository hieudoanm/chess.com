---
title: 'chess.com Wrapped 2021 (Rust Version)'
description:
  'Spotify-Wrapped-style recap of 2021: 1,888 games, 56.8% score, rating
  524→1541, streaks, nemesis/rival cards and favourite openings — rebuilt from
  the public chess.com archives by Rust Mars notebook `wrapped-2021`.'
author: 'hieudoan'
date: '2026-12-02'
order: 12
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'wrapped']
---

# chess.com Wrapped 2021

Spotify Wrapped, but for chess.com: one notebook per year that rebuilds a
player's whole 2021 from the public game archives and packages it as a recap
payload — the same stats a "Wrapped" story would show:

- **Totals** — games, wins/draws/losses, score %, rated games, unique opponents,
  games as White.
- **Rating journey** — min, max, and start→end rating across the year.
- **Streaks** — longest consecutive win and loss runs.
- **Opponents** — most-played opponent, nemesis (most losses), rival (losing
  record, 5+ games), best record (10+ games), top-10 list.
- **Openings & speeds** — favourite ECO opening and time control, plus the full
  speed mix.
- **Calendar** — busiest day, top weekday, top month, and a per-month W/D/L
  timeline.

Set `USER` and `YEAR` in the setup cell, then run top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: archives only contain rated and casual games played on chess.com —
puzzles, lessons and games elsewhere do not appear. Draws are counted from the
player's own result string (`draw`, `agreed`, `repetition`, `insufficient`,
`stalemate`, `timevsinsufficient`, `50move`); everything else non-`win` is a
loss.

## Setup

Imports and shared configuration. `USER` is the Chess.com username, `YEAR`
selects the archive year, `BASE` is the public API root, `MAX_WORKERS` bounds
parallel archive fetches, `DATA_DIR` is where payloads land.

Helpers: `get_json_opt`/`get_json` wrap ureq GETs (chess.com requires a
User-Agent header); `speed_of` buckets a time control; `outcome_for` maps the
player's own result string; `opening_name` decodes ECO URL slugs;
`ymd_hms`/`civil_from_days`/`weekday` do date math without chrono.

```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const YEAR: i64 = 2021;
const MAX_WORKERS: usize = 8;
let data_dir = std::env::current_dir().unwrap().join("data");
std::fs::create_dir_all(&data_dir).unwrap();

const SPEEDS: [&str; 5] = ["bullet", "blitz", "rapid", "daily", "-"];
const WEEKDAYS: [&str; 7] = [
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
];
const DRAW_RESULTS: [&str; 7] = [
    "draw", "agreed", "repetition", "insufficient", "stalemate",
    "timevsinsufficient", "50move",
];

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
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

fn ymd_hms(ts: i64) -> (i64, u32, u32, u32, u32, u32) {
    let days = ts.div_euclid(86400);
    let secs = ts.rem_euclid(86400);
    let (y, m, d) = civil_from_days(days);
    (y, m, d, (secs / 3600) as u32, ((secs % 3600) / 60) as u32, (secs % 60) as u32)
}

// 1970-01-01 was a Thursday (index 3 in WEEKDAYS).
fn weekday(ts: i64) -> usize {
    ((ts.div_euclid(86400) + 3).rem_euclid(7)) as usize
}
```

### `outcome_for` semantics

Chess.com stores the _method_ in each side's `result` field: the winner's is
literally `"win"`, the loser's names how the game ended (`"checkmated"`,
`"resigned"`, `"timeout"`, `"abandoned"`, ...), and draws use `"draw"`,
`"agreed"`, `"repetition"`, `"insufficient"`, `"stalemate"`,
`"timevsinsufficient"` or `"50move"`. `DRAW_RESULTS` holds that draw set —
everything else that isn't `"win"` counts as a loss.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-wrapped-notebook/0.1")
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

fn month_key(seconds: i64) -> String {
    let (y, m, ..) = ymd_hms(seconds);
    format!("{y:04}-{m:02}")
}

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

fn outcome_for(player_result: &str) -> &'static str {
    // The winner's result is "win"; the loser's names the method
    // ("checkmated", "resigned", "timeout", ...); draws use DRAW_RESULTS.
    if player_result == "win" {
        "win"
    } else if DRAW_RESULTS.contains(&player_result) {
        "draw"
    } else {
        "loss"
    }
}

fn opening_name(eco_url: &str) -> Option<String> {
    // Decode an ECO URL slug (e.g. /opening/modern-defense-...) to a name.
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

fn iso_now() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let (y, mo, d, h, mi, s) = ymd_hms(secs);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}+00:00")
}

fn slugify(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}
```

## Fetch the profile and the year's archives

`GET /player/{user}` resolves the canonical username;
`GET /player/{user}/games/archives` lists monthly archive URLs. Only archives
whose URL contains `/2021/` are kept — one notebook per year.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = jstr(&profile, "username").to_string();
let canonical = if canonical.is_empty() { USER.to_string() } else { canonical };
println!("Player: {} ({})", canonical, jstr(&profile, "name"));

let arch_resp = get_json(&format!("{BASE}/player/{canonical}/games/archives"));
let mut all_archives: Vec<String> = jget(&arch_resp, "archives")
    .as_array()
    .map(|a| a.iter().filter_map(|u| u.as_str().map(String::from)).collect())
    .unwrap_or_default();
all_archives.sort();
let archives: Vec<String> = all_archives
    .iter()
    .filter(|u| u.contains(&format!("/{YEAR}/")))
    .cloned()
    .collect();
println!("Archives in {YEAR}: {} of {}", archives.len(), all_archives.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2021: 3 of 55
```

## Scan archives into play records

`scan_archive` flattens each monthly archive into wrapped records: timestamp,
rated flag, speed bucket, outcome (from the user's own result), opponent
username/title/ratings, colour, and decoded opening name. Archives are fetched
in parallel with `par_map` over scoped threads.

```rust
#[derive(Clone)]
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

fn scan_archive(url: &str, user_lower: &str) -> Vec<Play> {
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
        let rated = match g.get("rated") {
            None => true,
            Some(v) => v.as_bool().unwrap_or(false),
        };
        found.push(Play {
            ts: ji64(g, "end_time").unwrap_or(0),
            rated,
            speed: speed_of(jstr(g, "time_control")),
            outcome: outcome_for(jstr(me, "result")),
            opponent: jstr(opp, "username").to_string(),
            opponent_title: jstr(opp, "title").to_string(),
            my_rating: ji64(me, "rating"),
            opp_rating: ji64(opp, "rating"),
            color: if wuser { "white" } else { "black" },
            opening: opening_name(jstr(g, "eco")),
        });
    }
    found
}

fn par_map<T, R, F>(items: &[T], workers: usize, f: F) -> Vec<R>
where
    T: Sync,
    R: Send,
    F: Fn(&T) -> R + Sync,
{
    let n = items.len();
    let counter = AtomicUsize::new(0);
    let results: Vec<std::sync::Mutex<Option<R>>> = (0..n)
        .map(|_| std::sync::Mutex::new(None))
        .collect();
    std::thread::scope(|s| {
        for _ in 0..workers.min(n.max(1)) {
            s.spawn(|| loop {
                let i = counter.fetch_add(1, Ordering::Relaxed);
                if i >= n {
                    break;
                }
                let r = f(&items[i]);
                *results[i].lock().unwrap() = Some(r);
            });
        }
    });
    results
        .into_iter()
        .map(|m| m.into_inner().unwrap().unwrap())
        .collect()
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2021: 3 of 55
```

## Keep only this year's games

Monthly archives line up with calendar months, but `end_time` can spill a few
hours across a boundary, so plays are filtered again on the UTC year of `ts` and
sorted chronologically — streaks and rating deltas depend on order.

```rust
let user_lower = canonical.to_lowercase();
let chunks = par_map(&archives, MAX_WORKERS, |url| scan_archive(url, &user_lower));
let mut plays: Vec<Play> = Vec::new();
for c in chunks {
    plays.extend(c);
}
// Archives are monthly, but guard the year boundary anyway.
plays.retain(|p| ymd_hms(p.ts).0 == YEAR);
plays.sort_by_key(|p| p.ts);
println!("Games in {YEAR}: {}", plays.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2021: 3 of 55
Games in 2021: 1888
```

## Headline totals and rating journey

`Wdl` counts wins/draws/losses and the score (`(W + ½D) / N`). `totals` adds
rated-game count, unique opponents, White-game count, and the first/ last game
dates. `rating` tracks min/max plus the start→end delta — the player's rating
_after_ each of their games, in chronological order.

```rust
#[derive(Default)]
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
    fn score(&self) -> f64 {
        if self.games == 0 {
            0.0
        } else {
            (self.wins as f64 + 0.5 * self.draws as f64) / self.games as f64
        }
    }
    fn json(&self) -> serde_json::Value {
        json!({
            "games": self.games, "wins": self.wins, "draws": self.draws,
            "losses": self.losses,
            "score": (self.score() * 10000.0).round() / 10000.0,
        })
    }
}

let mut totals = Wdl::default();
let mut rated_games = 0i64;
let mut white_games = 0i64;
let mut opponents_seen = std::collections::HashSet::new();
let mut ratings: Vec<i64> = Vec::new();
for p in &plays {
    totals.add(p.outcome);
    if p.rated {
        rated_games += 1;
    }
    if p.color == "white" {
        white_games += 1;
    }
    opponents_seen.insert(p.opponent.clone());
    if let Some(r) = p.my_rating {
        ratings.push(r);
    }
}
let rating = json!({
    "min": ratings.iter().min(),
    "max": ratings.iter().max(),
    "start": ratings.first(),
    "end": ratings.last(),
});
let mut totals_json = totals.json();
totals_json["rated_games"] = json!(rated_games);
totals_json["unique_opponents"] = json!(opponents_seen.len());
totals_json["white_games"] = json!(white_games);
totals_json["first_game"] = json!(plays.first().map(|p| fmt_date(p.ts)));
totals_json["last_game"] = json!(plays.last().map(|p| fmt_date(p.ts)));
println!("{}", serde_json::to_string_pretty(&json!({
    "totals": totals_json, "rating": rating,
})).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2021: 3 of 55
Games in 2021: 1888
{
  "totals": {
    "games": 1888,
    "wins": 1012,
    "draws": 122,
    "losses": 754,
    "score": 0.5683,
    "rated_games": 1888,
    "unique_opponents": 1523,
    "white_games": 941,
    "first_game": "2021-10-13",
    "last_game": "2021-12-30"
  },
  "rating": {
    "min": 524,
    "max": 1791,
    "start": 524,
    "end": 1541
  }
}
```

## Longest streaks

One pass over the sorted plays builds consecutive win/loss runs; draws break
both. `streaks` keeps the two maxima — the Wrapped "hot streak" and "cold
streak" numbers.

```rust
// Consecutive-game win/loss runs across the whole year.
let (mut longest_win, mut cur_win) = (0i64, 0i64);
let (mut longest_loss, mut cur_loss) = (0i64, 0i64);
for p in &plays {
    match p.outcome {
        "win" => {
            cur_win += 1;
            cur_loss = 0;
        }
        "loss" => {
            cur_loss += 1;
            cur_win = 0;
        }
        _ => {
            cur_win = 0;
            cur_loss = 0;
        }
    }
    longest_win = longest_win.max(cur_win);
    longest_loss = longest_loss.max(cur_loss);
}
let streaks = json!({"longest_win": longest_win, "longest_loss": longest_loss});
println!("{}", streaks);
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2021: 3 of 55
Games in 2021: 1888
{
  "totals": {
    "games": 1888,
    "wins": 1012,
    "draws": 122,
    "losses": 754,
    "score": 0.5683,
    "rated_games": 1888,
    "unique_opponents": 1523,
    "white_games": 941,
    "first_game": "2021-10-13",
    "last_game": "2021-12-30"
  },
  "rating": {
    "min": 524,
    "max": 1791,
    "start": 524,
    "end": 1541
  }
}
{"longest_win":14,"longest_loss":7}
```

## Opponent cards

A `HashMap` aggregates a W/D/L record per opponent. Four headline cards are
derived:

- **top_opponent** — most games played against.
- **nemesis** — opponent with the most wins _against_ you.
- **rival** — losing record (score < 50%) over 5+ games.
- **best_opponent** — highest score over 10+ games.

`top_opponents` ships the ten most-played opponents for tables/charts.

```rust
// Head-to-head records against every opponent.
#[derive(Default)]
struct Opp {
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
}

fn opp_score(e: &Opp) -> f64 {
    if e.games == 0 {
        0.0
    } else {
        (e.wins as f64 + 0.5 * e.draws as f64) / e.games as f64
    }
}

fn opp_json(name: &str, e: &Opp) -> serde_json::Value {
    json!({
        "username": name, "games": e.games, "wins": e.wins,
        "draws": e.draws, "losses": e.losses,
        "score": (opp_score(e) * 10000.0).round() / 10000.0,
    })
}

let mut opp_map: HashMap<String, Opp> = HashMap::new();
for p in &plays {
    let e = opp_map.entry(p.opponent.clone()).or_default();
    e.games += 1;
    match p.outcome {
        "win" => e.wins += 1,
        "draw" => e.draws += 1,
        _ => e.losses += 1,
    }
}

let mut by_games: Vec<(&String, &Opp)> = opp_map.iter().collect();
by_games.sort_by(|a, b| b.1.games.cmp(&a.1.games).then(a.0.cmp(b.0)));

let top_opponent = by_games
    .first()
    .map(|(n, e)| opp_json(n, e))
    .unwrap_or(serde_json::Value::Null);
// nemesis: most losses (tie-break: more games)
let nemesis = by_games
    .iter()
    .max_by(|a, b| (a.1.losses, a.1.games).cmp(&(b.1.losses, b.1.games)))
    .map(|(n, e)| opp_json(n, e))
    .unwrap_or(serde_json::Value::Null);
// rival: losing record over 5+ games, most losses
let rival = by_games
    .iter()
    .filter(|(_, e)| e.games >= 5 && opp_score(e) < 0.5)
    .max_by_key(|(_, e)| e.losses)
    .map(|(n, e)| opp_json(n, e))
    .unwrap_or(serde_json::Value::Null);
// best: highest score over 10+ games
let best_opponent = by_games
    .iter()
    .filter(|(_, e)| e.games >= 10)
    .max_by(|a, b| {
        opp_score(a.1)
            .partial_cmp(&opp_score(b.1))
            .unwrap_or(std::cmp::Ordering::Equal)
    })
    .map(|(n, e)| opp_json(n, e))
    .unwrap_or(serde_json::Value::Null);

let top_opponents: Vec<serde_json::Value> = by_games
    .iter()
    .take(10)
    .map(|(n, e)| opp_json(n, e))
    .collect();

let opponents = json!({
    "top_opponent": top_opponent,
    "nemesis": nemesis,
    "rival": rival,
    "best_opponent": best_opponent,
    "top_opponents": top_opponents,
});
println!("{}", serde_json::to_string_pretty(&opponents["top_opponent"]).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2021: 3 of 55
Games in 2021: 1888
{
  "totals": {
    "games": 1888,
    "wins": 1012,
    "draws": 122,
    "losses": 754,
    "score": 0.5683,
    "rated_games": 1888,
    "unique_opponents": 1523,
    "white_games": 941,
    "first_game": "2021-10-13",
    "last_game": "2021-12-30"
  },
  "rating": {
    "min": 524,
    "max": 1791,
    "start": 524,
    "end": 1541
  }
}
{"longest_win":14,"longest_loss":7}
{
  "username": "Aladine2020",
  "games": 9,
  "wins": 6,
  "draws": 1,
  "losses": 2,
  "score": 0.7222
}
```

## Openings, speeds and calendar

`HashMap` counters produce the remaining Wrapped panels: favourite opening (by
ECO slug frequency), speed mix, busiest day, top weekday, top month, and a
per-month W/D/L timeline for the activity chart.

```rust
// Openings, time controls and the calendar.
fn top_keyed(mut pairs: Vec<(String, i64)>, n: usize) -> Vec<serde_json::Value> {
    pairs.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    pairs
        .into_iter()
        .take(n)
        .map(|(k, v)| json!({"name": k, "games": v}))
        .collect()
}

let mut opening_counts: HashMap<String, i64> = HashMap::new();
let mut speed_counts: HashMap<&str, i64> = HashMap::new();
let mut day_counts: HashMap<i64, i64> = HashMap::new();
let mut weekday_counts: HashMap<usize, i64> = HashMap::new();
let mut month_counts: HashMap<String, i64> = HashMap::new();
for p in &plays {
    if let Some(o) = &p.opening {
        *opening_counts.entry(o.clone()).or_insert(0) += 1;
    }
    *speed_counts.entry(p.speed).or_insert(0) += 1;
    *day_counts.entry(p.ts.div_euclid(86400)).or_insert(0) += 1;
    *weekday_counts.entry(weekday(p.ts)).or_insert(0) += 1;
    *month_counts.entry(month_key(p.ts)).or_insert(0) += 1;
}

let openings_top = top_keyed(opening_counts.into_iter().collect(), 5);
let favorite_opening = openings_top.first().cloned().unwrap_or(serde_json::Value::Null);

let mut speed_pairs: Vec<(String, i64)> = SPEEDS
    .iter()
    .map(|s| (s.to_string(), *speed_counts.get(s).unwrap_or(&0)))
    .collect();
speed_pairs.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
let favorite_speed = speed_pairs
    .first()
    .filter(|(_, n)| *n > 0)
    .map(|(k, v)| json!({"name": k, "games": v}))
    .unwrap_or(serde_json::Value::Null);
let speed_mix: serde_json::Map<String, serde_json::Value> = SPEEDS
    .iter()
    .map(|s| (s.to_string(), json!(speed_counts.get(s).copied().unwrap_or(0))))
    .collect();

let (busiest_day, busiest_n) = day_counts
    .iter()
    .max_by_key(|(_, n)| **n)
    .map(|(d, n)| (*d, *n))
    .unwrap_or((0, 0));
let top_wd = weekday_counts
    .iter()
    .max_by_key(|(_, n)| **n)
    .map(|(d, _)| *d)
    .unwrap_or(0);
let top_month = month_counts
    .iter()
    .max_by_key(|(_, n)| **n)
    .map(|(m, _)| m.clone())
    .unwrap_or_default();

let calendar = json!({
    "busiest_day": if busiest_day > 0 {
        json!(fmt_date(busiest_day * 86400))
    } else {
        serde_json::Value::Null
    },
    "busiest_day_games": busiest_n,
    "top_weekday": WEEKDAYS[top_wd],
    "top_month": top_month,
});

// Per-month W/D/L timeline.
let mut month_names: Vec<String> = month_counts.keys().cloned().collect();
month_names.sort();
let months: Vec<serde_json::Value> = month_names
    .iter()
    .map(|m| {
        let mut w = Wdl::default();
        for p in plays.iter().filter(|p| month_key(p.ts) == *m) {
            w.add(p.outcome);
        }
        let mut row = w.json();
        row["month"] = json!(m);
        row
    })
    .collect();

let openings = json!({
    "favorite": favorite_opening,
    "top": openings_top,
});
let speeds = json!({
    "favorite": favorite_speed,
    "mix": speed_mix,
});
println!("{}", serde_json::to_string_pretty(&json!({
    "openings": openings, "speeds": speeds, "calendar": calendar,
})).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2021: 3 of 55
Games in 2021: 1888
{
  "totals": {
    "games": 1888,
    "wins": 1012,
    "draws": 122,
    "losses": 754,
    "score": 0.5683,
    "rated_games": 1888,
    "unique_opponents": 1523,
    "white_games": 941,
    "first_game": "2021-10-13",
    "last_game": "2021-12-30"
  },
  "rating": {
    "min": 524,
    "max": 1791,
    "start": 524,
    "end": 1541
  }
}
{"longest_win":14,"longest_loss":7}
{
  "username": "Aladine2020",
  "games": 9,
  "wins": 6,
  "draws": 1,
  "losses": 2,
  "score": 0.7222
}
{
  "openings": {
    "favorite": {
      "name": "Philidor Defense 3.Bc4",
      "games": 42
    },
    "top": [
      {
        "name": "Philidor Defense 3.Bc4",
        "games": 42
      },
      {
        "name": "Giuoco Piano Game Giuoco Pianissimo Variation 4...d6",
        "games": 40
      },
      {
        "name": "Scotch Game 3...exd4 4.Nxd4 Nxd4 5.Qxd4",
        "games": 36
      },
      {
        "name": "French Defense Exchange Variation 3...exd5",
        "games": 31
      },
      {
        "name": "Kings Pawn Opening Kings Knight Variation",
        "games": 25
      }
    ]
  },
  "speeds": {
    "favorite": {
      "name": "bullet",
      "games": 1372
    },
    "mix": {
      "bullet": 1372,
      "blitz": 503,
      "rapid": 13,
      "daily": 0,
      "-": 0
    }
  },
  "calendar": {
    "busiest_day": "2021-12-23",
    "busiest_day_games": 130,
    "top_weekday": "Thursday",
    "top_month": "2021-12"
  }
}
```

## Write the payloads

Two JSON files under `data/`:

- `{user}_wrapped_{year}.json` — the full recap (totals, rating, streaks,
  opponent cards + top-10, openings, speeds, calendar, monthly timeline).
- `{user}_wrapped_{year}_summary.json` — the compact card stats the static site
  embeds.

```rust
let slug = slugify(&canonical);
let player_json = json!({
    "format_version": 1,
    "player": canonical,
    "user": USER,
    "year": YEAR,
    "generated_at": iso_now(),
    "totals": totals_json,
    "rating": rating,
    "streaks": streaks,
    "opponents": opponents,
    "openings": openings,
    "speeds": speeds,
    "calendar": calendar,
    "months": months,
});
let full_path = data_dir.join(format!("{slug}_wrapped_{YEAR}.json"));
std::fs::write(
    &full_path,
    serde_json::to_string_pretty(&player_json).unwrap() + "\n",
)
.unwrap();

let summary_json = json!({
    "format_version": 1,
    "player": canonical,
    "year": YEAR,
    "generated_at": iso_now(),
    "totals": totals_json,
    "rating": rating,
    "streaks": streaks,
    "favorite_opening": openings["favorite"],
    "favorite_speed": speeds["favorite"],
    "top_opponent": opponents["top_opponent"],
    "nemesis": opponents["nemesis"],
    "best_opponent": opponents["best_opponent"],
    "calendar": calendar,
});
let summary_path = data_dir.join(format!("{slug}_wrapped_{YEAR}_summary.json"));
std::fs::write(
    &summary_path,
    serde_json::to_string_pretty(&summary_json).unwrap() + "\n",
)
.unwrap();
println!("Wrote {} and {}", full_path.display(), summary_path.display());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2021: 3 of 55
Games in 2021: 1888
{
  "totals": {
    "games": 1888,
    "wins": 1012,
    "draws": 122,
    "losses": 754,
    "score": 0.5683,
    "rated_games": 1888,
    "unique_opponents": 1523,
    "white_games": 941,
    "first_game": "2021-10-13",
    "last_game": "2021-12-30"
  },
  "rating": {
    "min": 524,
    "max": 1791,
    "start": 524,
    "end": 1541
  }
}
{"longest_win":14,"longest_loss":7}
{
  "username": "Aladine2020",
  "games": 9,
  "wins": 6,
  "draws": 1,
  "losses": 2,
  "score": 0.7222
}
{
  "openings": {
    "favorite": {
      "name": "Philidor Defense 3.Bc4",
      "games": 42
    },
    "top": [
      {
        "name": "Philidor Defense 3.Bc4",
        "games": 42
      },
      {
        "name": "Giuoco Piano Game Giuoco Pianissimo Variation 4...d6",
        "games": 40
      },
      {
        "name": "Scotch Game 3...exd4 4.Nxd4 Nxd4 5.Qxd4",
        "games": 36
      },
      {
        "name": "French Defense Exchange Variation 3...exd5",
        "games": 31
      },
      {
        "name": "Kings Pawn Opening Kings Knight Variation",
        "games": 25
      }
    ]
  },
  "speeds": {
    "favorite": {
      "name": "bullet",
      "games": 1372
    },
    "mix": {
      "bullet": 1372,
      "blitz": 503,
      "rapid": 13,
      "daily": 0,
      "-": 0
    }
  },
  "calendar": {
    "busiest_day": "2021-12-23",
    "busiest_day_games": 130,
    "top_weekday": "Thursday",
    "top_month": "2021-12"
  }
}
Wrote /Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_wrapped_2021.json and /Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_wrapped_2021_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
let score_pct = totals.score() * 100.0;
let fav_opening = openings["favorite"]["name"].as_str().unwrap_or("-");
let fav_speed = speeds["favorite"]["name"].as_str().unwrap_or("-");
let busiest = calendar["busiest_day"].as_str().unwrap_or("-");
println!(
    "================ chess.com Wrapped {YEAR} ================\n\
     {} played {} games\n  {} wins / {} draws / {} losses\n  \
     score {score_pct:.1}%  |  rating {} -> {}\n  \
     longest win streak {}, longest loss streak {}\n  \
     favorite opening: {}\n  favorite speed:   {}\n  busiest day:      {}\n\
     ============================================================",
    canonical,
    totals.games,
    totals.wins,
    totals.draws,
    totals.losses,
    rating["start"],
    rating["end"],
    streaks["longest_win"],
    streaks["longest_loss"],
    fav_opening,
    fav_speed,
    busiest,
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

println!("\n### chess.com Wrapped {YEAR} — {canonical}\n");
let t = &totals_json;
let fav_opening = openings["favorite"]["name"].as_str().unwrap_or("-");
let fav_speed = speeds["favorite"]["name"].as_str().unwrap_or("-");
let headline = md_table(
    &["Metric", "Value"],
    &[
        vec!["Games".into(), md_num(totals.games)],
        vec!["W / D / L".into(), format!("{} / {} / {}", md_num(totals.wins), md_num(totals.draws), md_num(totals.losses))],
        vec!["Score".into(), format!("{:.1}%", totals.score() * 100.0)],
        vec!["Rating (start → end)".into(), format!("{} → {}", jnum(&rating, "start"), jnum(&rating, "end"))],
        vec!["Rating range".into(), format!("{}–{}", jnum(&rating, "min"), jnum(&rating, "max"))],
        vec!["Longest win streak".into(), format!("{}", jget(&streaks, "longest_win"))],
        vec!["Longest loss streak".into(), format!("{}", jget(&streaks, "longest_loss"))],
        vec!["Unique opponents".into(), md_num(jget(t, "unique_opponents").as_i64().unwrap_or(0))],
        vec!["Games as White".into(), md_num(jget(t, "white_games").as_i64().unwrap_or(0))],
        vec!["First → last game".into(), format!("{} → {}", jget(t, "first_game").as_str().unwrap_or("-"), jget(t, "last_game").as_str().unwrap_or("-"))],
        vec!["Favourite opening".into(), fav_opening.to_string()],
        vec!["Favourite speed".into(), fav_speed.to_string()],
        vec!["Busiest day".into(), format!("{} ({} games)", jget(&calendar, "busiest_day").as_str().unwrap_or("-"), jget(&calendar, "busiest_day_games"))],
        vec!["Top weekday".into(), jget(&calendar, "top_weekday").as_str().unwrap_or("-").to_string()],
        vec!["Top month".into(), jget(&calendar, "top_month").as_str().unwrap_or("-").to_string()],
    ],
);
println!("{headline}");

let mut opp_rows: Vec<Vec<String>> = Vec::new();
if let Some(a) = opponents["top_opponents"].as_array() {
    for (i, e) in a.iter().enumerate() {
        opp_rows.push(vec![
            (i + 1).to_string(),
            jstr(e, "username").to_string(),
            md_num(jget(e, "games").as_i64().unwrap_or(0)),
            md_num(jget(e, "wins").as_i64().unwrap_or(0)),
            md_num(jget(e, "draws").as_i64().unwrap_or(0)),
            md_num(jget(e, "losses").as_i64().unwrap_or(0)),
            format!("{:.1}%", jget(e, "score").as_f64().unwrap_or(0.0) * 100.0),
        ]);
    }
}
if !opp_rows.is_empty() {
    println!("\n### Top opponents\n");
    println!("{}", md_table(&["#", "Opponent", "Games", "W", "D", "L", "Score"], &opp_rows));
}

if !months.is_empty() {
    let month_rows: Vec<Vec<String>> = months
        .iter()
        .map(|m| {
            vec![
                jstr(m, "month").to_string(),
                md_num(jget(m, "games").as_i64().unwrap_or(0)),
                md_num(jget(m, "wins").as_i64().unwrap_or(0)),
                md_num(jget(m, "draws").as_i64().unwrap_or(0)),
                md_num(jget(m, "losses").as_i64().unwrap_or(0)),
                format!("{:.1}%", jget(m, "score").as_f64().unwrap_or(0.0) * 100.0),
            ]
        })
        .collect();
    println!("\n### Monthly timeline\n");
    println!("{}", md_table(&["Month", "Games", "W", "D", "L", "Score"], &month_rows));
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2021: 3 of 55
Games in 2021: 1888
{
  "totals": {
    "games": 1888,
    "wins": 1012,
    "draws": 122,
    "losses": 754,
    "score": 0.5683,
    "rated_games": 1888,
    "unique_opponents": 1523,
    "white_games": 941,
    "first_game": "2021-10-13",
    "last_game": "2021-12-30"
  },
  "rating": {
    "min": 524,
    "max": 1791,
    "start": 524,
    "end": 1541
  }
}
{"longest_win":14,"longest_loss":7}
{
  "username": "Aladine2020",
  "games": 9,
  "wins": 6,
  "draws": 1,
  "losses": 2,
  "score": 0.7222
}
{
  "openings": {
    "favorite": {
      "name": "Philidor Defense 3.Bc4",
      "games": 42
    },
    "top": [
      {
        "name": "Philidor Defense 3.Bc4",
        "games": 42
      },
      {
        "name": "Giuoco Piano Game Giuoco Pianissimo Variation 4...d6",
        "games": 40
      },
      {
        "name": "Scotch Game 3...exd4 4.Nxd4 Nxd4 5.Qxd4",
        "games": 36
      },
      {
        "name": "French Defense Exchange Variation 3...exd5",
        "games": 31
      },
      {
        "name": "Kings Pawn Opening Kings Knight Variation",
        "games": 25
      }
    ]
  },
  "speeds": {
    "favorite": {
      "name": "bullet",
      "games": 1372
    },
    "mix": {
      "bullet": 1372,
      "blitz": 503,
      "rapid": 13,
      "daily": 0,
      "-": 0
    }
  },
  "calendar": {
    "busiest_day": "2021-12-23",
    "busiest_day_games": 130,
    "top_weekday": "Thursday",
    "top_month": "2021-12"
  }
}
Wrote /Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_wrapped_2021.json and /Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_wrapped_2021_summary.json
================ chess.com Wrapped 2021 ================
redeyesdarknessmetaldrago played 1888 games
  1012 wins / 122 draws / 754 losses
  score 56.8%  |  rating 524 -> 1541
  longest win streak 14, longest loss streak 7
  favorite opening: Philidor Defense 3.Bc4
  favorite speed:   bullet
  busiest day:      2021-12-23
============================================================

### chess.com Wrapped 2021 — redeyesdarknessmetaldrago

| Metric | Value |
| --- | --- |
| Games | 1,888 |
| W / D / L | 1,012 / 122 / 754 |
| Score | 56.8% |
| Rating (start → end) | 524 → 1541 |
| Rating range | 524–1791 |
| Longest win streak | 14 |
| Longest loss streak | 7 |
| Unique opponents | 1,523 |
| Games as White | 941 |
| First → last game | 2021-10-13 → 2021-12-30 |
| Favourite opening | Philidor Defense 3.Bc4 |
| Favourite speed | bullet |
| Busiest day | 2021-12-23 (130 games) |
| Top weekday | Thursday |
| Top month | 2021-12 |


### Top opponents

| # | Opponent | Games | W | D | L | Score |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Aladine2020 | 9 | 6 | 1 | 2 | 72.2% |
| 2 | MIMarina | 9 | 6 | 0 | 3 | 66.7% |
| 3 | Jay8877 | 8 | 8 | 0 | 0 | 100.0% |
| 4 | astgmtmr | 8 | 8 | 0 | 0 | 100.0% |
| 5 | gordongecko2 | 8 | 5 | 1 | 2 | 68.8% |
| 6 | djizapyramide | 7 | 4 | 0 | 3 | 57.1% |
| 7 | nofriendsHans | 7 | 4 | 0 | 3 | 57.1% |
| 8 | AD1964 | 5 | 3 | 0 | 2 | 60.0% |
| 9 | Gonzalo_G | 5 | 2 | 1 | 2 | 50.0% |
| 10 | PhungAnhTu_2010 | 5 | 4 | 0 | 1 | 80.0% |


### Monthly timeline

| Month | Games | W | D | L | Score |
| --- | --- | --- | --- | --- | --- |
| 2021-10 | 503 | 330 | 23 | 150 | 67.9% |
| 2021-11 | 381 | 184 | 27 | 170 | 51.8% |
| 2021-12 | 1,004 | 498 | 72 | 434 | 53.2% |
```

## How it works

- `GET /player/{user}/games/archives` lists monthly archives; only `/2021/` URLs
  are fetched (`ureq` + `serde_json`, parallel via `std::thread::scope`).
- Each archive JSON contains full game objects; the user's side is found by
  username match and the opponent's side supplies rating/title.
- Outcome comes from the user's own `result` string — see the `outcome_for` cell
  for the exact draw set.
- Payload filenames embed the canonical username and year, so running the
  notebook for a different `USER`/`YEAR` never clobbers another recap.
- Python version: `mars/posts/python/wrapped-2021.mars` — identical stats,
  `urllib` + `json`, `ThreadPoolExecutor` for parallelism.
