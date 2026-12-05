---
title: 'chess.com Arenas (Rust Version)'
description:
  'A Chess.com Arena history — placements, points, formats and time controls
  across every finished tournament, computed from the public API.'
author: 'hieudoan'
date: '2026-12-01'
order: 5
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'arenas']
---

# chess.com Arenas

Chess.com's Arena is its flagship tournament format — daily, weekly and custom
Swiss-style events that run for days and eliminate players round by round. This
notebook rebuilds a player's complete Arena history from the public chess.com
API:

- **Tourney log** — every finished, in-progress and registered Arena with wins,
  draws, losses, points and final placement.
- **Placement analysis** — podium finishes, top-10% rate, median placement and
  placement percentiles against the field size.
- **Format breakdown** — performance by tournament type (round robin, swiss,
  arena) and time control pulled from each tournament's settings.
- **Timeline** — Arena activity per year and the biggest fields played.
- **Elimination profile** — how far players typically get before being knocked
  out (`status` on the finished list).

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: the public API exposes no per-round game list inside a tournament —
`players` only carries `username` and `status` — so this notebook analyses
results and metadata, not the games themselves. Ratings inside Arenas are not
published per round either; `points_awarded` is the only performance signal
besides placement.

## Setup

Imports and shared configuration. `USER` is the Chess.com username to analyse;
`BASE` is the public API root; `MAX_WORKERS` bounds the parallel detail fetches;
`PODIUM`/`TOP_PCT` tune the placement buckets; `DATA_DIR` is where payloads are
written.

The helpers mirror the other chess.com notebooks: `jget`/`jstr`/`ji64` are typed
JSON accessors, `civil_from_days`/`ymd_hms`/`iso_now` do date math without
chrono, `pyround` replicates Python's banker's rounding so scores match the site
payloads, `commas` formats thousands, `get_json` is the GET wrapper, and
`fmt_date` renders epoch seconds as `YYYY-MM-DD`.

```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const MAX_WORKERS: usize = 8;
const TOP_PCT: f64 = 0.10;   // placement percentile counted as "top 10%"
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
JSON decoding. `get_json_opt` returns `None` on HTTP or decode failure so
per-tournament detail fetches can skip gracefully instead of aborting the
notebook.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-arenas-notebook/0.1")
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

Convert epoch seconds to `YYYY-MM-DD` — used for tournament `finish_time` values
pulled from the detail endpoint.

```rust
fn fmt_date(seconds: i64) -> String {
    let (y, m, d, ..) = ymd_hms(seconds);
    format!("{y:04}-{m:02}-{d:02}")
}
```

## Fetch the tournament lists

`GET /player/{user}/tournaments` returns three arrays — `finished`,
`in_progress` and `registered` — each entry carrying the player's own
`wins`/`losses`/`draws`, `points_awarded`, `placement` and `total_players` for
finished events. The canonical username comes from `GET /player/{user}` first,
since the API redirects mixed-case names.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = profile
    .get("username")
    .and_then(|v| v.as_str())
    .unwrap_or(USER)
    .to_string();
println!("Player: {} ({})", canonical, jstr(&profile, "name"));

let resp = get_json(&format!("{BASE}/player/{canonical}/tournaments"));

// Normalise one list entry into a record; `section` tags where it came from.
#[derive(Clone)]
struct Tourney {
    slug: String,
    section: String,
    status: String,
    wins: i64,
    draws: i64,
    losses: i64,
    points: i64,
    placement: Option<i64>,
    total_players: Option<i64>,
    url: String,
}

fn slug_of(api_id: &str, page_url: &str) -> String {
    let src = if api_id.contains("/tournament/") { api_id } else { page_url };
    src.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_string()
}

fn parse_list(arr: &serde_json::Value, section: &str) -> Vec<Tourney> {
    arr.as_array()
        .map(|items| {
            items
                .iter()
                .map(|t| Tourney {
                    slug: slug_of(jstr(t, "@id"), jstr(t, "url")),
                    section: section.to_string(),
                    status: {
                        let s = jstr(t, "status");
                        if s.is_empty() { section.to_string() } else { s.to_string() }
                    },
                    wins: ji64(t, "wins").unwrap_or(0),
                    draws: ji64(t, "draws").unwrap_or(0),
                    losses: ji64(t, "losses").unwrap_or(0),
                    points: ji64(t, "points_awarded").unwrap_or(0),
                    placement: ji64(t, "placement"),
                    total_players: ji64(t, "total_players"),
                    url: jstr(t, "url").to_string(),
                })
                .collect()
        })
        .unwrap_or_default()
}

let mut tourneys: Vec<Tourney> = Vec::new();
for section in ["finished", "in_progress", "registered"] {
    let mut list = parse_list(jget(&resp, section), section);
    println!("{section}: {}", list.len());
    tourneys.append(&mut list);
}
println!("Total tournaments: {}", tourneys.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
```

## Fetch tournament details

The list endpoint is metadata-only. `GET /tournament/{slug}` adds the settings
that make the analysis interesting: tournament `type` (`round_robin`, `swiss`,
`arena`, ...), `time_class` and `time_control`, `registered_user_count`,
`total_rounds`, `creator` and `finish_time`.

All finished tournaments are fetched in parallel — for an active player this is
a few dozen requests, well inside the API's tolerance. Failed detail fetches
degrade gracefully: the record keeps its list data with `settings: null`.

