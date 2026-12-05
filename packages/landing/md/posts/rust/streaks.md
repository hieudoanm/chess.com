---
title: 'chess.com Streaks (Rust Version)'
description:
  'Daily chess activity — streaks, busiest days, weekday and hour patterns, and
  monthly volume — reconstructed from the public game archives.'
author: 'hieudoan'
date: '2026-12-01'
order: 8
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'streaks']
---

# chess.com Streaks

How consistently does a Chess.com player actually play? This notebook rebuilds
the daily-activity picture from the public game archives:

- **Streaks** — current and longest consecutive-day playing streaks.
- **Volume** — total games, active days, games per active day, and the busiest
  single day.
- **Rhythm** — games by weekday and by hour (UTC), plus a per-month volume
  timeline.
- **Gaps** — the longest stretches without a game and the most recent one.
- **Speed mix** — which time controls dominate each day-of-week.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: archives only contain _rated and casual games played on chess.com_
— puzzles, lessons and games played elsewhere do not appear, so a "streak" here
means days with at least one recorded game, not days the player sat down to play
anything at all.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `MAX_WORKERS` bounds the parallel archive fetches;
`DATA_DIR` is where payloads are written.

Helpers match the other chess.com notebooks: `jget`/`jstr`/`ji64` typed JSON
accessors, `civil_from_days`/`ymd_hms` date math without chrono, `pyround`
banker's rounding, `commas` thousands formatting, `get_json`/`get_json_opt` the
GET wrappers, `fmt_date` epoch → `YYYY-MM-DD`, and `speed_of` bucketing
`base+increment` into bullet/blitz/rapid/daily.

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

### `get_json`, `fmt_date` and `speed_of`

`get_json_opt`/`get_json` are the GET wrappers; `fmt_date` renders epoch
seconds; `speed_of` buckets `base+increment` into bullet/blitz/rapid/ daily —
the same bucketing the other notebooks use.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-streaks-notebook/0.1")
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

## Fetch the profile and archive list

`GET /player/{user}` resolves the canonical username and
`GET /player/{user}/games/archives` lists every monthly archive. Each archive
URL returns a JSON blob whose `games` array carries `end_time`, `time_control`,
`rated` and the players — everything the activity analysis needs without
touching PGNs.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = profile
    .get("username")
    .and_then(|v| v.as_str())
    .unwrap_or(USER)
    .to_string();
