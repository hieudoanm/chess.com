---
title: 'chess.com Journey (Rust Version)'
description:
  'A rating journey — peaks, drawdowns, volatility and milestones per time
  control — reconstructed from rating snapshots in the public game archives.'
author: 'hieudoan'
date: '2026-12-01'
order: 9
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'journey']
---

# chess.com Journey

Every game on chess.com records the player's rating _after_ the game — a free
time series hiding in the public archives. This notebook reconstructs the rating
journey per time control:

- **Peaks and troughs** — best-ever rating, current rating, and the largest
  drawdown (peak → subsequent trough) per time class.
- **Volatility** — average absolute rating swing per game, biggest single-game
  gain and loss.
- **Milestones** — the first date each time class crossed fixed rating
  thresholds (1200/1500/1800/2000/2200).
- **Trajectory** — start vs end rating, games played, and the span over which
  the climb happened.
- **Cross-class view** — which time control peaked highest and when.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: rating snapshots exist only for _rated_ games and only at game
granularity — there is no intra-day path, and unrated/casual games leave gaps in
the series. The `rating` field is per-time-control, so a rapid game's rating
says nothing about the bullet pool; the analysis never mixes classes.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `MAX_WORKERS` bounds the parallel archive fetches;
`MILESTONES` lists the rating thresholds for first-crossing detection;
`DATA_DIR` is where payloads are written.

Helpers match the other chess.com notebooks: `jget`/`jstr`/`ji64` typed JSON
accessors, `civil_from_days`/`ymd_hms`/`iso_now` date math without chrono,
`pyround` banker's rounding, `r1` score rounding, `commas` thousands formatting,
`get_json`/`get_json_opt` the GET wrappers, and `fmt_date` epoch → `YYYY-MM-DD`.

```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const MAX_WORKERS: usize = 8;
const MILESTONES: [i64; 5] = [1200, 1500, 1800, 2000, 2200];
let data_dir = std::env::current_dir().unwrap().join("data");
std::fs::create_dir_all(&data_dir).unwrap();

const CLASSES: [&str; 5] = ["bullet", "blitz", "rapid", "daily", "-"];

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

The GET wrappers centralise the User-Agent chess.com requires; `fmt_date`
renders epoch seconds; `speed_of` buckets `base+increment` — though the
archive's own `time_class` field is preferred where present, with `speed_of` as
the fallback.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-journey-notebook/0.1")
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

### `split_class`

Stats keys look like `chess_bullet` or `chess960_daily` — variant prefix + speed
suffix. `split_class` returns `(variant, speed)` so the current-ratings map only
keeps standard `chess_*` sections.

```rust
fn split_class(key: &str) -> (String, String) {
    for suffix in ["_daily", "_rapid", "_blitz", "_bullet", "_standard"] {
        if let Some(v) = key.strip_suffix(suffix) {
            return (v.to_string(), suffix[1..].to_string());
        }
    }
    (key.to_string(), "-".to_string())
}
```

## Fetch the profile and archive list

`GET /player/{user}` resolves the canonical username; `GET /player/{user}/stats`
supplies the _current_ per-class ratings to anchor the journey's end point;
`GET /player/{user}/games/archives` lists the monthly archives.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = profile
    .get("username")
    .and_then(|v| v.as_str())
    .unwrap_or(USER)
    .to_string();
println!("Player: {} ({})", canonical, jstr(&profile, "name"));

let stats = get_json(&format!("{BASE}/player/{canonical}/stats"));
let current_ratings: HashMap<String, i64> = stats
    .as_object()
    .map(|o| {
        o.iter()
            .filter_map(|(k, sec)| {
                let rating = jget(jget(sec, "last"), "rating").as_i64()?;
                if rating == 0 {
                    return None;
                }
                let (variant, speed) = split_class(k);
                if variant == "chess" {
                    Some((speed, rating))
                } else {
                    None
                }
            })
            .collect()
    })
    .unwrap_or_default();
println!("Current ratings: {:?}", current_ratings);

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
Current ratings: {"bullet": 2126, "daily": 1273, "rapid": 2006, "blitz": 2046}
Archives to scan: 55
```

## Scan archives into rating points

`scan_archive` keeps `(end_time, time_class, rating)` for games involving `USER`
where `rating` is present — unrated games contribute nothing to a rating series.
The class comes from the game's own `time_class` field, falling back to
`speed_of(time_control)`. `par_map` fetches archives in parallel; points are
sorted by time and grouped per class.

```rust
#[derive(Clone, Copy)]
struct Point {
    ts: i64,
    class: &'static str,
    rating: i64,
}

fn class_of(g: &serde_json::Value) -> &'static str {
    let tc = jstr(g, "time_class");
    match tc {
        "bullet" | "blitz" | "rapid" | "daily" => match tc {
            "bullet" => "bullet",
            "blitz" => "blitz",
            "rapid" => "rapid",
            _ => "daily",
        },
        _ => speed_of(jstr(g, "time_control")),
    }
}

fn scan_archive(url: &str, user_lower: &str) -> Vec<Point> {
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
        let (me, _opp) = if wuser { (white, black) } else { (black, white) };
        if let Some(rating) = ji64(me, "rating") {
            if rating > 0 {
                found.push(Point {
                    ts: ji64(g, "end_time").unwrap_or(0),
                    class: class_of(g),
                    rating,
                });
            }
        }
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
Current ratings: {"daily": 1273, "bullet": 2126, "blitz": 2046, "rapid": 2006}
Archives to scan: 55
```

## Group points per time class

Collect all points, sort by time, and split into per-class series. Each series
keeps only _changes_ would lose the drawdown path — so the full `(ts, rating)`
sequence is retained for peak/trough analysis. Duplicate timestamps (same-second
games) keep their order via a stable sort on `(ts, rating)`.