```rust
#[derive(Clone, Default)]
struct Detail {
    name: String,
    creator: String,
    type_: String,
    time_class: String,
    time_control: String,
    registered: i64,
    total_rounds: i64,
    finish_date: String,
    year: i64,
}

fn fetch_detail(slug: &str) -> Option<Detail> {
    let d = get_json_opt(&format!("{BASE}/tournament/{slug}"))?;
    let settings = jget(&d, "settings");
    let ft = ji64(&d, "finish_time").unwrap_or(0);
    let (year, ..) = ymd_hms(ft);
    Some(Detail {
        name: jstr(&d, "name").to_string(),
        creator: jstr(&d, "creator").to_string(),
        type_: jstr(settings, "type").to_string(),
        time_class: jstr(settings, "time_class").to_string(),
        time_control: jstr(settings, "time_control").to_string(),
        registered: ji64(settings, "registered_user_count").unwrap_or(0),
        total_rounds: ji64(settings, "total_rounds").unwrap_or(0),
        finish_date: if ft == 0 { String::new() } else { fmt_date(ft) },
        year: if ft == 0 { 0 } else { year },
    })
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

// Fetch details for every finished tournament; keep list order.
let finished_idx: Vec<usize> = tourneys
    .iter()
    .enumerate()
    .filter(|(_, t)| t.section == "finished")
    .map(|(i, _)| i)
    .collect();
let slugs: Vec<String> = finished_idx.iter().map(|&i| tourneys[i].slug.clone()).collect();
let details: Vec<Option<Detail>> = par_map(&slugs, MAX_WORKERS, |s| fetch_detail(s));
println!("Details fetched: {}", details.iter().flatten().count());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
Details fetched: 20
```

## Join list entries with details

Each finished `Tourney` now carries its `Detail` (or `None` when the detail
fetch failed). `score_pct` is the classic score — wins + half draws over
decisive+drawn games — while `placement_pct` is `placement / total_players` so a
3rd-place finish in a 20-player arena and a 3rd-place finish in a 5,000-player
daily are not conflated.

```rust
struct Row {
    t: Tourney,
    d: Option<Detail>,
}

let mut rows: Vec<Row> = Vec::new();
let mut di = 0usize;
for t in tourneys.iter() {
    if t.section == "finished" {
        rows.push(Row { t: t.clone(), d: details.get(di).cloned().flatten() });
        di += 1;
    } else {
        rows.push(Row { t: t.clone(), d: None });
    }
}

fn score_pct(t: &Tourney) -> f64 {
    let decisive = t.wins + t.draws + t.losses;
    if decisive == 0 {
        0.0
    } else {
        (t.wins as f64 + 0.5 * t.draws as f64) / decisive as f64
    }
}

fn placement_pct(t: &Tourney) -> Option<f64> {
    match (t.placement, t.total_players) {
        (Some(p), Some(n)) if n > 0 => Some(p as f64 / n as f64),
        _ => None,
    }
}

let finished: Vec<&Row> = rows.iter().filter(|r| r.t.section == "finished").collect();
println!("Finished with details: {}", finished.iter().filter(|r| r.d.is_some()).count());
println!("Finished without details: {}", finished.iter().filter(|r| r.d.is_none()).count());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
Details fetched: 20
Finished with details: 20
Finished without details: 1
```

## Headline stats

`summary` is the small payload a mini-app would render first: counts by section,
total points, W/D/L across all finished Arenas, podium finishes, top-10% rate,
median placement percentile, best placement ever, and the record split by time
class.

```rust
#[derive(Default)]
struct Totals {
    games: i64,
    wins: i64,
    draws: i64,
    losses: i64,
    points: i64,
    podium: i64,
    top_pct: i64,
    pct_sum: f64,
    pct_n: i64,
    best_placement: i64,
    best_name: String,
}

let mut totals = Totals { best_placement: i64::MAX, ..Default::default() };
for r in &finished {
    let t = &r.t;
    totals.games += 1;
    totals.wins += t.wins;
    totals.draws += t.draws;
    totals.losses += t.losses;
    totals.points += t.points;
    if let Some(p) = t.placement {
        if p <= 3 {
            totals.podium += 1;
        }
        if p < totals.best_placement {
            totals.best_placement = p;
            totals.best_name = r.d.as_ref().map(|d| d.name.clone()).unwrap_or_else(|| t.slug.clone());
        }
    }
    if let Some(pp) = placement_pct(t) {
        totals.pct_sum += pp;
        totals.pct_n += 1;
        if pp <= TOP_PCT {
            totals.top_pct += 1;
        }
    }
}

let summary = json!({
    "player": canonical.as_str(),
    "counts": {
        "finished": finished.len(),
        "in_progress": rows.iter().filter(|r| r.t.section == "in_progress").count(),
        "registered": rows.iter().filter(|r| r.t.section == "registered").count(),
    },
    "totals": {
        "wins": totals.wins,
        "draws": totals.draws,
        "losses": totals.losses,
        "points": totals.points,
        "podium": totals.podium,
        "top_pct": totals.top_pct,
        "pct_games": totals.pct_n,
        "avg_placement_pct": if totals.pct_n == 0 { 0.0 } else { r4(totals.pct_sum / totals.pct_n as f64) },
        "best_placement": if totals.best_placement == i64::MAX { serde_json::Value::Null } else { json!(totals.best_placement) },
        "best_name": totals.best_name,
    },
    "generated": iso_now(),
});
println!("{}", serde_json::to_string_pretty(&summary).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
Details fetched: 20
Finished with details: 20
Finished without details: 1
{
  "player": "redeyesdarknessmetaldrago",
  "counts": {
    "finished": 21,
    "in_progress": 0,
    "registered": 0
  },
  "totals": {
    "wins": 69,
    "draws": 9,
    "losses": 57,
    "points": 98,
    "podium": 4,
    "top_pct": 7,
    "pct_games": 21,
    "avg_placement_pct": 0.2348,
    "best_placement": 1,
    "best_name": "GIẢI GIAO LƯU CLUB"
  },
  "generated": "2026-12-03T01:11:06+00:00"
}
```

