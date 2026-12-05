---
title: 'chess.com Wrapped 2022 (Rust Version)'
description:
  'Spotify-Wrapped-style recap of 2022: 8,945 games, 53.5% score, rating
  1553→1547, streaks, nemesis/rival cards and favourite openings — rebuilt from
  the public chess.com archives by Rust Mars notebook `wrapped-2022`.'
author: 'hieudoan'
date: '2026-12-02'
order: 13
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'wrapped']
---

# chess.com Wrapped 2022

Spotify Wrapped, but for chess.com: one notebook per year that rebuilds a
player's whole 2022 from the public game archives and packages it as a recap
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
const YEAR: i64 = 2022;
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
whose URL contains `/2022/` are kept — one notebook per year.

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
Archives in 2022: 12 of 55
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
Archives in 2022: 12 of 55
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
Archives in 2022: 12 of 55
Games in 2022: 8945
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
Archives in 2022: 12 of 55
Games in 2022: 8945
{
  "totals": {
    "games": 8945,
    "wins": 4526,
    "draws": 513,
    "losses": 3906,
    "score": 0.5347,
    "rated_games": 8944,
    "unique_opponents": 5280,
    "white_games": 4471,
    "first_game": "2022-01-02",
    "last_game": "2022-12-31"
  },
  "rating": {
    "min": 400,
    "max": 1881,
    "start": 1553,
    "end": 1547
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
Archives in 2022: 12 of 55
Games in 2022: 8945
{
  "totals": {
    "games": 8945,
    "wins": 4526,
    "draws": 513,
    "losses": 3906,
    "score": 0.5347,
    "rated_games": 8944,
    "unique_opponents": 5280,
    "white_games": 4471,
    "first_game": "2022-01-02",
    "last_game": "2022-12-31"
  },
  "rating": {
    "min": 400,
    "max": 1881,
    "start": 1553,
    "end": 1547
  }
}
{"longest_win":16,"longest_loss":9}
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
Archives in 2022: 12 of 55
Games in 2022: 8945
{
  "totals": {
    "games": 8945,
    "wins": 4526,
    "draws": 513,
    "losses": 3906,
    "score": 0.5347,
    "rated_games": 8944,
    "unique_opponents": 5280,
    "white_games": 4471,
    "first_game": "2022-01-02",
    "last_game": "2022-12-31"
  },
  "rating": {
    "min": 400,
    "max": 1881,
    "start": 1553,
    "end": 1547
  }
}
{"longest_win":16,"longest_loss":9}
{
  "username": "matamare19",
  "games": 35,
  "wins": 14,
  "draws": 2,
  "losses": 19,
  "score": 0.4286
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
Archives in 2022: 12 of 55
Games in 2022: 8945
{
  "totals": {
    "games": 8945,
    "wins": 4526,
    "draws": 513,
    "losses": 3906,
    "score": 0.5347,
    "rated_games": 8944,
    "unique_opponents": 5280,
    "white_games": 4471,
    "first_game": "2022-01-02",
    "last_game": "2022-12-31"
  },
  "rating": {
    "min": 400,
    "max": 1881,
    "start": 1553,
    "end": 1547
  }
}
{"longest_win":16,"longest_loss":9}
{
  "username": "matamare19",
  "games": 35,
  "wins": 14,
  "draws": 2,
  "losses": 19,
  "score": 0.4286
}
{
  "openings": {
    "favorite": {
      "name": "Modern Defense With 1 E4 2.d4 Bg7 3.Nf3",
      "games": 454
    },
    "top": [
      {
        "name": "Modern Defense With 1 E4 2.d4 Bg7 3.Nf3",
        "games": 454
      },
      {
        "name": "Nimzowitsch Larsen Attack Modern Variation 2.Bb2 Nc6",
        "games": 418
      },
      {
        "name": "Nimzowitsch Larsen Attack Classical Variation 2.Bb2 C5",
        "games": 279
      },
      {
        "name": "Nimzowitsch Larsen Attack Classical Variation 2.Bb2",
        "games": 257
      },
      {
        "name": "Modern Defense With 1 D4 2.c4 Bg7 3.Nc3",
        "games": 237
      }
    ]
  },
  "speeds": {
    "favorite": {
      "name": "bullet",
      "games": 7060
    },
    "mix": {
      "bullet": 7060,
      "blitz": 1632,
      "rapid": 217,
      "daily": 3,
      "-": 33
    }
  },
  "calendar": {
    "busiest_day": "2022-06-16",
    "busiest_day_games": 197,
    "top_weekday": "Thursday",
    "top_month": "2022-06"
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
Archives in 2022: 12 of 55
Games in 2022: 8945
{
  "totals": {
    "games": 8945,
    "wins": 4526,
    "draws": 513,
    "losses": 3906,
    "score": 0.5347,
    "rated_games": 8944,
    "unique_opponents": 5280,
    "white_games": 4471,
    "first_game": "2022-01-02",
    "last_game": "2022-12-31"
  },
  "rating": {
    "min": 400,
    "max": 1881,
    "start": 1553,
    "end": 1547
  }
}
{"longest_win":16,"longest_loss":9}
{
  "username": "matamare19",
  "games": 35,
  "wins": 14,
  "draws": 2,
  "losses": 19,
  "score": 0.4286
}
{
  "openings": {
    "favorite": {
      "name": "Modern Defense With 1 E4 2.d4 Bg7 3.Nf3",
      "games": 454
    },
    "top": [
      {
        "name": "Modern Defense With 1 E4 2.d4 Bg7 3.Nf3",
        "games": 454
      },
      {
        "name": "Nimzowitsch Larsen Attack Modern Variation 2.Bb2 Nc6",
        "games": 418
      },
      {
        "name": "Nimzowitsch Larsen Attack Classical Variation 2.Bb2 C5",
        "games": 279
      },
      {
        "name": "Nimzowitsch Larsen Attack Classical Variation 2.Bb2",
        "games": 257
      },
      {
        "name": "Modern Defense With 1 D4 2.c4 Bg7 3.Nc3",
        "games": 237
      }
    ]
  },
  "speeds": {
    "favorite": {
      "name": "bullet",
      "games": 7060
    },
    "mix": {
      "bullet": 7060,
      "blitz": 1632,
      "rapid": 217,
      "daily": 3,
      "-": 33
    }
  },
  "calendar": {
    "busiest_day": "2022-06-16",
    "busiest_day_games": 197,
    "top_weekday": "Thursday",
    "top_month": "2022-06"
  }
}
Wrote /Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_wrapped_2022.json and /Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_wrapped_2022_summary.json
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
Archives in 2022: 12 of 55
Games in 2022: 8945
{
  "totals": {
    "games": 8945,
    "wins": 4526,
    "draws": 513,
    "losses": 3906,
    "score": 0.5347,
    "rated_games": 8944,
    "unique_opponents": 5280,
    "white_games": 4471,
    "first_game": "2022-01-02",
    "last_game": "2022-12-31"
  },
  "rating": {
    "min": 400,
    "max": 1881,
    "start": 1553,
    "end": 1547
  }
}
{"longest_win":16,"longest_loss":9}
{
  "username": "matamare19",
  "games": 35,
  "wins": 14,
  "draws": 2,
  "losses": 19,
  "score": 0.4286
}
{
  "openings": {
    "favorite": {
      "name": "Modern Defense With 1 E4 2.d4 Bg7 3.Nf3",
      "games": 454
    },
    "top": [
      {
        "name": "Modern Defense With 1 E4 2.d4 Bg7 3.Nf3",
        "games": 454
      },
      {
        "name": "Nimzowitsch Larsen Attack Modern Variation 2.Bb2 Nc6",
        "games": 418
      },
      {
        "name": "Nimzowitsch Larsen Attack Classical Variation 2.Bb2 C5",
        "games": 279
      },
      {
        "name": "Nimzowitsch Larsen Attack Classical Variation 2.Bb2",
        "games": 257
      },
      {
        "name": "Modern Defense With 1 D4 2.c4 Bg7 3.Nc3",
        "games": 237
      }
    ]
  },
  "speeds": {
    "favorite": {
      "name": "bullet",
      "games": 7060
    },
    "mix": {
      "bullet": 7060,
      "blitz": 1632,
      "rapid": 217,
      "daily": 3,
      "-": 33
    }
  },
  "calendar": {
    "busiest_day": "2022-06-16",
    "busiest_day_games": 197,
    "top_weekday": "Thursday",
    "top_month": "2022-06"
  }
}
Wrote /Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_wrapped_2022.json and /Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_wrapped_2022_summary.json
================ chess.com Wrapped 2022 ================
redeyesdarknessmetaldrago played 8945 games
  4526 wins / 513 draws / 3906 losses
  score 53.5%  |  rating 1553 -> 1547
  longest win streak 16, longest loss streak 9
  favorite opening: Modern Defense With 1 E4 2.d4 Bg7 3.Nf3
  favorite speed:   bullet
  busiest day:      2022-06-16
============================================================

### chess.com Wrapped 2022 — redeyesdarknessmetaldrago

| Metric | Value |
| --- | --- |
| Games | 8,945 |
| W / D / L | 4,526 / 513 / 3,906 |
| Score | 53.5% |
| Rating (start → end) | 1553 → 1547 |
| Rating range | 400–1881 |
| Longest win streak | 16 |
| Longest loss streak | 9 |
| Unique opponents | 5,280 |
| Games as White | 4,471 |
| First → last game | 2022-01-02 → 2022-12-31 |
| Favourite opening | Modern Defense With 1 E4 2.d4 Bg7 3.Nf3 |
| Favourite speed | bullet |
| Busiest day | 2022-06-16 (197 games) |
| Top weekday | Thursday |
| Top month | 2022-06 |


### Top opponents

| # | Opponent | Games | W | D | L | Score |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | matamare19 | 35 | 14 | 2 | 19 | 42.9% |
| 2 | Fpjoubert | 26 | 14 | 0 | 12 | 53.8% |
| 3 | mavroskavalaris | 25 | 12 | 1 | 12 | 50.0% |
| 4 | BB2110 | 20 | 13 | 0 | 7 | 65.0% |
| 5 | Mongocho96 | 19 | 12 | 0 | 7 | 63.2% |
| 6 | frietkot3 | 19 | 10 | 0 | 9 | 52.6% |
| 7 | hmbjr23 | 18 | 11 | 2 | 5 | 66.7% |
| 8 | JaxJ | 17 | 12 | 0 | 5 | 70.6% |
| 9 | TeniendoControl | 17 | 7 | 1 | 9 | 44.1% |
| 10 | herrifendi | 17 | 11 | 0 | 6 | 64.7% |


### Monthly timeline

| Month | Games | W | D | L | Score |
| --- | --- | --- | --- | --- | --- |
| 2022-01 | 1,058 | 528 | 92 | 438 | 54.2% |
| 2022-02 | 443 | 225 | 14 | 204 | 52.4% |
| 2022-03 | 377 | 186 | 21 | 170 | 52.1% |
| 2022-04 | 760 | 397 | 35 | 328 | 54.5% |
| 2022-05 | 781 | 383 | 38 | 360 | 51.5% |
| 2022-06 | 1,580 | 789 | 94 | 697 | 52.9% |
| 2022-07 | 487 | 245 | 28 | 214 | 53.2% |
| 2022-08 | 882 | 445 | 42 | 395 | 52.8% |
| 2022-09 | 1,017 | 532 | 65 | 420 | 55.5% |
| 2022-10 | 861 | 437 | 53 | 371 | 53.8% |
| 2022-11 | 242 | 111 | 10 | 121 | 47.9% |
| 2022-12 | 457 | 248 | 21 | 188 | 56.6% |
```

## How it works

- `GET /player/{user}/games/archives` lists monthly archives; only `/2022/` URLs
  are fetched (`ureq` + `serde_json`, parallel via `std::thread::scope`).
- Each archive JSON contains full game objects; the user's side is found by
  username match and the opponent's side supplies rating/title.
- Outcome comes from the user's own `result` string — see the `outcome_for` cell
  for the exact draw set.
- Payload filenames embed the canonical username and year, so running the
  notebook for a different `USER`/`YEAR` never clobbers another recap.
- Python version: `mars/posts/python/wrapped-2022.mars` — identical stats,
  `urllib` + `json`, `ThreadPoolExecutor` for parallelism.