```rust
let user_lower = canonical.to_lowercase();
let chunks = par_map(&archives, MAX_WORKERS, |url| scan_archive(url, &user_lower));
let mut points: Vec<Point> = Vec::new();
for chunk in chunks {
    points.extend(chunk);
}
points.sort_by(|a, b| a.ts.cmp(&b.ts).then_with(|| a.rating.cmp(&b.rating)));
println!("Rating points: {}", points.len());

let mut series: HashMap<&'static str, Vec<Point>> = HashMap::new();
for p in points {
    series.entry(p.class).or_default().push(p);
}
for cls in CLASSES {
    println!("  {}: {} points", cls, series.get(cls).map(|v| v.len()).unwrap_or(0));
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Current ratings: {"daily": 1273, "blitz": 2046, "rapid": 2006, "bullet": 2126}
Archives to scan: 55
Rating points: 40974
  bullet: 33427 points
  blitz: 6652 points
  rapid: 825 points
  daily: 70 points
  -: 0 points
```

## Per-class journey stats

For each time class compute: games with ratings, first/last rating and dates,
peak rating and its date, the maximum drawdown (highest peak before the lowest
subsequent trough), average absolute per-game swing, biggest single-game
gain/loss, and milestone first-crossings.

```rust
struct ClassStats {
    class: &'static str,
    points: usize,
    first_rating: i64,
    first_date: String,
    last_rating: i64,
    last_date: String,
    peak_rating: i64,
    peak_date: String,
    max_drawdown: i64,
    drawdown_from: i64,
    drawdown_to: i64,
    drawdown_peak_date: String,
    drawdown_trough_date: String,
    avg_abs_delta: f64,
    best_gain: i64,
    best_gain_date: String,
    worst_loss: i64,
    worst_loss_date: String,
    milestones: Vec<(i64, String)>,
    current_rating: i64,
    current_vs_peak: i64,
}

fn class_stats(cls: &'static str, pts: &[Point], current: i64) -> Option<ClassStats> {
    if pts.is_empty() {
        return None;
    }
    let first = pts[0];
    let last = pts[pts.len() - 1];

    // peak + running drawdown: track highest rating seen; whenever the
    // series dips below it, the drawdown is peak - current low.
    let mut peak = first.rating;
    let mut peak_ts = first.ts;
    let mut max_dd = 0i64;
    let mut dd_from = first.rating;
    let mut dd_to = first.rating;
    let mut dd_peak_ts = first.ts;
    let mut dd_trough_ts = first.ts;
    for p in pts {
        if p.rating > peak {
            peak = p.rating;
            peak_ts = p.ts;
        }
        let dd = peak - p.rating;
        if dd > max_dd {
            max_dd = dd;
            dd_from = peak;
            dd_to = p.rating;
            dd_peak_ts = peak_ts;
            dd_trough_ts = p.ts;
        }
    }
    // peak overall (may differ from drawdown peak bookkeeping above)
    let overall_peak = pts.iter().map(|p| p.rating).max().unwrap();
    let peak_date = pts.iter().filter(|p| p.rating == overall_peak).map(|p| p.ts).min().unwrap();

    // deltas between consecutive points
    let mut deltas: Vec<i64> = Vec::new();
    let mut best_gain = (0i64, 0i64);
    let mut worst_loss = (0i64, 0i64);
    for w in pts.windows(2) {
        let d = w[1].rating - w[0].rating;
        deltas.push(d.abs());
        if d > best_gain.0 {
            best_gain = (d, w[1].ts);
        }
        if -d > worst_loss.0 {
            worst_loss = (-d, w[1].ts);
        }
    }
    let avg_abs = if deltas.is_empty() { 0.0 } else {
        deltas.iter().sum::<i64>() as f64 / deltas.len() as f64
    };

    // milestones: first ts where rating >= threshold
    let mut milestones: Vec<(i64, String)> = Vec::new();
    for &m in &MILESTONES {
        if let Some(p) = pts.iter().find(|p| p.rating >= m) {
            milestones.push((m, fmt_date(p.ts)));
        }
    }

    Some(ClassStats {
        class: cls,
        points: pts.len(),
        first_rating: first.rating,
        first_date: fmt_date(first.ts),
        last_rating: last.rating,
        last_date: fmt_date(last.ts),
        peak_rating: overall_peak,
        peak_date: fmt_date(peak_date),
        max_drawdown: max_dd,
        drawdown_from: dd_from,
        drawdown_to: dd_to,
        drawdown_peak_date: fmt_date(dd_peak_ts),
        drawdown_trough_date: fmt_date(dd_trough_ts),
        avg_abs_delta: r1(avg_abs),
        best_gain: best_gain.0,
        best_gain_date: fmt_date(best_gain.1),
        worst_loss: worst_loss.0,
        worst_loss_date: fmt_date(worst_loss.1),
        milestones,
        current_rating: current,
        current_vs_peak: current - overall_peak,
    })
}

let mut all_stats: Vec<ClassStats> = CLASSES
    .iter()
    .filter_map(|&cls| {
        class_stats(cls, series.get(cls).map(|v| v.as_slice()).unwrap_or(&[]),
                    current_ratings.get(cls).copied().unwrap_or(0))
    })
    .collect();
// sort by games desc for readability
all_stats.sort_by(|a, b| b.points.cmp(&a.points));
println!("Classes with data: {}", all_stats.len());
for s in &all_stats {
    println!("  {}: {} pts, peak {}, last {}", s.class, s.points, s.peak_rating, s.last_rating);
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Current ratings: {"daily": 1273, "rapid": 2006, "bullet": 2126, "blitz": 2046}
Archives to scan: 55
Rating points: 40974
  bullet: 33427 points
  blitz: 6652 points
  rapid: 825 points
  daily: 70 points
  -: 0 points
Classes with data: 4
  bullet: 33427 pts, peak 2336, last 2126
  blitz: 6652 pts, peak 2201, last 2046
  rapid: 825 pts, peak 2071, last 2006
  daily: 70 pts, peak 1309, last 1273
```