## Placement distribution

Bucket finished Arenas by placement band — champion, podium, top-10%,
top-quartile, and the rest — plus the median placement percentile. The
percentile view matters because Arena fields range from ~20 players in a club
event to 30,000+ in a Daily Chess Championship.

```rust
let mut bands: HashMap<String, i64> = HashMap::new();
let mut pcts: Vec<f64> = Vec::new();
for r in &finished {
    let band = match r.t.placement {
        Some(1) => "champion",
        Some(2..=3) => "podium",
        Some(_) => {
            if let Some(pp) = placement_pct(&r.t) {
                if pp <= TOP_PCT { "top_10pct" }
                else if pp <= 0.25 { "top_quarter" }
                else { "rest" }
            } else {
                "rest"
            }
        }
        None => "no_placement",
    };
    *bands.entry(band.to_string()).or_insert(0) += 1;
    if let Some(pp) = placement_pct(&r.t) {
        pcts.push(pp);
    }
}
pcts.sort_by(|a, b| a.partial_cmp(b).unwrap());
let median_pct = if pcts.is_empty() { 0.0 } else { pcts[pcts.len() / 2] };
let band_order = ["champion", "podium", "top_10pct", "top_quarter", "rest", "no_placement"];
let bands_json: serde_json::Map<String, serde_json::Value> = band_order
    .iter()
    .map(|k| (k.to_string(), json!(bands.get(*k).copied().unwrap_or(0))))
    .collect();
let placement = json!({
    "bands": bands_json,
    "median_pct": r4(median_pct),
    "with_placement": pcts.len(),
});
println!("{}", serde_json::to_string_pretty(&placement).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
Details fetched: 20
Finished with details: 20
Finished without details: 1
{
  "player": "redeyesdarknessmetaldrago",
  "counts": {
    "finished": 21,
    "in_progress": 0,
    "registered": 0
  },
  "totals": {
    "wins": 69,
    "draws": 9,
    "losses": 57,
    "points": 98,
    "podium": 4,
    "top_pct": 7,
    "pct_games": 21,
    "avg_placement_pct": 0.2348,
    "best_placement": 1,
    "best_name": "GIẢI GIAO LƯU CLUB"
  },
  "generated": "2026-12-03T01:11:09+00:00"
}
{
  "bands": {
    "champion": 1,
    "podium": 3,
    "top_10pct": 3,
    "top_quarter": 8,
    "rest": 6,
    "no_placement": 0
  },
  "median_pct": 0.1522,
  "with_placement": 21
}
```

## By time class and format

Two breakdowns: `by_time_class` groups finished Arenas by the settings
`time_class` (daily/rapid/blitz/bullet) and `by_type` groups by the settings
`type` (`round_robin`, `swiss`, `arena`, ...). Each bucket carries count, W/D/L,
points and average placement percentile so formats can be compared
like-for-like.

```rust
#[derive(Default)]
struct Bucket {
    n: i64,
    wins: i64,
    draws: i64,
    losses: i64,
    points: i64,
    pct_sum: f64,
    pct_n: i64,
}
impl Bucket {
    fn add(&mut self, r: &Row) {
        self.n += 1;
        self.wins += r.t.wins;
        self.draws += r.t.draws;
        self.losses += r.t.losses;
        self.points += r.t.points;
        if let Some(pp) = placement_pct(&r.t) {
            self.pct_sum += pp;
            self.pct_n += 1;
        }
    }
    fn json(&self) -> serde_json::Value {
        json!({
            "arenas": self.n,
            "wins": self.wins, "draws": self.draws, "losses": self.losses,
            "points": self.points,
            "avg_placement_pct": if self.pct_n == 0 { 0.0 } else { r4(self.pct_sum / self.pct_n as f64) },
        })
    }
}

let mut by_tc: HashMap<String, Bucket> = HashMap::new();
let mut by_type: HashMap<String, Bucket> = HashMap::new();
let mut by_status: HashMap<String, i64> = HashMap::new();
for r in &finished {
    let tc = r.d.as_ref().map(|d| d.time_class.clone()).filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string());
    by_tc.entry(tc).or_default().add(r);
    let ty = r.d.as_ref().map(|d| d.type_.clone()).filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string());
    by_type.entry(ty).or_default().add(r);
    *by_status.entry(r.t.status.clone()).or_insert(0) += 1;
}

fn sorted_buckets(m: &HashMap<String, Bucket>) -> serde_json::Value {
    let mut keys: Vec<&String> = m.keys().collect();
    keys.sort();
    let mut out = serde_json::Map::new();
    for k in keys {
        out.insert(k.clone(), m[k].json());
    }
    serde_json::Value::Object(out)
}

let breakdowns = json!({
    "by_time_class": sorted_buckets(&by_tc),
    "by_type": sorted_buckets(&by_type),
    "by_status": by_status,
});
println!("{}", serde_json::to_string_pretty(&breakdowns).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
Details fetched: 20
Finished with details: 20
Finished without details: 1
{
  "player": "redeyesdarknessmetaldrago",
  "counts": {
    "finished": 21,
    "in_progress": 0,
    "registered": 0
  },
  "totals": {
    "wins": 69,
    "draws": 9,
    "losses": 57,
    "points": 98,
    "podium": 4,
    "top_pct": 7,
    "pct_games": 21,
    "avg_placement_pct": 0.2348,
    "best_placement": 1,
    "best_name": "GIẢI GIAO LƯU CLUB"
  },
  "generated": "2026-12-03T01:11:13+00:00"
}
{
  "bands": {
    "champion": 1,
    "podium": 3,
    "top_10pct": 3,
    "top_quarter": 8,
    "rest": 6,
    "no_placement": 0
  },
  "median_pct": 0.1522,
  "with_placement": 21
}
{
  "by_time_class": {
    "blitz": {
      "arenas": 9,
      "wins": 26,
      "draws": 4,
      "losses": 18,
      "points": 0,
      "avg_placement_pct": 0.2412
    },
    "bullet": {
      "arenas": 10,
      "wins": 27,
      "draws": 2,
      "losses": 32,
      "points": 0,
      "avg_placement_pct": 0.2709
    },
    "daily": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_type": {
    "round_robin": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "swiss": {
      "arenas": 19,
      "wins": 53,
      "draws": 6,
      "losses": 50,
      "points": 0,
      "avg_placement_pct": 0.2569
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_status": {
    "eliminated": 2,
    "withdrew": 4,
    "winner": 1,
    "registered": 14
  }
}
```