println!("Player: {} ({})", canonical, jstr(&profile, "name"));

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
Archives to scan: 55
```

## Scan archives into day buckets

`scan_archive` flattens each archive's games into `(end_time, speed, rated)`
triples — only games involving `USER` are kept. `par_map` fetches all archives
in parallel; the triples are then bucketed by UTC calendar day into
`days: BTreeMap<i64, DayAgg>` where the key is days-since-epoch. Sorting by day
number makes streak detection a simple walk.

```rust
#[derive(Clone, Copy, Default)]
struct Play {
    ts: i64,
    speed: &'static str,
    rated: bool,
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
        let rated = match g.get("rated") {
            None => true,
            Some(v) => v.as_bool().unwrap_or(false),
        };
        found.push(Play {
            ts: ji64(g, "end_time").unwrap_or(0),
            speed: speed_of(jstr(g, "time_control")),
            rated,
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
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
```

## Bucket games by day

Run the scan, then aggregate per UTC day: total games, rated games, and a
per-speed count. `days` maps `days_since_epoch → DayAgg`; `sorted_days` is the
ordered key list driving every streak and gap calculation.

```rust
let user_lower = canonical.to_lowercase();
let chunks = par_map(&archives, MAX_WORKERS, |url| scan_archive(url, &user_lower));
let mut plays: Vec<Play> = Vec::new();
for chunk in chunks {
    plays.extend(chunk);
}
plays.sort_by_key(|p| p.ts);
println!("Games analysed: {}", plays.len());

#[derive(Default, Clone)]
struct DayAgg {
    games: i64,
    rated: i64,
    speeds: HashMap<&'static str, i64>,
}

let mut days: HashMap<i64, DayAgg> = HashMap::new();
for p in &plays {
    let day = p.ts.div_euclid(86400);
    let agg = days.entry(day).or_default();
    agg.games += 1;
    if p.rated {
        agg.rated += 1;
    }
    *agg.speeds.entry(p.speed).or_insert(0) += 1;
}
let mut sorted_days: Vec<i64> = days.keys().copied().collect();
sorted_days.sort();
println!("Active days: {}", sorted_days.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
Active days: 1266
```

## Streaks and gaps

Walk the sorted day keys once: a _run_ is a maximal sequence of consecutive day
numbers. `current_streak` is the run containing the most recent active day
(broken if today has no game yet — it still counts back from the last active
day); `longest_streak` is the longest run anywhere; `longest_gap` is the biggest
jump between consecutive active days.

```rust
#[derive(Clone, Copy)]
struct Run {
    start_day: i64,
    end_day: i64,
    days: i64,
}

let mut runs: Vec<Run> = Vec::new();
for &d in &sorted_days {
    match runs.last_mut() {
        Some(r) if d == r.end_day + 1 => {
            r.end_day = d;
            r.days += 1;
        }
        _ => runs.push(Run { start_day: d, end_day: d, days: 1 }),
    }
}

let now_day = now_day_num();
let longest = runs.iter().max_by_key(|r| r.days).copied();
let current = runs.last().map(|r| {
    // streak is "current" if the last active day is today or yesterday
    let last = r.end_day;
    let alive = now_day - last <= 1;
    (r.days, alive, last)
});

let mut longest_gap = 0i64;
let mut longest_gap_after: Option<i64> = None;
for w in sorted_days.windows(2) {
    let gap = w[1] - w[0] - 1;
    if gap > longest_gap {
        longest_gap = gap;
        longest_gap_after = Some(w[0]);
    }
}

fn now_day_num() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() as i64 / 86400
}

fn run_json(r: &Run) -> serde_json::Value {
    json!({
        "start": fmt_date(r.start_day * 86400),
        "end": fmt_date(r.end_day * 86400),
        "days": r.days,
    })
}

let streaks = json!({
    "current": current.map(|(days_count, alive, last)| json!({
        "days": days_count,
        "alive": alive,
        "last_active": fmt_date(last * 86400),
    })),
    "longest": longest.map(|r| run_json(&r)),
    "longest_gap_days": longest_gap,
    "longest_gap_after": longest_gap_after.map(|d| fmt_date(d * 86400)),
    "total_runs": runs.len(),
});
println!("{}", serde_json::to_string_pretty(&streaks).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
Active days: 1266
{
  "current": {
    "days": 24,
    "alive": true,
    "last_active": "2026-12-02"
  },
  "longest": {
    "start": "2026-03-27",
    "end": "2026-08-21",
    "days": 148
  },
  "longest_gap_days": 172,
  "longest_gap_after": "2024-01-25",
  "total_runs": 120
}
```

## Volume stats

`volume` summarises the raw numbers: games, rated games, active days, span in
days, games per active day, and the busiest day (with its date). All rates use
`r4`/`r1` for stable JSON output.

```rust
let total_games: i64 = days.values().map(|d| d.games).sum();
let total_rated: i64 = days.values().map(|d| d.rated).sum();
let active_days = sorted_days.len() as i64;
let span_days = if sorted_days.len() >= 2 {
    sorted_days.last().unwrap() - sorted_days.first().unwrap() + 1
} else {
    active_days
};
let busiest = sorted_days
    .iter()
    .max_by_key(|&&d| days[&d].games)
    .map(|&d| (d, days[&d].games));

let volume = json!({
    "games": total_games,
    "rated": total_rated,
    "casual": total_games - total_rated,
    "active_days": active_days,
    "span_days": span_days,
    "games_per_active_day": if active_days == 0 { 0.0 } else { r1(total_games as f64 / active_days as f64) },
    "active_day_pct": if span_days == 0 { 0.0 } else { r1(active_days as f64 / span_days as f64 * 100.0) },
    "busiest_day": busiest.map(|(d, g)| json!({
        "date": fmt_date(d * 86400),
        "games": g,
    })),
});
println!("{}", serde_json::to_string_pretty(&volume).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
Active days: 1266
{
  "current": {
    "days": 24,
    "alive": true,
    "last_active": "2026-12-02"
  },
  "longest": {
    "start": "2026-03-27",
    "end": "2026-08-21",
    "days": 148
  },
  "longest_gap_days": 172,
  "longest_gap_after": "2024-01-25",
  "total_runs": 120
}
{
  "games": 40974,
  "rated": 40964,
  "casual": 10,
  "active_days": 1266,
  "span_days": 1877,
  "games_per_active_day": 32.4,
  "active_day_pct": 67.4,
  "busiest_day": {
    "date": "2025-09-02",
    "games": 218
  }
}
```

## Rhythm: weekday, hour and month

`by_weekday` counts games per ISO weekday (1=Mon..7=Sun, UTC) —
`civil_from_days` gives the day-of-week via the days-since-epoch modulo.
`by_hour` buckets games by UTC hour. `by_month` counts games per `YYYY-MM` for
the volume timeline.

```rust
// day-of-week: 1970-01-01 was Thursday; ISO weekday = (days+3) mod 7 + 1
fn iso_weekday(day_num: i64) -> i64 {
    ((day_num + 3).rem_euclid(7)) + 1
}

let mut by_weekday = [0i64; 8];
let mut by_hour = [0i64; 24];
let mut by_month: HashMap<String, i64> = HashMap::new();
for p in &plays {
    let day = p.ts.div_euclid(86400);
    let (_, _, _, h, _, _) = ymd_hms(p.ts);
    by_weekday[iso_weekday(day) as usize] += 1;
    by_hour[h as usize] += 1;
    let key = fmt_date(p.ts)[..7].to_string();
    *by_month.entry(key).or_insert(0) += 1;
}
let mut months: Vec<String> = by_month.keys().cloned().collect();
months.sort();
let by_month_json: serde_json::Map<String, serde_json::Value> = months
    .iter()
    .map(|m| (m.clone(), json!(by_month[m])))
    .collect();

let weekday_names = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
let by_weekday_json: serde_json::Map<String, serde_json::Value> = (1..=7)
    .map(|i| (weekday_names[i as usize].to_string(), json!(by_weekday[i as usize])))
    .collect();
let by_hour_json: serde_json::Map<String, serde_json::Value> = (0..24)
    .map(|h| (format!("{h:02}"), json!(by_hour[h as usize])))
    .collect();

let rhythm = json!({
    "by_weekday": by_weekday_json,
    "by_hour_utc": by_hour_json,
    "by_month": by_month_json,
});
println!("{}", serde_json::to_string_pretty(&rhythm).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
Active days: 1266
{
  "current": {
    "days": 24,
    "alive": true,
    "last_active": "2026-12-02"
  },
  "longest": {
    "start": "2026-03-27",
    "end": "2026-08-21",
    "days": 148
  },
  "longest_gap_days": 172,
  "longest_gap_after": "2024-01-25",
  "total_runs": 120
}
{
  "games": 40974,
  "rated": 40964,
  "casual": 10,
  "active_days": 1266,
  "span_days": 1877,
  "games_per_active_day": 32.4,
  "active_day_pct": 67.4,
  "busiest_day": {
    "date": "2025-09-02",
    "games": 218
  }
}
{
  "by_weekday": {
    "Mon": 6905,
    "Tue": 5834,
    "Wed": 5672,
    "Thu": 6804,
    "Fri": 5981,
    "Sat": 5467,
    "Sun": 4311
  },
  "by_hour_utc": {
    "00": 409,
    "01": 1649,
    "02": 2017,
    "03": 2298,
    "04": 2334,
    "05": 1671,
    "06": 2159,
    "07": 2773,
    "08": 3334,
    "09": 3629,
    "10": 3642,
    "11": 2790,
    "12": 2626,
    "13": 2408,
    "14": 2006,
    "15": 1379,
    "16": 1228,
    "17": 724,
    "18": 611,
    "19": 535,
    "20": 272,
    "21": 194,
    "22": 166,
    "23": 120
  },
  "by_month": {
    "2021-10": 503,
    "2021-11": 381,
    "2021-12": 1004,
    "2022-01": 1058,
    "2022-02": 443,
    "2022-03": 377,
    "2022-04": 760,
    "2022-05": 781,
    "2022-06": 1580,
    "2022-07": 487,
    "2022-08": 882,
    "2022-09": 1017,
    "2022-10": 861,
    "2022-11": 242,
    "2022-12": 457,
    "2023-01": 1115,
    "2023-02": 614,
    "2023-03": 383,
    "2023-04": 579,
    "2023-05": 493,
    "2023-06": 350,
    "2023-07": 743,
    "2023-08": 1038,
    "2023-09": 515,
    "2023-10": 1,
    "2023-11": 77,
    "2023-12": 1444,
    "2024-01": 1216,
    "2024-07": 11,
    "2024-08": 33,
    "2024-09": 110,
    "2024-10": 25,
    "2025-02": 347,
    "2025-03": 849,
    "2025-04": 835,
    "2025-05": 404,
    "2025-06": 121,
    "2025-07": 250,
    "2025-08": 791,
    "2025-09": 1370,
    "2025-10": 703,
    "2025-11": 800,
    "2025-12": 1210,
    "2026-01": 609,
    "2026-02": 1270,
    "2026-03": 421,
    "2026-04": 1058,
    "2026-05": 829,
    "2026-06": 2578,
    "2026-07": 1789,
    "2026-08": 1273,
    "2026-09": 984,
    "2026-10": 1722,
    "2026-11": 1131,
    "2026-12": 50
  }
}
```

## Speed mix per weekday

`speed_by_weekday` cross-tabulates the speed buckets: for each ISO weekday, how
many bullet/blitz/rapid/daily games were played. This shows whether weekends
skew bullet or daily chess.

```rust
let mut speed_wd: HashMap<i64, HashMap<&'static str, i64>> = HashMap::new();
for p in &plays {
    let day = p.ts.div_euclid(86400);
    *speed_wd
        .entry(iso_weekday(day))
        .or_default()
        .entry(p.speed)
        .or_insert(0) += 1;
}
let speed_by_weekday: serde_json::Map<String, serde_json::Value> = (1..=7)
    .map(|i| {
        let mut m = serde_json::Map::new();
        if let Some(counts) = speed_wd.get(&i) {
            for sp in SPEEDS {
                m.insert(sp.to_string(), json!(counts.get(sp).copied().unwrap_or(0)));
            }
        } else {
            for sp in SPEEDS {
                m.insert(sp.to_string(), json!(0));
            }
        }
        (weekday_names[i as usize].to_string(), serde_json::Value::Object(m))
    })
    .collect();
println!("{}", serde_json::to_string_pretty(&speed_by_weekday).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
Active days: 1266
{
  "current": {
    "days": 24,
    "alive": true,
    "last_active": "2026-12-02"
  },
  "longest": {
    "start": "2026-03-27",
    "end": "2026-08-21",
    "days": 148
  },
  "longest_gap_days": 172,
  "longest_gap_after": "2024-01-25",
  "total_runs": 120
}
{
  "games": 40974,
  "rated": 40964,
  "casual": 10,
  "active_days": 1266,
  "span_days": 1877,
  "games_per_active_day": 32.4,
  "active_day_pct": 67.4,
  "busiest_day": {
    "date": "2025-09-02",
    "games": 218
  }
}
{
  "by_weekday": {
    "Mon": 6905,
    "Tue": 5834,
    "Wed": 5672,
    "Thu": 6804,
    "Fri": 5981,
    "Sat": 5467,
    "Sun": 4311
  },
  "by_hour_utc": {
    "00": 409,
    "01": 1649,
    "02": 2017,
    "03": 2298,
    "04": 2334,
    "05": 1671,
    "06": 2159,
    "07": 2773,
    "08": 3334,
    "09": 3629,
    "10": 3642,
    "11": 2790,
    "12": 2626,
    "13": 2408,
    "14": 2006,
    "15": 1379,
    "16": 1228,
    "17": 724,
    "18": 611,
    "19": 535,
    "20": 272,
    "21": 194,
    "22": 166,
    "23": 120
  },
  "by_month": {
    "2021-10": 503,
    "2021-11": 381,
    "2021-12": 1004,
    "2022-01": 1058,
    "2022-02": 443,
    "2022-03": 377,
    "2022-04": 760,
    "2022-05": 781,
    "2022-06": 1580,
    "2022-07": 487,
    "2022-08": 882,
    "2022-09": 1017,
    "2022-10": 861,
    "2022-11": 242,
    "2022-12": 457,
    "2023-01": 1115,
    "2023-02": 614,
    "2023-03": 383,
    "2023-04": 579,
    "2023-05": 493,
    "2023-06": 350,
    "2023-07": 743,
    "2023-08": 1038,
    "2023-09": 515,
    "2023-10": 1,
    "2023-11": 77,
    "2023-12": 1444,
    "2024-01": 1216,
    "2024-07": 11,
    "2024-08": 33,
    "2024-09": 110,
    "2024-10": 25,
    "2025-02": 347,
    "2025-03": 849,
    "2025-04": 835,
    "2025-05": 404,
    "2025-06": 121,
    "2025-07": 250,
    "2025-08": 791,
    "2025-09": 1370,
    "2025-10": 703,
    "2025-11": 800,
    "2025-12": 1210,
    "2026-01": 609,
    "2026-02": 1270,
    "2026-03": 421,
    "2026-04": 1058,
    "2026-05": 829,
    "2026-06": 2578,
    "2026-07": 1789,
    "2026-08": 1273,
    "2026-09": 984,
    "2026-10": 1722,
    "2026-11": 1131,
    "2026-12": 50
  }
}
{
  "Mon": {
    "bullet": 5831,
    "blitz": 893,
    "rapid": 166,
    "daily": 0,
    "-": 15
  },
  "Tue": {
    "bullet": 5026,
    "blitz": 694,
    "rapid": 104,
    "daily": 0,
    "-": 10
  },
  "Wed": {
    "bullet": 4801,
    "blitz": 827,
    "rapid": 35,
    "daily": 0,
    "-": 9
  },
  "Thu": {
    "bullet": 5603,
    "blitz": 1074,
    "rapid": 113,
    "daily": 0,
    "-": 14
  },
  "Fri": {
    "bullet": 4596,
    "blitz": 1206,
    "rapid": 174,
    "daily": 0,
    "-": 5
  },
  "Sat": {
    "bullet": 4069,
    "blitz": 1244,
    "rapid": 144,
    "daily": 0,
    "-": 10
  },
  "Sun": {
    "bullet": 3501,
    "blitz": 714,
    "rapid": 86,
    "daily": 3,
    "-": 7
  }
}
```

## Daily detail for the payload

`daily` emits the per-day rows a heatmap would render: date, games, rated, and
per-speed counts — capped to the most recent `MAX_DAYS_DETAIL` days so the
payload stays small while the full aggregation still covers all history.

```rust
const MAX_DAYS_DETAIL: usize = 400;
let detail_start = sorted_days.len().saturating_sub(MAX_DAYS_DETAIL);
let daily: Vec<serde_json::Value> = sorted_days[detail_start..]
    .iter()
    .map(|&d| {
        let agg = &days[&d];
        let mut speeds = serde_json::Map::new();
        for sp in SPEEDS {
            speeds.insert(sp.to_string(), json!(agg.speeds.get(sp).copied().unwrap_or(0)));
        }
        json!({
            "date": fmt_date(d * 86400),
            "day": d,
            "games": agg.games,
            "rated": agg.rated,
            "speeds": speeds,
        })
    })
    .collect();
println!("Daily rows: {}", daily.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
Active days: 1266
{
  "current": {
    "days": 24,
    "alive": true,
    "last_active": "2026-12-02"
  },
  "longest": {
    "start": "2026-03-27",
    "end": "2026-08-21",
    "days": 148
  },
  "longest_gap_days": 172,
  "longest_gap_after": "2024-01-25",
  "total_runs": 120
}
{
  "games": 40974,
  "rated": 40964,
  "casual": 10,
  "active_days": 1266,
  "span_days": 1877,
  "games_per_active_day": 32.4,
  "active_day_pct": 67.4,
  "busiest_day": {
    "date": "2025-09-02",
    "games": 218
  }
}
{
  "by_weekday": {
    "Mon": 6905,
    "Tue": 5834,
    "Wed": 5672,
    "Thu": 6804,
    "Fri": 5981,
    "Sat": 5467,
    "Sun": 4311
  },
  "by_hour_utc": {
    "00": 409,
    "01": 1649,
    "02": 2017,
    "03": 2298,
    "04": 2334,
    "05": 1671,
    "06": 2159,
    "07": 2773,
    "08": 3334,
    "09": 3629,
    "10": 3642,
    "11": 2790,
    "12": 2626,
    "13": 2408,
    "14": 2006,
    "15": 1379,
    "16": 1228,
    "17": 724,
    "18": 611,
    "19": 535,
    "20": 272,
    "21": 194,
    "22": 166,
    "23": 120
  },
  "by_month": {
    "2021-10": 503,
    "2021-11": 381,
    "2021-12": 1004,
    "2022-01": 1058,
    "2022-02": 443,
    "2022-03": 377,
    "2022-04": 760,
    "2022-05": 781,
    "2022-06": 1580,
    "2022-07": 487,
    "2022-08": 882,
    "2022-09": 1017,
    "2022-10": 861,
    "2022-11": 242,
    "2022-12": 457,
    "2023-01": 1115,
    "2023-02": 614,
    "2023-03": 383,
    "2023-04": 579,
    "2023-05": 493,
    "2023-06": 350,
    "2023-07": 743,
    "2023-08": 1038,
    "2023-09": 515,
    "2023-10": 1,
    "2023-11": 77,
    "2023-12": 1444,
    "2024-01": 1216,
    "2024-07": 11,
    "2024-08": 33,
    "2024-09": 110,
    "2024-10": 25,
    "2025-02": 347,
    "2025-03": 849,
    "2025-04": 835,
    "2025-05": 404,
    "2025-06": 121,
    "2025-07": 250,
    "2025-08": 791,
    "2025-09": 1370,
    "2025-10": 703,
    "2025-11": 800,
    "2025-12": 1210,
    "2026-01": 609,
    "2026-02": 1270,
    "2026-03": 421,
    "2026-04": 1058,
    "2026-05": 829,
    "2026-06": 2578,
    "2026-07": 1789,
    "2026-08": 1273,
    "2026-09": 984,
    "2026-10": 1722,
    "2026-11": 1131,
    "2026-12": 50
  }
}
{
  "Mon": {
    "bullet": 5831,
    "blitz": 893,
    "rapid": 166,
    "daily": 0,
    "-": 15
  },
  "Tue": {
    "bullet": 5026,
    "blitz": 694,
    "rapid": 104,
    "daily": 0,
    "-": 10
  },
  "Wed": {
    "bullet": 4801,
    "blitz": 827,
    "rapid": 35,
    "daily": 0,
    "-": 9
  },
  "Thu": {
    "bullet": 5603,
    "blitz": 1074,
    "rapid": 113,
    "daily": 0,
    "-": 14
  },
  "Fri": {
    "bullet": 4596,
    "blitz": 1206,
    "rapid": 174,
    "daily": 0,
    "-": 5
  },
  "Sat": {
    "bullet": 4069,
    "blitz": 1244,
    "rapid": 144,
    "daily": 0,
    "-": 10
  },
  "Sun": {
    "bullet": 3501,
    "blitz": 714,
    "rapid": 86,
    "daily": 3,
    "-": 7
  }
}
Daily rows: 400
```

## Write the payloads

Two JSON files under `data/`: `{user}_streaks.json` is the full report —
streaks, volume, rhythm, speed-by-weekday and the daily detail — while
`{user}_streaks_summary.json` is the slim aggregate a static mini-app would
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
    "summary": {
        "games": total_games,
        "active_days": active_days,
        "current_streak": current.map(|(d, _, _)| d).unwrap_or(0),
        "longest_streak": longest.map(|r| r.days).unwrap_or(0),
        "span_days": span_days,
    },
    "streaks": streaks,
    "volume": volume,
    "rhythm": rhythm,
    "speed_by_weekday": speed_by_weekday,
    "daily": daily,
    "archives_scanned": archives.len(),
});

let out = data_dir.join(format!("{slug}_streaks.json"));
std::fs::write(&out, serde_json::to_string_pretty(&payload).unwrap() + "
").unwrap();
println!("{}", out.display());

let slim = json!({
    "player": canonical.as_str(),
    "summary": jget(&payload, "summary"),
    "streaks": jget(&payload, "streaks"),
    "volume": jget(&payload, "volume"),
    "rhythm": jget(&payload, "rhythm"),
});
let out2 = data_dir.join(format!("{slug}_streaks_summary.json"));
std::fs::write(&out2, serde_json::to_string_pretty(&slim).unwrap() + "
").unwrap();
println!("{}", out2.display());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
Active days: 1266
{
  "current": {
    "days": 24,
    "alive": true,
    "last_active": "2026-12-02"
  },
  "longest": {
    "start": "2026-03-27",
    "end": "2026-08-21",
    "days": 148
  },
  "longest_gap_days": 172,
  "longest_gap_after": "2024-01-25",
  "total_runs": 120
}
{
  "games": 40974,
  "rated": 40964,
  "casual": 10,
  "active_days": 1266,
  "span_days": 1877,
  "games_per_active_day": 32.4,
  "active_day_pct": 67.4,
  "busiest_day": {
    "date": "2025-09-02",
    "games": 218
  }
}
{
  "by_weekday": {
    "Mon": 6905,
    "Tue": 5834,
    "Wed": 5672,
    "Thu": 6804,
    "Fri": 5981,
    "Sat": 5467,
    "Sun": 4311
  },
  "by_hour_utc": {
    "00": 409,
    "01": 1649,
    "02": 2017,
    "03": 2298,
    "04": 2334,
    "05": 1671,
    "06": 2159,
    "07": 2773,
    "08": 3334,
    "09": 3629,
    "10": 3642,
    "11": 2790,
    "12": 2626,
    "13": 2408,
    "14": 2006,
    "15": 1379,
    "16": 1228,
    "17": 724,
    "18": 611,
    "19": 535,
    "20": 272,
    "21": 194,
    "22": 166,
    "23": 120
  },
  "by_month": {
    "2021-10": 503,
    "2021-11": 381,
    "2021-12": 1004,
    "2022-01": 1058,
    "2022-02": 443,
    "2022-03": 377,
    "2022-04": 760,
    "2022-05": 781,
    "2022-06": 1580,
    "2022-07": 487,
    "2022-08": 882,
    "2022-09": 1017,
    "2022-10": 861,
    "2022-11": 242,
    "2022-12": 457,
    "2023-01": 1115,
    "2023-02": 614,
    "2023-03": 383,
    "2023-04": 579,
    "2023-05": 493,
    "2023-06": 350,
    "2023-07": 743,
    "2023-08": 1038,
    "2023-09": 515,
    "2023-10": 1,
    "2023-11": 77,
    "2023-12": 1444,
    "2024-01": 1216,
    "2024-07": 11,
    "2024-08": 33,
    "2024-09": 110,
    "2024-10": 25,
    "2025-02": 347,
    "2025-03": 849,
    "2025-04": 835,
    "2025-05": 404,
    "2025-06": 121,
    "2025-07": 250,
    "2025-08": 791,
    "2025-09": 1370,
    "2025-10": 703,
    "2025-11": 800,
    "2025-12": 1210,
    "2026-01": 609,
    "2026-02": 1270,
    "2026-03": 421,
    "2026-04": 1058,
    "2026-05": 829,
    "2026-06": 2578,
    "2026-07": 1789,
    "2026-08": 1273,
    "2026-09": 984,
    "2026-10": 1722,
    "2026-11": 1131,
    "2026-12": 50
  }
}
{
  "Mon": {
    "bullet": 5831,
    "blitz": 893,
    "rapid": 166,
    "daily": 0,
    "-": 15
  },
  "Tue": {
    "bullet": 5026,
    "blitz": 694,
    "rapid": 104,
    "daily": 0,
    "-": 10
  },
  "Wed": {
    "bullet": 4801,
    "blitz": 827,
    "rapid": 35,
    "daily": 0,
    "-": 9
  },
  "Thu": {
    "bullet": 5603,
    "blitz": 1074,
    "rapid": 113,
    "daily": 0,
    "-": 14
  },
  "Fri": {
    "bullet": 4596,
    "blitz": 1206,
    "rapid": 174,
    "daily": 0,
    "-": 5
  },
  "Sat": {
    "bullet": 4069,
    "blitz": 1244,
    "rapid": 144,
    "daily": 0,
    "-": 10
  },
  "Sun": {
    "bullet": 3501,
    "blitz": 714,
    "rapid": 86,
    "daily": 3,
    "-": 7
  }
}
Daily rows: 400
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_streaks.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_streaks_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
println!(
    "{}: {} games over {} active days ({}% of {}-day span)",
    canonical,
    commas(total_games),
    commas(active_days),
    if span_days == 0 { 0.0 } else { active_days as f64 / span_days as f64 * 100.0 },
    commas(span_days),
);
if let Some((d, a, _)) = current {
    println!("Current streak: {} days{}", d, if a { " (alive)" } else { " (broken)" });
}
if let Some(l) = longest {
    println!("Longest streak: {} days ({} → {})", l.days, run_json(&l)["start"].as_str().unwrap_or(""), run_json(&l)["end"].as_str().unwrap_or(""));
}
if let Some((d, g)) = busiest {
    println!("Busiest day: {} ({} games)", fmt_date(d * 86400), commas(g));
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

println!("\n### {canonical} — Streaks\n");
let headline = md_table(
    &["Metric", "Value"],
    &[
        vec!["Games".into(), md_num(total_games)],
        vec!["Active days".into(), md_num(active_days)],
        vec!["Day-span coverage".into(), format!("{:.1}%", if span_days == 0 { 0.0 } else { active_days as f64 / span_days as f64 * 100.0 })],
        vec!["Games / active day".into(), jget(&volume, "games_per_active_day").to_string()],
        vec!["Current streak".into(), current.map(|(d, a, _)| format!("{}d{}", d, if a { " (alive)" } else { " (broken)" })).unwrap_or_else(|| "-".into())],
        vec!["Longest streak".into(), longest.map(|r| format!("{}d ({} → {})", r.days, run_json(&r)["start"].as_str().unwrap_or(""), run_json(&r)["end"].as_str().unwrap_or(""))).unwrap_or_else(|| "-".into())],
        vec!["Longest gap".into(), format!("{}d", jget(&streaks, "longest_gap_days"))],
        vec!["Busiest day".into(), busiest.map(|(d, g)| format!("{} ({} games)", fmt_date(d * 86400), md_num(g))).unwrap_or_else(|| "-".into())],
    ],
);
println!("{headline}");

let wd_rows: Vec<Vec<String>> = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    .iter()
    .map(|d| {
        vec![
            d.to_string(),
            jget(jget(&rhythm, "by_weekday"), d).as_i64().unwrap_or(0).to_string(),
        ]
    })
    .collect();
println!("\n### Games by weekday (UTC)\n");
println!("{}", md_table(&["Weekday", "Games"], &wd_rows));

if let Some(obj) = jget(&rhythm, "by_month").as_object() {
    let mut keys: Vec<&String> = obj.keys().collect();
    keys.sort();
    let rows: Vec<Vec<String>> = keys
        .iter()
        .map(|m| {
            vec![
                (*m).clone(),
                obj.get(m.as_str())
                    .and_then(|v| v.as_i64())
                    .map(|n| n.to_string())
                    .unwrap_or_else(|| "0".into()),
            ]
        })
        .collect();
    if !rows.is_empty() {
        println!("\n### Games by month (UTC)\n");
        println!("{}", md_table(&["Month", "Games"], &rows));
    }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
Active days: 1266
{
  "current": {
    "days": 24,
    "alive": true,
    "last_active": "2026-12-02"
  },
  "longest": {
    "start": "2026-03-27",
    "end": "2026-08-21",
    "days": 148
  },
  "longest_gap_days": 172,
  "longest_gap_after": "2024-01-25",
  "total_runs": 120
}
{
  "games": 40974,
  "rated": 40964,
  "casual": 10,
  "active_days": 1266,
  "span_days": 1877,
  "games_per_active_day": 32.4,
  "active_day_pct": 67.4,
  "busiest_day": {
    "date": "2025-09-02",
    "games": 218
  }
}
{
  "by_weekday": {
    "Mon": 6905,
    "Tue": 5834,
    "Wed": 5672,
    "Thu": 6804,
    "Fri": 5981,
    "Sat": 5467,
    "Sun": 4311
  },
  "by_hour_utc": {
    "00": 409,
    "01": 1649,
    "02": 2017,
    "03": 2298,
    "04": 2334,
    "05": 1671,
    "06": 2159,
    "07": 2773,
    "08": 3334,
    "09": 3629,
    "10": 3642,
    "11": 2790,
    "12": 2626,
    "13": 2408,
    "14": 2006,
    "15": 1379,
    "16": 1228,
    "17": 724,
    "18": 611,
    "19": 535,
    "20": 272,
    "21": 194,
    "22": 166,
    "23": 120
  },
  "by_month": {
    "2021-10": 503,
    "2021-11": 381,
    "2021-12": 1004,
    "2022-01": 1058,
    "2022-02": 443,
    "2022-03": 377,
    "2022-04": 760,
    "2022-05": 781,
    "2022-06": 1580,
    "2022-07": 487,
    "2022-08": 882,
    "2022-09": 1017,
    "2022-10": 861,
    "2022-11": 242,
    "2022-12": 457,
    "2023-01": 1115,
    "2023-02": 614,
    "2023-03": 383,
    "2023-04": 579,
    "2023-05": 493,
    "2023-06": 350,
    "2023-07": 743,
    "2023-08": 1038,
    "2023-09": 515,
    "2023-10": 1,
    "2023-11": 77,
    "2023-12": 1444,
    "2024-01": 1216,
    "2024-07": 11,
    "2024-08": 33,
    "2024-09": 110,
    "2024-10": 25,
    "2025-02": 347,
    "2025-03": 849,
    "2025-04": 835,
    "2025-05": 404,
    "2025-06": 121,
    "2025-07": 250,
    "2025-08": 791,
    "2025-09": 1370,
    "2025-10": 703,
    "2025-11": 800,
    "2025-12": 1210,
    "2026-01": 609,
    "2026-02": 1270,
    "2026-03": 421,
    "2026-04": 1058,
    "2026-05": 829,
    "2026-06": 2578,
    "2026-07": 1789,
    "2026-08": 1273,
    "2026-09": 984,
    "2026-10": 1722,
    "2026-11": 1131,
    "2026-12": 50
  }
}
{
  "Mon": {
    "bullet": 5831,
    "blitz": 893,
    "rapid": 166,
    "daily": 0,
    "-": 15
  },
  "Tue": {
    "bullet": 5026,
    "blitz": 694,
    "rapid": 104,
    "daily": 0,
    "-": 10
  },
  "Wed": {
    "bullet": 4801,
    "blitz": 827,
    "rapid": 35,
    "daily": 0,
    "-": 9
  },
  "Thu": {
    "bullet": 5603,
    "blitz": 1074,
    "rapid": 113,
    "daily": 0,
    "-": 14
  },
  "Fri": {
    "bullet": 4596,
    "blitz": 1206,
    "rapid": 174,
    "daily": 0,
    "-": 5
  },
  "Sat": {
    "bullet": 4069,
    "blitz": 1244,
    "rapid": 144,
    "daily": 0,
    "-": 10
  },
  "Sun": {
    "bullet": 3501,
    "blitz": 714,
    "rapid": 86,
    "daily": 3,
    "-": 7
  }
}
Daily rows: 400
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_streaks.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_streaks_summary.json
redeyesdarknessmetaldrago: 40,974 games over 1,266 active days (67.44805540756526% of 1,877-day span)
Current streak: 24 days (alive)
Longest streak: 148 days (2026-03-27 → 2026-08-21)
Busiest day: 2025-09-02 (218 games)

### redeyesdarknessmetaldrago — Streaks

| Metric | Value |
| --- | --- |
| Games | 40,974 |
| Active days | 1,266 |
| Day-span coverage | 67.4% |
| Games / active day | 32.4 |
| Current streak | 24d (alive) |
| Longest streak | 148d (2026-03-27 → 2026-08-21) |
| Longest gap | 172d |
| Busiest day | 2025-09-02 (218 games) |


### Games by weekday (UTC)

| Weekday | Games |
| --- | --- |
| Mon | 6905 |
| Tue | 5834 |
| Wed | 5672 |
| Thu | 6804 |
| Fri | 5981 |
| Sat | 5467 |
| Sun | 4311 |


### Games by month (UTC)

| Month | Games |
| --- | --- |
| 2021-10 | 503 |
| 2021-11 | 381 |
| 2021-12 | 1004 |
| 2022-01 | 1058 |
| 2022-02 | 443 |
| 2022-03 | 377 |
| 2022-04 | 760 |
| 2022-05 | 781 |
| 2022-06 | 1580 |
| 2022-07 | 487 |
| 2022-08 | 882 |
| 2022-09 | 1017 |
| 2022-10 | 861 |
| 2022-11 | 242 |
| 2022-12 | 457 |
| 2023-01 | 1115 |
| 2023-02 | 614 |
| 2023-03 | 383 |
| 2023-04 | 579 |
| 2023-05 | 493 |
| 2023-06 | 350 |
| 2023-07 | 743 |
| 2023-08 | 1038 |
| 2023-09 | 515 |
| 2023-10 | 1 |
| 2023-11 | 77 |
| 2023-12 | 1444 |
| 2024-01 | 1216 |
| 2024-07 | 11 |
| 2024-08 | 33 |
| 2024-09 | 110 |
| 2024-10 | 25 |
| 2025-02 | 347 |
| 2025-03 | 849 |
| 2025-04 | 835 |
| 2025-05 | 404 |
| 2025-06 | 121 |
| 2025-07 | 250 |
| 2025-08 | 791 |
| 2025-09 | 1370 |
| 2025-10 | 703 |
| 2025-11 | 800 |
| 2025-12 | 1210 |
| 2026-01 | 609 |
| 2026-02 | 1270 |
| 2026-03 | 421 |
| 2026-04 | 1058 |
| 2026-05 | 829 |
| 2026-06 | 2578 |
| 2026-07 | 1789 |
| 2026-08 | 1273 |
| 2026-09 | 984 |
| 2026-10 | 1722 |
| 2026-11 | 1131 |
| 2026-12 | 50 |
```

## How it works

- `GET /player/{user}/games/archives` lists monthly archives; each archive's
  `games` JSON is scanned in parallel (`MAX_WORKERS = 8`) keeping only
  `end_time`, `time_control` and `rated` per game.
- Games are bucketed by UTC day (`ts.div_euclid(86400)`); sorted day keys drive
  run detection for streaks and gap analysis.
- Weekday uses the days-since-epoch modulo (1970-01-01 was Thursday); hour
  buckets are UTC; month keys are `YYYY-MM`.
- Payloads: `data/<user>_streaks.json` (full report incl. per-day rows for the
  most recent 400 active days) and `data/<user>_streaks_summary.json`
  (aggregates only).

Honest gaps: only games played on chess.com appear — puzzles, lessons and games
elsewhere are invisible, so streaks measure recorded-game days, not real-world
playing days. All times are UTC; a player's local evening may split across two
UTC days.