## Journey table

`journey_table` serialises each class's stats — the payload a mini-app would
chart: peak/trough/drawdown fields, volatility, gains and losses, milestones,
and the current-vs-peak gap.

```rust
let journey_table: Vec<serde_json::Value> = all_stats
    .iter()
    .map(|s| {
        json!({
            "class": s.class,
            "points": s.points,
            "first_rating": s.first_rating,
            "first_date": s.first_date.as_str(),
            "last_rating": s.last_rating,
            "last_date": s.last_date.as_str(),
            "peak_rating": s.peak_rating,
            "peak_date": s.peak_date.as_str(),
            "max_drawdown": s.max_drawdown,
            "drawdown": {
                "from": s.drawdown_from,
                "to": s.drawdown_to,
                "peak_date": s.drawdown_peak_date.as_str(),
                "trough_date": s.drawdown_trough_date.as_str(),
            },
            "avg_abs_delta": s.avg_abs_delta,
            "best_gain": s.best_gain,
            "best_gain_date": s.best_gain_date.as_str(),
            "worst_loss": s.worst_loss,
            "worst_loss_date": s.worst_loss_date.as_str(),
            "milestones": s.milestones.iter().map(|(m, d)| json!({"rating": m, "date": d})).collect::<Vec<_>>(),
            "current_rating": s.current_rating,
            "current_vs_peak": s.current_vs_peak,
        })
    })
    .collect();
println!("{}", serde_json::to_string_pretty(&journey_table).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Current ratings: {"blitz": 2046, "bullet": 2126, "daily": 1273, "rapid": 2006}
Archives to scan: 55
Rating points: 40974
  bullet: 33427 points
  blitz: 6652 points
  rapid: 825 points
  daily: 70 points
  -: 0 points
Classes with data: 4
  bullet: 33427 pts, peak 2336, last 2126
  blitz: 6652 pts, peak 2201, last 2046
  rapid: 825 pts, peak 2071, last 2006
  daily: 70 pts, peak 1309, last 1273
[
  {
    "class": "bullet",
    "points": 33427,
    "first_rating": 524,
    "first_date": "2021-10-13",
    "last_rating": 2126,
    "last_date": "2026-12-02",
    "peak_rating": 2336,
    "peak_date": "2026-10-03",
    "max_drawdown": 375,
    "drawdown": {
      "from": 2336,
      "to": 1961,
      "peak_date": "2026-10-03",
      "trough_date": "2026-10-22"
    },
    "avg_abs_delta": 7.4,
    "best_gain": 312,
    "best_gain_date": "2022-08-25",
    "worst_loss": 303,
    "worst_loss_date": "2022-08-24",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-13"
      },
      {
        "rating": 1500,
        "date": "2021-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-04"
      },
      {
        "rating": 2000,
        "date": "2024-01-23"
      },
      {
        "rating": 2200,
        "date": "2026-02-12"
      }
    ],
    "current_rating": 2126,
    "current_vs_peak": -210
  },
  {
    "class": "blitz",
    "points": 6652,
    "first_rating": 553,
    "first_date": "2021-10-14",
    "last_rating": 2046,
    "last_date": "2026-10-12",
    "peak_rating": 2201,
    "peak_date": "2025-12-31",
    "max_drawdown": 557,
    "drawdown": {
      "from": 2116,
      "to": 1559,
      "peak_date": "2025-02-26",
      "trough_date": "2025-03-19"
    },
    "avg_abs_delta": 8.2,
    "best_gain": 547,
    "best_gain_date": "2025-03-19",
    "worst_loss": 538,
    "worst_loss_date": "2025-03-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-14"
      },
      {
        "rating": 1500,
        "date": "2021-10-14"
      },
      {
        "rating": 1800,
        "date": "2022-09-12"
      },
      {
        "rating": 2000,
        "date": "2023-04-14"
      },
      {
        "rating": 2200,
        "date": "2025-12-31"
      }
    ],
    "current_rating": 2046,
    "current_vs_peak": -155
  },
  {
    "class": "rapid",
    "points": 825,
    "first_rating": 577,
    "first_date": "2021-10-18",
    "last_rating": 2006,
    "last_date": "2026-11-01",
    "peak_rating": 2071,
    "peak_date": "2025-05-19",
    "max_drawdown": 125,
    "drawdown": {
      "from": 1909,
      "to": 1784,
      "peak_date": "2023-03-20",
      "trough_date": "2023-03-26"
    },
    "avg_abs_delta": 8.6,
    "best_gain": 112,
    "best_gain_date": "2021-10-18",
    "worst_loss": 75,
    "worst_loss_date": "2021-10-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-06"
      },
      {
        "rating": 1500,
        "date": "2022-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-18"
      },
      {
        "rating": 2000,
        "date": "2025-02-07"
      }
    ],
    "current_rating": 2006,
    "current_vs_peak": -65
  },
  {
    "class": "daily",
    "points": 70,
    "first_rating": 400,
    "first_date": "2022-01-02",
    "last_rating": 1273,
    "last_date": "2023-07-31",
    "peak_rating": 1309,
    "peak_date": "2023-03-10",
    "max_drawdown": 636,
    "drawdown": {
      "from": 1309,
      "to": 673,
      "peak_date": "2023-03-10",
      "trough_date": "2023-05-06"
    },
    "avg_abs_delta": 61.7,
    "best_gain": 599,
    "best_gain_date": "2023-04-05",
    "worst_loss": 599,
    "worst_loss_date": "2023-04-03",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-20"
      }
    ],
    "current_rating": 1273,
    "current_vs_peak": -36
  }
]
```

## Cross-class summary

`summary` picks the headline numbers: highest peak across classes, the deepest
drawdown, the most volatile class, total rated games, and the milestone board
(first crossing per threshold across all classes).