## Timeline and biggest fields

`by_year` counts finished Arenas per calendar year (from each tournament's
`finish_time`). `biggest` ranks the ten largest fields by `total_players` — the
Daily Chess Championships and major community events — with the player's
placement in each.

```rust
let mut by_year: HashMap<i64, i64> = HashMap::new();
for r in &finished {
    let y = r.d.as_ref().map(|d| d.year).unwrap_or(0);
    *by_year.entry(y).or_insert(0) += 1;
}
let mut years: Vec<i64> = by_year.keys().copied().collect();
years.sort();
let by_year_json: serde_json::Map<String, serde_json::Value> = years
    .iter()
    .map(|y| (y.to_string(), json!(by_year[y])))
    .collect();

let mut biggest: Vec<&Row> = finished.clone();
biggest.sort_by(|a, b| {
    let na = a.t.total_players.unwrap_or(a.d.as_ref().map(|d| d.registered).unwrap_or(0));
    let nb = b.t.total_players.unwrap_or(b.d.as_ref().map(|d| d.registered).unwrap_or(0));
    nb.cmp(&na)
});
let biggest_json: Vec<serde_json::Value> = biggest
    .iter()
    .take(10)
    .map(|r| {
        json!({
            "name": r.d.as_ref().map(|d| d.name.clone()).unwrap_or_else(|| r.t.slug.clone()),
            "slug": r.t.slug.as_str(),
            "total_players": r.t.total_players,
            "registered": r.d.as_ref().map(|d| d.registered).unwrap_or(0),
            "placement": r.t.placement,
            "points": r.t.points,
            "finish_date": r.d.as_ref().map(|d| d.finish_date.clone()).unwrap_or_default(),
        })
    })
    .collect();

let timeline = json!({
    "by_year": by_year_json,
    "biggest": biggest_json,
});
println!("{}", serde_json::to_string_pretty(&timeline).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
Details fetched: 20
Finished with details: 20
Finished without details: 1
{
  "player": "redeyesdarknessmetaldrago",
  "counts": {
    "finished": 21,
    "in_progress": 0,
    "registered": 0
  },
  "totals": {
    "wins": 69,
    "draws": 9,
    "losses": 57,
    "points": 98,
    "podium": 4,
    "top_pct": 7,
    "pct_games": 21,
    "avg_placement_pct": 0.2348,
    "best_placement": 1,
    "best_name": "GIẢI GIAO LƯU CLUB"
  },
  "generated": "2026-12-03T01:11:16+00:00"
}
{
  "bands": {
    "champion": 1,
    "podium": 3,
    "top_10pct": 3,
    "top_quarter": 8,
    "rest": 6,
    "no_placement": 0
  },
  "median_pct": 0.1522,
  "with_placement": 21
}
{
  "by_time_class": {
    "blitz": {
      "arenas": 9,
      "wins": 26,
      "draws": 4,
      "losses": 18,
      "points": 0,
      "avg_placement_pct": 0.2412
    },
    "bullet": {
      "arenas": 10,
      "wins": 27,
      "draws": 2,
      "losses": 32,
      "points": 0,
      "avg_placement_pct": 0.2709
    },
    "daily": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_type": {
    "round_robin": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "swiss": {
      "arenas": 19,
      "wins": 53,
      "draws": 6,
      "losses": 50,
      "points": 0,
      "avg_placement_pct": 0.2569
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_status": {
    "withdrew": 4,
    "winner": 1,
    "eliminated": 2,
    "registered": 14
  }
}
{
  "by_year": {
    "0": 1,
    "2021": 10,
    "2022": 8,
    "2023": 1,
    "2025": 1
  },
  "biggest": [
    {
      "name": "2022-chess-com-daily-chess-championship",
      "slug": "2022-chess-com-daily-chess-championship",
      "total_players": 33633,
      "registered": 0,
      "placement": 110,
      "points": 79,
      "finish_date": ""
    },
    {
      "name": "Discord Việt Nam :)",
      "slug": "discord-viet-nam",
      "total_players": 250,
      "registered": 250,
      "placement": 12,
      "points": 19,
      "finish_date": "2023-08-16"
    },
    {
      "name": "3|0 Blitz",
      "slug": "30-blitz-5969941",
      "total_players": 144,
      "registered": 144,
      "placement": 2,
      "points": 0,
      "finish_date": "2025-10-03"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2840959",
      "total_players": 98,
      "registered": 98,
      "placement": 31,
      "points": 0,
      "finish_date": "2021-12-28"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865699",
      "total_players": 98,
      "registered": 98,
      "placement": 65,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2869249",
      "total_players": 92,
      "registered": 92,
      "placement": 14,
      "points": 0,
      "finish_date": "2022-01-12"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865743",
      "total_players": 90,
      "registered": 90,
      "placement": 11,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2839600",
      "total_players": 72,
      "registered": 72,
      "placement": 3,
      "points": 0,
      "finish_date": "2021-12-25"
    },
    {
      "name": "1|0 Bullet",
      "slug": "10-bullet-2840435",
      "total_players": 64,
      "registered": 64,
      "placement": 40,
      "points": 0,
      "finish_date": "2021-12-27"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2839585",
      "total_players": 54,
      "registered": 54,
      "placement": 10,
      "points": 0,
      "finish_date": "2021-12-25"
    }
  ]
}
```