```rust
let highest_peak = all_stats.iter().max_by_key(|s| s.peak_rating);
let deepest_dd = all_stats.iter().max_by_key(|s| s.max_drawdown);
let most_volatile = all_stats.iter()
    .max_by(|a, b| a.avg_abs_delta.partial_cmp(&b.avg_abs_delta).unwrap());
let total_points: usize = all_stats.iter().map(|s| s.points).sum();

let mut milestone_board: Vec<serde_json::Value> = Vec::new();
for &m in &MILESTONES {
    let mut first: Option<(&str, String)> = None;
    for s in &all_stats {
        for (mr, d) in &s.milestones {
            if *mr == m {
                let better = match &first {
                    None => true,
                    Some((_, fd)) => d < fd,
                };
                if better {
                    first = Some((s.class, d.clone()));
                }
            }
        }
    }
    let (fc, fd) = first.map(|(c, d)| (Some(c), Some(d))).unwrap_or((None, None));
    milestone_board.push(json!({
        "rating": m,
        "first_class": fc,
        "first_date": fd,
    }));
}

let summary = json!({
    "player": canonical.as_str(),
    "classes": all_stats.len(),
    "rated_points": total_points,
    "highest_peak": highest_peak.map(|s| json!({"class": s.class, "rating": s.peak_rating, "date": s.peak_date.as_str()})),
    "deepest_drawdown": deepest_dd.map(|s| json!({"class": s.class, "points": s.max_drawdown, "from": s.drawdown_from, "to": s.drawdown_to})),
    "most_volatile": most_volatile.map(|s| json!({"class": s.class, "avg_abs_delta": s.avg_abs_delta})),
    "milestones": milestone_board,
    "generated": iso_now(),
});
println!("{}", serde_json::to_string_pretty(&summary).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Current ratings: {"bullet": 2126, "daily": 1273, "rapid": 2006, "blitz": 2046}
Archives to scan: 55
Rating points: 40974
  bullet: 33427 points
  blitz: 6652 points
  rapid: 825 points
  daily: 70 points
  -: 0 points
Classes with data: 4
  bullet: 33427 pts, peak 2336, last 2126
  blitz: 6652 pts, peak 2201, last 2046
  rapid: 825 pts, peak 2071, last 2006
  daily: 70 pts, peak 1309, last 1273
[
  {
    "class": "bullet",
    "points": 33427,
    "first_rating": 524,
    "first_date": "2021-10-13",
    "last_rating": 2126,
    "last_date": "2026-12-02",
    "peak_rating": 2336,
    "peak_date": "2026-10-03",
    "max_drawdown": 375,
    "drawdown": {
      "from": 2336,
      "to": 1961,
      "peak_date": "2026-10-03",
      "trough_date": "2026-10-22"
    },
    "avg_abs_delta": 7.4,
    "best_gain": 312,
    "best_gain_date": "2022-08-25",
    "worst_loss": 303,
    "worst_loss_date": "2022-08-24",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-13"
      },
      {
        "rating": 1500,
        "date": "2021-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-04"
      },
      {
        "rating": 2000,
        "date": "2024-01-23"
      },
      {
        "rating": 2200,
        "date": "2026-02-12"
      }
    ],
    "current_rating": 2126,
    "current_vs_peak": -210
  },
  {
    "class": "blitz",
    "points": 6652,
    "first_rating": 553,
    "first_date": "2021-10-14",
    "last_rating": 2046,
    "last_date": "2026-10-12",
    "peak_rating": 2201,
    "peak_date": "2025-12-31",
    "max_drawdown": 557,
    "drawdown": {
      "from": 2116,
      "to": 1559,
      "peak_date": "2025-02-26",
      "trough_date": "2025-03-19"
    },
    "avg_abs_delta": 8.2,
    "best_gain": 547,
    "best_gain_date": "2025-03-19",
    "worst_loss": 538,
    "worst_loss_date": "2025-03-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-14"
      },
      {
        "rating": 1500,
        "date": "2021-10-14"
      },
      {
        "rating": 1800,
        "date": "2022-09-12"
      },
      {
        "rating": 2000,
        "date": "2023-04-14"
      },
      {
        "rating": 2200,
        "date": "2025-12-31"
      }
    ],
    "current_rating": 2046,
    "current_vs_peak": -155
  },
  {
    "class": "rapid",
    "points": 825,
    "first_rating": 577,
    "first_date": "2021-10-18",
    "last_rating": 2006,
    "last_date": "2026-11-01",
    "peak_rating": 2071,
    "peak_date": "2025-05-19",
    "max_drawdown": 125,
    "drawdown": {
      "from": 1909,
      "to": 1784,
      "peak_date": "2023-03-20",
      "trough_date": "2023-03-26"
    },
    "avg_abs_delta": 8.6,
    "best_gain": 112,
    "best_gain_date": "2021-10-18",
    "worst_loss": 75,
    "worst_loss_date": "2021-10-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-06"
      },
      {
        "rating": 1500,
        "date": "2022-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-18"
      },
      {
        "rating": 2000,
        "date": "2025-02-07"
      }
    ],
    "current_rating": 2006,
    "current_vs_peak": -65
  },
  {
    "class": "daily",
    "points": 70,
    "first_rating": 400,
    "first_date": "2022-01-02",
    "last_rating": 1273,
    "last_date": "2023-07-31",
    "peak_rating": 1309,
    "peak_date": "2023-03-10",
    "max_drawdown": 636,
    "drawdown": {
      "from": 1309,
      "to": 673,
      "peak_date": "2023-03-10",
      "trough_date": "2023-05-06"
    },
    "avg_abs_delta": 61.7,
    "best_gain": 599,
    "best_gain_date": "2023-04-05",
    "worst_loss": 599,
    "worst_loss_date": "2023-04-03",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-20"
      }
    ],
    "current_rating": 1273,
    "current_vs_peak": -36
  }
]
{
  "player": "redeyesdarknessmetaldrago",
  "classes": 4,
  "rated_points": 40974,
  "highest_peak": {
    "class": "bullet",
    "rating": 2336,
    "date": "2026-10-03"
  },
  "deepest_drawdown": {
    "class": "daily",
    "points": 636,
    "from": 1309,
    "to": 673
  },
  "most_volatile": {
    "class": "daily",
    "avg_abs_delta": 61.7
  },
  "milestones": [
    {
      "rating": 1200,
      "first_class": "bullet",
      "first_date": "2021-10-13"
    },
    {
      "rating": 1500,
      "first_class": "blitz",
      "first_date": "2021-10-14"
    },
    {
      "rating": 1800,
      "first_class": "blitz",
      "first_date": "2022-09-12"
    },
    {
      "rating": 2000,
      "first_class": "blitz",
      "first_date": "2023-04-14"
    },
    {
      "rating": 2200,
      "first_class": "blitz",
      "first_date": "2025-12-31"
    }
  ],
  "generated": "2026-12-03T01:24:23+00:00"
}
```

## Rating series for charting

`series_out` downsamples each class's `(ts, rating)` series to at most
`MAX_POINTS` evenly-spaced points — enough to draw a sparkline without shipping
hundreds of thousands of rows. Full series stay in memory for the stats above;
only the decimated version hits the payload.

```rust
const MAX_POINTS: usize = 200;
let mut series_out = serde_json::Map::new();
for cls in CLASSES {
    if let Some(pts) = series.get(cls) {
        if pts.is_empty() {
            continue;
        }
        let step = (pts.len() / MAX_POINTS).max(1);
        let mut rows: Vec<serde_json::Value> = Vec::new();
        for (i, p) in pts.iter().enumerate() {
            if i % step == 0 || i == pts.len() - 1 {
                rows.push(json!({"t": p.ts, "rating": p.rating}));
            }
        }
        series_out.insert(cls.to_string(), serde_json::Value::Array(rows));
    }
}
println!("Series classes: {}", series_out.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Current ratings: {"blitz": 2046, "rapid": 2006, "bullet": 2126, "daily": 1273}
Archives to scan: 55
Rating points: 40974
  bullet: 33427 points
  blitz: 6652 points
  rapid: 825 points
  daily: 70 points
  -: 0 points
Classes with data: 4
  bullet: 33427 pts, peak 2336, last 2126
  blitz: 6652 pts, peak 2201, last 2046
  rapid: 825 pts, peak 2071, last 2006
  daily: 70 pts, peak 1309, last 1273
[
  {
    "class": "bullet",
    "points": 33427,
    "first_rating": 524,
    "first_date": "2021-10-13",
    "last_rating": 2126,
    "last_date": "2026-12-02",
    "peak_rating": 2336,
    "peak_date": "2026-10-03",
    "max_drawdown": 375,
    "drawdown": {
      "from": 2336,
      "to": 1961,
      "peak_date": "2026-10-03",
      "trough_date": "2026-10-22"
    },
    "avg_abs_delta": 7.4,
    "best_gain": 312,
    "best_gain_date": "2022-08-25",
    "worst_loss": 303,
    "worst_loss_date": "2022-08-24",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-13"
      },
      {
        "rating": 1500,
        "date": "2021-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-04"
      },
      {
        "rating": 2000,
        "date": "2024-01-23"
      },
      {
        "rating": 2200,
        "date": "2026-02-12"
      }
    ],
    "current_rating": 2126,
    "current_vs_peak": -210
  },
  {
    "class": "blitz",
    "points": 6652,
    "first_rating": 553,
    "first_date": "2021-10-14",
    "last_rating": 2046,
    "last_date": "2026-10-12",
    "peak_rating": 2201,
    "peak_date": "2025-12-31",
    "max_drawdown": 557,
    "drawdown": {
      "from": 2116,
      "to": 1559,
      "peak_date": "2025-02-26",
      "trough_date": "2025-03-19"
    },
    "avg_abs_delta": 8.2,
    "best_gain": 547,
    "best_gain_date": "2025-03-19",
    "worst_loss": 538,
    "worst_loss_date": "2025-03-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-14"
      },
      {
        "rating": 1500,
        "date": "2021-10-14"
      },
      {
        "rating": 1800,
        "date": "2022-09-12"
      },
      {
        "rating": 2000,
        "date": "2023-04-14"
      },
      {
        "rating": 2200,
        "date": "2025-12-31"
      }
    ],
    "current_rating": 2046,
    "current_vs_peak": -155
  },
  {
    "class": "rapid",
    "points": 825,
    "first_rating": 577,
    "first_date": "2021-10-18",
    "last_rating": 2006,
    "last_date": "2026-11-01",
    "peak_rating": 2071,
    "peak_date": "2025-05-19",
    "max_drawdown": 125,
    "drawdown": {
      "from": 1909,
      "to": 1784,
      "peak_date": "2023-03-20",
      "trough_date": "2023-03-26"
    },
    "avg_abs_delta": 8.6,
    "best_gain": 112,
    "best_gain_date": "2021-10-18",
    "worst_loss": 75,
    "worst_loss_date": "2021-10-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-06"
      },
      {
        "rating": 1500,
        "date": "2022-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-18"
      },
      {
        "rating": 2000,
        "date": "2025-02-07"
      }
    ],
    "current_rating": 2006,
    "current_vs_peak": -65
  },
  {
    "class": "daily",
    "points": 70,
    "first_rating": 400,
    "first_date": "2022-01-02",
    "last_rating": 1273,
    "last_date": "2023-07-31",
    "peak_rating": 1309,
    "peak_date": "2023-03-10",
    "max_drawdown": 636,
    "drawdown": {
      "from": 1309,
      "to": 673,
      "peak_date": "2023-03-10",
      "trough_date": "2023-05-06"
    },
    "avg_abs_delta": 61.7,
    "best_gain": 599,
    "best_gain_date": "2023-04-05",
    "worst_loss": 599,
    "worst_loss_date": "2023-04-03",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-20"
      }
    ],
    "current_rating": 1273,
    "current_vs_peak": -36
  }
]
{
  "player": "redeyesdarknessmetaldrago",
  "classes": 4,
  "rated_points": 40974,
  "highest_peak": {
    "class": "bullet",
    "rating": 2336,
    "date": "2026-10-03"
  },
  "deepest_drawdown": {
    "class": "daily",
    "points": 636,
    "from": 1309,
    "to": 673
  },
  "most_volatile": {
    "class": "daily",
    "avg_abs_delta": 61.7
  },
  "milestones": [
    {
      "rating": 1200,
      "first_class": "bullet",
      "first_date": "2021-10-13"
    },
    {
      "rating": 1500,
      "first_class": "blitz",
      "first_date": "2021-10-14"
    },
    {
      "rating": 1800,
      "first_class": "blitz",
      "first_date": "2022-09-12"
    },
    {
      "rating": 2000,
      "first_class": "blitz",
      "first_date": "2023-04-14"
    },
    {
      "rating": 2200,
      "first_class": "blitz",
      "first_date": "2025-12-31"
    }
  ],
  "generated": "2026-12-03T01:24:33+00:00"
}
Series classes: 4
```