## In-progress and registered Arenas

`live` lists anything not yet finished — tournaments the player is currently in
or has signed up for — with whatever partial record the API publishes. These are
excluded from every aggregate above.

```rust
let live: Vec<serde_json::Value> = rows
    .iter()
    .filter(|r| r.t.section != "finished")
    .map(|r| {
        json!({
            "slug": r.t.slug.as_str(),
            "section": r.t.section.as_str(),
            "status": r.t.status.as_str(),
            "wins": r.t.wins,
            "draws": r.t.draws,
            "losses": r.t.losses,
            "points": r.t.points,
            "url": r.t.url.as_str(),
        })
    })
    .collect();
println!("Live/registered: {}", live.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
Details fetched: 20
Finished with details: 20
Finished without details: 1
{
  "player": "redeyesdarknessmetaldrago",
  "counts": {
    "finished": 21,
    "in_progress": 0,
    "registered": 0
  },
  "totals": {
    "wins": 69,
    "draws": 9,
    "losses": 57,
    "points": 98,
    "podium": 4,
    "top_pct": 7,
    "pct_games": 21,
    "avg_placement_pct": 0.2348,
    "best_placement": 1,
    "best_name": "GIẢI GIAO LƯU CLUB"
  },
  "generated": "2026-12-03T01:11:20+00:00"
}
{
  "bands": {
    "champion": 1,
    "podium": 3,
    "top_10pct": 3,
    "top_quarter": 8,
    "rest": 6,
    "no_placement": 0
  },
  "median_pct": 0.1522,
  "with_placement": 21
}
{
  "by_time_class": {
    "blitz": {
      "arenas": 9,
      "wins": 26,
      "draws": 4,
      "losses": 18,
      "points": 0,
      "avg_placement_pct": 0.2412
    },
    "bullet": {
      "arenas": 10,
      "wins": 27,
      "draws": 2,
      "losses": 32,
      "points": 0,
      "avg_placement_pct": 0.2709
    },
    "daily": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_type": {
    "round_robin": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "swiss": {
      "arenas": 19,
      "wins": 53,
      "draws": 6,
      "losses": 50,
      "points": 0,
      "avg_placement_pct": 0.2569
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_status": {
    "eliminated": 2,
    "registered": 14,
    "withdrew": 4,
    "winner": 1
  }
}
{
  "by_year": {
    "0": 1,
    "2021": 10,
    "2022": 8,
    "2023": 1,
    "2025": 1
  },
  "biggest": [
    {
      "name": "2022-chess-com-daily-chess-championship",
      "slug": "2022-chess-com-daily-chess-championship",
      "total_players": 33633,
      "registered": 0,
      "placement": 110,
      "points": 79,
      "finish_date": ""
    },
    {
      "name": "Discord Việt Nam :)",
      "slug": "discord-viet-nam",
      "total_players": 250,
      "registered": 250,
      "placement": 12,
      "points": 19,
      "finish_date": "2023-08-16"
    },
    {
      "name": "3|0 Blitz",
      "slug": "30-blitz-5969941",
      "total_players": 144,
      "registered": 144,
      "placement": 2,
      "points": 0,
      "finish_date": "2025-10-03"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2840959",
      "total_players": 98,
      "registered": 98,
      "placement": 31,
      "points": 0,
      "finish_date": "2021-12-28"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865699",
      "total_players": 98,
      "registered": 98,
      "placement": 65,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2869249",
      "total_players": 92,
      "registered": 92,
      "placement": 14,
      "points": 0,
      "finish_date": "2022-01-12"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865743",
      "total_players": 90,
      "registered": 90,
      "placement": 11,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2839600",
      "total_players": 72,
      "registered": 72,
      "placement": 3,
      "points": 0,
      "finish_date": "2021-12-25"
    },
    {
      "name": "1|0 Bullet",
      "slug": "10-bullet-2840435",
      "total_players": 64,
      "registered": 64,
      "placement": 40,
      "points": 0,
      "finish_date": "2021-12-27"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2839585",
      "total_players": 54,
      "registered": 54,
      "placement": 10,
      "points": 0,
      "finish_date": "2021-12-25"
    }
  ]
}
Live/registered: 0
```