## Write the payloads

Two JSON files under `data/`: `{user}_journey.json` is the full report —
per-class stats table, cross-class summary, decimated rating series and the
milestone board — while `{user}_journey_summary.json` is the slim aggregate a
static mini-app would consume.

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
    "journey": journey_table,
    "series": series_out,
    "current_ratings": current_ratings,
    "archives_scanned": archives.len(),
});

let out = data_dir.join(format!("{slug}_journey.json"));
std::fs::write(&out, serde_json::to_string_pretty(&payload).unwrap() + "
").unwrap();
println!("{}", out.display());

let slim = json!({
    "player": canonical.as_str(),
    "summary": jget(&payload, "summary"),
    "journey": jget(&payload, "journey"),
});
let out2 = data_dir.join(format!("{slug}_journey_summary.json"));
std::fs::write(&out2, serde_json::to_string_pretty(&slim).unwrap() + "
").unwrap();
println!("{}", out2.display());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Current ratings: {"blitz": 2046, "daily": 1273, "bullet": 2126, "rapid": 2006}
Archives to scan: 55
Rating points: 40974
  bullet: 33427 points
  blitz: 6652 points
  rapid: 825 points
  daily: 70 points
  -: 0 points
Classes with data: 4
  bullet: 33427 pts, peak 2336, last 2126
  blitz: 6652 pts, peak 2201, last 2046
  rapid: 825 pts, peak 2071, last 2006
  daily: 70 pts, peak 1309, last 1273
[
  {
    "class": "bullet",
    "points": 33427,
    "first_rating": 524,
    "first_date": "2021-10-13",
    "last_rating": 2126,
    "last_date": "2026-12-02",
    "peak_rating": 2336,
    "peak_date": "2026-10-03",
    "max_drawdown": 375,
    "drawdown": {
      "from": 2336,
      "to": 1961,
      "peak_date": "2026-10-03",
      "trough_date": "2026-10-22"
    },
    "avg_abs_delta": 7.4,
    "best_gain": 312,
    "best_gain_date": "2022-08-25",
    "worst_loss": 303,
    "worst_loss_date": "2022-08-24",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-13"
      },
      {
        "rating": 1500,
        "date": "2021-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-04"
      },
      {
        "rating": 2000,
        "date": "2024-01-23"
      },
      {
        "rating": 2200,
        "date": "2026-02-12"
      }
    ],
    "current_rating": 2126,
    "current_vs_peak": -210
  },
  {
    "class": "blitz",
    "points": 6652,
    "first_rating": 553,
    "first_date": "2021-10-14",
    "last_rating": 2046,
    "last_date": "2026-10-12",
    "peak_rating": 2201,
    "peak_date": "2025-12-31",
    "max_drawdown": 557,
    "drawdown": {
      "from": 2116,
      "to": 1559,
      "peak_date": "2025-02-26",
      "trough_date": "2025-03-19"
    },
    "avg_abs_delta": 8.2,
    "best_gain": 547,
    "best_gain_date": "2025-03-19",
    "worst_loss": 538,
    "worst_loss_date": "2025-03-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-14"
      },
      {
        "rating": 1500,
        "date": "2021-10-14"
      },
      {
        "rating": 1800,
        "date": "2022-09-12"
      },
      {
        "rating": 2000,
        "date": "2023-04-14"
      },
      {
        "rating": 2200,
        "date": "2025-12-31"
      }
    ],
    "current_rating": 2046,
    "current_vs_peak": -155
  },
  {
    "class": "rapid",
    "points": 825,
    "first_rating": 577,
    "first_date": "2021-10-18",
    "last_rating": 2006,
    "last_date": "2026-11-01",
    "peak_rating": 2071,
    "peak_date": "2025-05-19",
    "max_drawdown": 125,
    "drawdown": {
      "from": 1909,
      "to": 1784,
      "peak_date": "2023-03-20",
      "trough_date": "2023-03-26"
    },
    "avg_abs_delta": 8.6,
    "best_gain": 112,
    "best_gain_date": "2021-10-18",
    "worst_loss": 75,
    "worst_loss_date": "2021-10-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-06"
      },
      {
        "rating": 1500,
        "date": "2022-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-18"
      },
      {
        "rating": 2000,
        "date": "2025-02-07"
      }
    ],
    "current_rating": 2006,
    "current_vs_peak": -65
  },
  {
    "class": "daily",
    "points": 70,
    "first_rating": 400,
    "first_date": "2022-01-02",
    "last_rating": 1273,
    "last_date": "2023-07-31",
    "peak_rating": 1309,
    "peak_date": "2023-03-10",
    "max_drawdown": 636,
    "drawdown": {
      "from": 1309,
      "to": 673,
      "peak_date": "2023-03-10",
      "trough_date": "2023-05-06"
    },
    "avg_abs_delta": 61.7,
    "best_gain": 599,
    "best_gain_date": "2023-04-05",
    "worst_loss": 599,
    "worst_loss_date": "2023-04-03",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-20"
      }
    ],
    "current_rating": 1273,
    "current_vs_peak": -36
  }
]
{
  "player": "redeyesdarknessmetaldrago",
  "classes": 4,
  "rated_points": 40974,
  "highest_peak": {
    "class": "bullet",
    "rating": 2336,
    "date": "2026-10-03"
  },
  "deepest_drawdown": {
    "class": "daily",
    "points": 636,
    "from": 1309,
    "to": 673
  },
  "most_volatile": {
    "class": "daily",
    "avg_abs_delta": 61.7
  },
  "milestones": [
    {
      "rating": 1200,
      "first_class": "bullet",
      "first_date": "2021-10-13"
    },
    {
      "rating": 1500,
      "first_class": "blitz",
      "first_date": "2021-10-14"
    },
    {
      "rating": 1800,
      "first_class": "blitz",
      "first_date": "2022-09-12"
    },
    {
      "rating": 2000,
      "first_class": "blitz",
      "first_date": "2023-04-14"
    },
    {
      "rating": 2200,
      "first_class": "blitz",
      "first_date": "2025-12-31"
    }
  ],
  "generated": "2026-12-03T01:24:43+00:00"
}
Series classes: 4
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_journey.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_journey_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
println!(
    "{}: {} rated points across {} classes",
    canonical,
    commas(total_points as i64),
    all_stats.len(),
);
for s in &all_stats {
    println!(
        "  {}: peak {} ({}), now {}, {} below peak, max DD {}",
        s.class, s.peak_rating, s.peak_date, s.current_rating,
        s.current_vs_peak, s.max_drawdown,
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

println!("\n### {canonical} — Journey\n");
let jt_rows: Vec<Vec<String>> = journey_table
    .iter()
    .map(|r| {
        vec![
            jstr(r, "class").to_string(),
            md_num(jget(r, "points").as_i64().unwrap_or(0)),
            format!("{} ({})", jget(r, "first_rating"), jstr(r, "first_date")),
            format!("{} ({})", jget(r, "last_rating"), jstr(r, "last_date")),
            format!("{} ({})", jget(r, "peak_rating"), jstr(r, "peak_date")),
            md_num(jget(r, "max_drawdown").as_i64().unwrap_or(0)),
            jget(r, "current_rating").to_string(),
            format!("{:+}", jget(r, "current_vs_peak").as_i64().unwrap_or(0)),
        ]
    })
    .collect();
if !jt_rows.is_empty() {
    println!("{}", md_table(&["Class", "Points", "First", "Last", "Peak", "Max DD", "Current", "vs peak"], &jt_rows));
}

let milestone_rows: Vec<Vec<String>> = all_stats
    .iter()
    .flat_map(|s| {
        s.milestones.iter().map(move |(m, d)| {
            vec![md_num(*m), s.class.to_string(), d.clone()]
        })
    })
    .collect();
if !milestone_rows.is_empty() {
    println!("\n### Milestones\n");
    println!("{}", md_table(&["Rating", "Class", "Reached"], &milestone_rows));
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Current ratings: {"daily": 1273, "bullet": 2126, "blitz": 2046, "rapid": 2006}
Archives to scan: 55
Rating points: 40974
  bullet: 33427 points
  blitz: 6652 points
  rapid: 825 points
  daily: 70 points
  -: 0 points
Classes with data: 4
  bullet: 33427 pts, peak 2336, last 2126
  blitz: 6652 pts, peak 2201, last 2046
  rapid: 825 pts, peak 2071, last 2006
  daily: 70 pts, peak 1309, last 1273
[
  {
    "class": "bullet",
    "points": 33427,
    "first_rating": 524,
    "first_date": "2021-10-13",
    "last_rating": 2126,
    "last_date": "2026-12-02",
    "peak_rating": 2336,
    "peak_date": "2026-10-03",
    "max_drawdown": 375,
    "drawdown": {
      "from": 2336,
      "to": 1961,
      "peak_date": "2026-10-03",
      "trough_date": "2026-10-22"
    },
    "avg_abs_delta": 7.4,
    "best_gain": 312,
    "best_gain_date": "2022-08-25",
    "worst_loss": 303,
    "worst_loss_date": "2022-08-24",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-13"
      },
      {
        "rating": 1500,
        "date": "2021-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-04"
      },
      {
        "rating": 2000,
        "date": "2024-01-23"
      },
      {
        "rating": 2200,
        "date": "2026-02-12"
      }
    ],
    "current_rating": 2126,
    "current_vs_peak": -210
  },
  {
    "class": "blitz",
    "points": 6652,
    "first_rating": 553,
    "first_date": "2021-10-14",
    "last_rating": 2046,
    "last_date": "2026-10-12",
    "peak_rating": 2201,
    "peak_date": "2025-12-31",
    "max_drawdown": 557,
    "drawdown": {
      "from": 2116,
      "to": 1559,
      "peak_date": "2025-02-26",
      "trough_date": "2025-03-19"
    },
    "avg_abs_delta": 8.2,
    "best_gain": 547,
    "best_gain_date": "2025-03-19",
    "worst_loss": 538,
    "worst_loss_date": "2025-03-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-14"
      },
      {
        "rating": 1500,
        "date": "2021-10-14"
      },
      {
        "rating": 1800,
        "date": "2022-09-12"
      },
      {
        "rating": 2000,
        "date": "2023-04-14"
      },
      {
        "rating": 2200,
        "date": "2025-12-31"
      }
    ],
    "current_rating": 2046,
    "current_vs_peak": -155
  },
  {
    "class": "rapid",
    "points": 825,
    "first_rating": 577,
    "first_date": "2021-10-18",
    "last_rating": 2006,
    "last_date": "2026-11-01",
    "peak_rating": 2071,
    "peak_date": "2025-05-19",
    "max_drawdown": 125,
    "drawdown": {
      "from": 1909,
      "to": 1784,
      "peak_date": "2023-03-20",
      "trough_date": "2023-03-26"
    },
    "avg_abs_delta": 8.6,
    "best_gain": 112,
    "best_gain_date": "2021-10-18",
    "worst_loss": 75,
    "worst_loss_date": "2021-10-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-06"
      },
      {
        "rating": 1500,
        "date": "2022-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-18"
      },
      {
        "rating": 2000,
        "date": "2025-02-07"
      }
    ],
    "current_rating": 2006,
    "current_vs_peak": -65
  },
  {
    "class": "daily",
    "points": 70,
    "first_rating": 400,
    "first_date": "2022-01-02",
    "last_rating": 1273,
    "last_date": "2023-07-31",
    "peak_rating": 1309,
    "peak_date": "2023-03-10",
    "max_drawdown": 636,
    "drawdown": {
      "from": 1309,
      "to": 673,
      "peak_date": "2023-03-10",
      "trough_date": "2023-05-06"
    },
    "avg_abs_delta": 61.7,
    "best_gain": 599,
    "best_gain_date": "2023-04-05",
    "worst_loss": 599,
    "worst_loss_date": "2023-04-03",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-20"
      }
    ],
    "current_rating": 1273,
    "current_vs_peak": -36
  }
]
{
  "player": "redeyesdarknessmetaldrago",
  "classes": 4,
  "rated_points": 40974,
  "highest_peak": {
    "class": "bullet",
    "rating": 2336,
    "date": "2026-10-03"
  },
  "deepest_drawdown": {
    "class": "daily",
    "points": 636,
    "from": 1309,
    "to": 673
  },
  "most_volatile": {
    "class": "daily",
    "avg_abs_delta": 61.7
  },
  "milestones": [
    {
      "rating": 1200,
      "first_class": "bullet",
      "first_date": "2021-10-13"
    },
    {
      "rating": 1500,
      "first_class": "blitz",
      "first_date": "2021-10-14"
    },
    {
      "rating": 1800,
      "first_class": "blitz",
      "first_date": "2022-09-12"
    },
    {
      "rating": 2000,
      "first_class": "blitz",
      "first_date": "2023-04-14"
    },
    {
      "rating": 2200,
      "first_class": "blitz",
      "first_date": "2025-12-31"
    }
  ],
  "generated": "2026-12-03T01:24:54+00:00"
}
Series classes: 4
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_journey.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/rust/data/redeyesdarknessmetaldrago_journey_summary.json
redeyesdarknessmetaldrago: 40,974 rated points across 4 classes
  bullet: peak 2336 (2026-10-03), now 2126, -210 below peak, max DD 375
  blitz: peak 2201 (2025-12-31), now 2046, -155 below peak, max DD 557
  rapid: peak 2071 (2025-05-19), now 2006, -65 below peak, max DD 125
  daily: peak 1309 (2023-03-10), now 1273, -36 below peak, max DD 636