## Write the payloads

Two JSON files under `data/`: `{user}_arenas.json` is the full report — every
tournament row joined with its detail settings, the headline summary, placement
bands, breakdowns and timeline — while `{user}_arenas_summary.json` is the slim
aggregate a static mini-app would consume.

```rust
let tournaments_json: Vec<serde_json::Value> = finished
    .iter()
    .map(|r| {
        let d = r.d.as_ref();
        json!({
            "slug": r.t.slug.as_str(),
            "name": d.map(|x| x.name.clone()).unwrap_or_else(|| r.t.slug.clone()),
            "url": r.t.url.as_str(),
            "status": r.t.status.as_str(),
            "wins": r.t.wins,
            "draws": r.t.draws,
            "losses": r.t.losses,
            "points": r.t.points,
            "score_pct": r1(score_pct(&r.t) * 100.0),
            "placement": r.t.placement,
            "total_players": r.t.total_players,
            "placement_pct": placement_pct(&r.t).map(r4),
            "type": d.map(|x| x.type_.clone()).unwrap_or_default(),
            "time_class": d.map(|x| x.time_class.clone()).unwrap_or_default(),
            "time_control": d.map(|x| x.time_control.clone()).unwrap_or_default(),
            "registered": d.map(|x| x.registered).unwrap_or(0),
            "total_rounds": d.map(|x| x.total_rounds).unwrap_or(0),
            "creator": d.map(|x| x.creator.clone()).unwrap_or_default(),
            "finish_date": d.map(|x| x.finish_date.clone()).unwrap_or_default(),
            "year": d.map(|x| x.year).unwrap_or(0),
        })
    })
    .collect();

let player_json = json!({
    "username": canonical.as_str(),
    "name": jstr(&profile, "name"),
    "country": jstr(&profile, "country"),
    "url": jstr(&profile, "url"),
});

let payload = json!({
    "player": player_json,
    "summary": summary,
    "placement": placement,
    "breakdowns": breakdowns,
    "timeline": timeline,
    "tournaments": tournaments_json,
    "live": live,
});

let slug = canonical.to_lowercase().replace(|c: char| !c.is_ascii_alphanumeric(), "");
let out = data_dir.join(format!("{slug}_arenas.json"));
std::fs::write(&out, serde_json::to_string_pretty(&payload).unwrap() + "
").unwrap();
println!("{}", out.display());

let slim = json!({
    "player": canonical.as_str(),
    "summary": jget(&payload, "summary"),
    "placement": jget(&payload, "placement"),
    "breakdowns": jget(&payload, "breakdowns"),
});
let out2 = data_dir.join(format!("{slug}_arenas_summary.json"));
std::fs::write(&out2, serde_json::to_string_pretty(&slim).unwrap() + "
").unwrap();
println!("{}", out2.display());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
Details fetched: 20
Finished with details: 20
Finished without details: 1
{
  "player": "redeyesdarknessmetaldrago",
  "counts": {
    "finished": 21,
    "in_progress": 0,
    "registered": 0
  },
  "totals": {
    "wins": 69,
    "draws": 9,
    "losses": 57,
    "points": 98,
    "podium": 4,
    "top_pct": 7,
    "pct_games": 21,
    "avg_placement_pct": 0.2348,
    "best_placement": 1,
    "best_name": "GIẢI GIAO LƯU CLUB"
  },
  "generated": "2026-12-03T01:11:23+00:00"
}
{
  "bands": {
    "champion": 1,
    "podium": 3,
    "top_10pct": 3,
    "top_quarter": 8,
    "rest": 6,
    "no_placement": 0
  },
  "median_pct": 0.1522,
  "with_placement": 21
}
{
  "by_time_class": {
    "blitz": {
      "arenas": 9,
      "wins": 26,
      "draws": 4,
      "losses": 18,
      "points": 0,
      "avg_placement_pct": 0.2412
    },
    "bullet": {
      "arenas": 10,
      "wins": 27,
      "draws": 2,
      "losses": 32,
      "points": 0,
      "avg_placement_pct": 0.2709
    },
    "daily": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_type": {
    "round_robin": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "swiss": {
      "arenas": 19,
      "wins": 53,
      "draws": 6,
      "losses": 50,
      "points": 0,
      "avg_placement_pct": 0.2569
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_status": {
    "withdrew": 4,
    "winner": 1,
    "eliminated": 2,
    "registered": 14
  }
}
{
  "by_year": {
    "0": 1,
    "2021": 10,
    "2022": 8,
    "2023": 1,
    "2025": 1
  },
  "biggest": [
    {
      "name": "2022-chess-com-daily-chess-championship",
      "slug": "2022-chess-com-daily-chess-championship",
      "total_players": 33633,
      "registered": 0,
      "placement": 110,
      "points": 79,
      "finish_date": ""
    },
    {
      "name": "Discord Việt Nam :)",
      "slug": "discord-viet-nam",
      "total_players": 250,
      "registered": 250,
      "placement": 12,
      "points": 19,
      "finish_date": "2023-08-16"
    },
    {
      "name": "3|0 Blitz",
      "slug": "30-blitz-5969941",
      "total_players": 144,
      "registered": 144,
      "placement": 2,
      "points": 0,
      "finish_date": "2025-10-03"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2840959",
      "total_players": 98,
      "registered": 98,
      "placement": 31,
      "points": 0,
      "finish_date": "2021-12-28"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865699",
      "total_players": 98,
      "registered": 98,
      "placement": 65,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2869249",
      "total_players": 92,
      "registered": 92,
      "placement": 14,
      "points": 0,
      "finish_date": "2022-01-12"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865743",
      "total_players": 90,
      "registered": 90,
      "placement": 11,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2839600",
      "total_players": 72,
      "registered": 72,
      "placement": 3,
      "points": 0,
      "finish_date": "2021-12-25"
    },
    {
      "name": "1|0 Bullet",
      "slug": "10-bullet-2840435",
      "total_players": 64,
      "registered": 64,
      "placement": 40,
      "points": 0,
      "finish_date": "2021-12-27"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2839585",
      "total_players": 54,
      "registered": 54,
      "placement": 10,
      "points": 0,
      "finish_date": "2021-12-25"
    }
  ]
}
Live/registered: 0
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_arenas.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_arenas_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
println!(
    "{}: {} finished arenas, {} points, record {}W-{}D-{}L",
    canonical,
    finished.len(),
    commas(totals.points),
    commas(totals.wins),
    commas(totals.draws),
    commas(totals.losses),
);
println!(
    "Podium: {}, top-10%: {}, median placement pct: {:.1}%",
    totals.podium,
    totals.top_pct,
    median_pct * 100.0,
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

println!("\n### {canonical} — Arenas\n");
let s = &summary;
let headline = md_table(
    &["Metric", "Value"],
    &[
        vec!["Finished arenas".into(), md_num(finished.len() as i64)],
        vec!["In progress".into(), md_num(jget(jget(s, "counts"), "in_progress").as_i64().unwrap_or(0))],
        vec!["Registered".into(), md_num(jget(jget(s, "counts"), "registered").as_i64().unwrap_or(0))],
        vec!["Points".into(), md_num(totals.points)],
        vec!["W / D / L".into(), format!("{} / {} / {}", md_num(totals.wins), md_num(totals.draws), md_num(totals.losses))],
        vec!["Podium finishes".into(), md_num(totals.podium)],
        vec!["Top-10% finishes".into(), format!("{} of {}", md_num(totals.top_pct), md_num(totals.pct_n))],
        vec!["Median placement".into(), format!("{:.1}%", median_pct * 100.0)],
        vec!["Best placement".into(), if totals.best_placement == i64::MAX { "-".into() } else { format!("{} — {}", totals.best_placement, totals.best_name) }],
    ],
);
println!("{headline}");

if let Some(obj) = jget(&breakdowns, "by_time_class").as_object() {
    let mut keys: Vec<&String> = obj.keys().collect();
    keys.sort();
    let rows: Vec<Vec<String>> = keys
        .iter()
        .map(|k| {
            let v = &obj[*k];
            vec![
                (*k).clone(),
                md_num(jget(v, "arenas").as_i64().unwrap_or(0)),
                md_num(jget(v, "wins").as_i64().unwrap_or(0)),
                md_num(jget(v, "draws").as_i64().unwrap_or(0)),
                md_num(jget(v, "losses").as_i64().unwrap_or(0)),
                md_num(jget(v, "points").as_i64().unwrap_or(0)),
                format!("{:.1}%", jget(v, "avg_placement_pct").as_f64().unwrap_or(0.0) * 100.0),
            ]
        })
        .collect();
    if !rows.is_empty() {
        println!("\n### By time class\n");
        println!("{}", md_table(&["Time class", "Arenas", "W", "D", "L", "Points", "Avg placement %"], &rows));
    }
}

if let Some(big) = jget(&timeline, "biggest").as_array() {
    let rows: Vec<Vec<String>> = big
        .iter()
        .map(|b| {
            vec![
                jstr(b, "name").to_string(),
                md_num(jget(b, "total_players").as_i64().unwrap_or(0)),
                jget(b, "placement").as_i64().map(|p| p.to_string()).unwrap_or_else(|| "-".into()),
                md_num(jget(b, "points").as_i64().unwrap_or(0)),
                jstr(b, "finish_date").to_string(),
            ]
        })
        .collect();
    if !rows.is_empty() {
        println!("\n### Biggest fields\n");
        println!("{}", md_table(&["Arena", "Players", "Placement", "Points", "Finished"], &rows));
    }
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
Details fetched: 20
Finished with details: 20
Finished without details: 1
{
  "player": "redeyesdarknessmetaldrago",
  "counts": {
    "finished": 21,
    "in_progress": 0,
    "registered": 0
  },
  "totals": {
    "wins": 69,
    "draws": 9,
    "losses": 57,
    "points": 98,
    "podium": 4,
    "top_pct": 7,
    "pct_games": 21,
    "avg_placement_pct": 0.2348,
    "best_placement": 1,
    "best_name": "GIẢI GIAO LƯU CLUB"
  },
  "generated": "2026-12-03T01:11:26+00:00"
}
{
  "bands": {
    "champion": 1,
    "podium": 3,
    "top_10pct": 3,
    "top_quarter": 8,
    "rest": 6,
    "no_placement": 0
  },
  "median_pct": 0.1522,
  "with_placement": 21
}
{
  "by_time_class": {
    "blitz": {
      "arenas": 9,
      "wins": 26,
      "draws": 4,
      "losses": 18,
      "points": 0,
      "avg_placement_pct": 0.2412
    },
    "bullet": {
      "arenas": 10,
      "wins": 27,
      "draws": 2,
      "losses": 32,
      "points": 0,
      "avg_placement_pct": 0.2709
    },
    "daily": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_type": {
    "round_robin": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "swiss": {
      "arenas": 19,
      "wins": 53,
      "draws": 6,
      "losses": 50,
      "points": 0,
      "avg_placement_pct": 0.2569
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_status": {
    "registered": 14,
    "winner": 1,
    "eliminated": 2,
    "withdrew": 4
  }
}
{
  "by_year": {
    "0": 1,
    "2021": 10,
    "2022": 8,
    "2023": 1,
    "2025": 1
  },
  "biggest": [
    {
      "name": "2022-chess-com-daily-chess-championship",
      "slug": "2022-chess-com-daily-chess-championship",
      "total_players": 33633,
      "registered": 0,
      "placement": 110,
      "points": 79,
      "finish_date": ""
    },
    {
      "name": "Discord Việt Nam :)",
      "slug": "discord-viet-nam",
      "total_players": 250,
      "registered": 250,
      "placement": 12,
      "points": 19,
      "finish_date": "2023-08-16"
    },
    {
      "name": "3|0 Blitz",
      "slug": "30-blitz-5969941",
      "total_players": 144,
      "registered": 144,
      "placement": 2,
      "points": 0,
      "finish_date": "2025-10-03"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2840959",
      "total_players": 98,
      "registered": 98,
      "placement": 31,
      "points": 0,
      "finish_date": "2021-12-28"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865699",
      "total_players": 98,
      "registered": 98,
      "placement": 65,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2869249",
      "total_players": 92,
      "registered": 92,
      "placement": 14,
      "points": 0,
      "finish_date": "2022-01-12"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865743",
      "total_players": 90,
      "registered": 90,
      "placement": 11,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2839600",
      "total_players": 72,
      "registered": 72,
      "placement": 3,
      "points": 0,
      "finish_date": "2021-12-25"
    },
    {
      "name": "1|0 Bullet",
      "slug": "10-bullet-2840435",
      "total_players": 64,
      "registered": 64,
      "placement": 40,
      "points": 0,
      "finish_date": "2021-12-27"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2839585",
      "total_players": 54,
      "registered": 54,
      "placement": 10,
      "points": 0,
      "finish_date": "2021-12-25"
    }
  ]
}
Live/registered: 0
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_arenas.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_arenas_summary.json
redeyesdarknessmetaldrago: 21 finished arenas, 98 points, record 69W-9D-57L
Podium: 4, top-10%: 7, median placement pct: 15.2%

### redeyesdarknessmetaldrago — Arenas

| Metric | Value |
| --- | --- |
| Finished arenas | 21 |
| In progress | 0 |
| Registered | 0 |
| Points | 98 |
| W / D / L | 69 / 9 / 57 |
| Podium finishes | 4 |
| Top-10% finishes | 7 of 21 |
| Median placement | 15.2% |
| Best placement | 1 — GIẢI GIAO LƯU CLUB |


### By time class

| Time class | Arenas | W | D | L | Points | Avg placement % |
| --- | --- | --- | --- | --- | --- | --- |
| blitz | 9 | 26 | 4 | 18 | 0 | 24.1% |
| bullet | 10 | 27 | 2 | 32 | 0 | 27.1% |
| daily | 1 | 1 | 0 | 3 | 19 | 4.8% |
| unknown | 1 | 15 | 3 | 4 | 79 | 0.3% |


### Biggest fields

| Arena | Players | Placement | Points | Finished |
| --- | --- | --- | --- | --- |
| 2022-chess-com-daily-chess-championship | 33,633 | 110 | 79 |  |
| Discord Việt Nam :) | 250 | 12 | 19 | 2023-08-16 |
| 3|0 Blitz | 144 | 2 | 0 | 2025-10-03 |
| 5|0 Blitz | 98 | 31 | 0 | 2021-12-28 |
| 5|0 Blitz | 98 | 65 | 0 | 2022-01-05 |
| 2|1 Bullet | 92 | 14 | 0 | 2022-01-12 |
| 5|0 Blitz | 90 | 11 | 0 | 2022-01-05 |
| 5|0 Blitz | 72 | 3 | 0 | 2021-12-25 |
| 1|0 Bullet | 64 | 40 | 0 | 2021-12-27 |
| 2|1 Bullet | 54 | 10 | 0 | 2021-12-25 |
```

## How it works

- `GET /player/{user}` resolves the canonical lowercase username;
  `GET /player/{user}/tournaments` returns `finished`, `in_progress` and
  `registered` lists with the player's W/D/L, points, placement and field size
  per Arena.
- `GET /tournament/{slug}` (slug taken from each entry's `@id`) adds the
  settings: tournament `type`, `time_class`, `time_control`,
  `registered_user_count`, `total_rounds`, `creator` and `finish_time`.
- Placement percentiles (`placement / total_players`) normalise across field
  sizes; bands, breakdowns and the year timeline are pure aggregation over the
  joined rows.
- Payloads: `data/<user>_arenas.json` (full report) and
  `data/<user>_arenas_summary.json` (aggregates only).

Honest gaps: the API exposes no per-round games or per-round ratings inside an
Arena — `players` carries only `username` and `status` — so this notebook
analyses results and metadata, not the games. In-progress and registered Arenas
are listed but excluded from aggregates.