### redeyesdarknessmetaldrago — Journey

| Class | Points | First | Last | Peak | Max DD | Current | vs peak |
| --- | --- | --- | --- | --- | --- | --- | --- |
| bullet | 33,427 | 524 (2021-10-13) | 2126 (2026-12-02) | 2336 (2026-10-03) | 375 | 2126 | -210 |
| blitz | 6,652 | 553 (2021-10-14) | 2046 (2026-10-12) | 2201 (2025-12-31) | 557 | 2046 | -155 |
| rapid | 825 | 577 (2021-10-18) | 2006 (2026-11-01) | 2071 (2025-05-19) | 125 | 2006 | -65 |
| daily | 70 | 400 (2022-01-02) | 1273 (2023-07-31) | 1309 (2023-03-10) | 636 | 1273 | -36 |


### Milestones

| Rating | Class | Reached |
| --- | --- | --- |
| 1,200 | bullet | 2021-10-13 |
| 1,500 | bullet | 2021-10-21 |
| 1,800 | bullet | 2023-03-04 |
| 2,000 | bullet | 2024-01-23 |
| 2,200 | bullet | 2026-02-12 |
| 1,200 | blitz | 2021-10-14 |
| 1,500 | blitz | 2021-10-14 |
| 1,800 | blitz | 2022-09-12 |
| 2,000 | blitz | 2023-04-14 |
| 2,200 | blitz | 2025-12-31 |
| 1,200 | rapid | 2022-01-06 |
| 1,500 | rapid | 2022-10-21 |
| 1,800 | rapid | 2023-03-18 |
| 2,000 | rapid | 2025-02-07 |
| 1,200 | daily | 2022-01-20 |

()
```

## How it works

- `GET /player/{user}/stats` gives current per-class ratings;
  `GET /player/{user}/games/archives` + parallel JSON scans yield every game's
  post-game `rating` snapshot.
- Points are grouped by `time_class` (fallback `speed_of`), sorted by
  `end_time`, and per-class stats computed: peak, running-peak drawdown, deltas,
  milestones.
- Series are decimated to ≤200 points per class for the payload.
- Payloads: `data/<user>_journey.json` (full report) and
  `data/<user>_journey_summary.json` (aggregates only).

Honest gaps: only rated games carry rating snapshots — casual games leave gaps;
same-day ordering uses `(ts, rating)` sort, so intra-day path is approximate;
the drawdown metric measures peak→trough across the _whole_ series, not
consecutive-game swings.
