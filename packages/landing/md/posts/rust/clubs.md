---
title: 'chess.com Clubs (Rust Version)'
description: 'A Chess.com club portfolio — membership history, club sizes, activity and how each club's average rating compares to yours, from the public API.'
author: 'hieudoan'
date: '2026-12-01'
order: 6
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'clubs']
---

# chess.com Clubs

Chess.com Clubs are persistent communities — country groups, city clubs, themed
societies — with their own member counts, average ratings and activity feeds.
This notebook rebuilds a player's club portfolio from the public chess.com API:

- **Membership log** — every club joined, with join date and the club's current
  size, average daily rating and last-activity timestamp.
- **Club profiles** — `GET /club/{slug}` detail for each membership: member
  count, average daily rating, country, creation date, admins and visibility.
- **Size ranking** — the biggest clubs by `members_count`, and where the
  player's memberships sit in that distribution.
- **Activity check** — which clubs are alive (`last_activity`) versus dormant,
  and how recently each was joined.
- **Rating context** — each club's `average_daily_rating` compared to the
  player's own daily rating.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: the public API does not expose a club's member list or per-member
stats, so this notebook analyses club-level metadata only — no club standings,
no club games, no member overlap between clubs.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `MAX_WORKERS` bounds the parallel club detail fetches;
`RECENT_DAYS` defines "active" for the last-activity check; `DATA_DIR` is where
payloads are written.

Helpers match the other chess.com notebooks: `jget`/`jstr`/`ji64` are typed JSON
accessors, `civil_from_days`/`ymd_hms`/`iso_now` do date math without chrono,
`commas` formats thousands, `get_json` is the GET wrapper, and `fmt_date`
renders epoch seconds as `YYYY-MM-DD`.

```rust
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use serde_json::json;

const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const MAX_WORKERS: usize = 8;
const RECENT_DAYS: i64 = 90;   // club last_activity within this = "active"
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

fn now_ts() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs() as i64
}

fn iso_now() -> String {
    let (y, mo, d, h, mi, s) = ymd_hms(now_ts());
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}+00:00")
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
JSON decoding. `get_json_opt` returns `None` on failure so a single dead club
link cannot abort the notebook.

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-clubs-notebook/0.1")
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

### `fmt_date` and `slug_of`

`fmt_date` renders epoch seconds as `YYYY-MM-DD` for join/activity timestamps.
`slug_of` extracts the club slug — the last path segment — from either the `url`
or `@id` field, since the list endpoint returns chess.com page URLs while the
detail endpoint lives under `/pub/club/{slug}`.

```rust
fn fmt_date(seconds: i64) -> String {
    let (y, m, d, ..) = ymd_hms(seconds);
    format!("{y:04}-{m:02}-{d:02}")
}

fn slug_of(url: &str) -> String {
    url.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_string()
}
```

## Fetch the membership list

`GET /player/{user}` resolves the canonical username, then
`GET /player/{user}/clubs` returns the `clubs` array — each entry has `name`,
`url`, `icon`, `joined` (epoch seconds) and `last_activity` as seen by the
player. The player's current daily rating is pulled from `/player/{user}/stats`
for the rating-context comparison later.

```rust
let profile = get_json(&format!("{BASE}/player/{USER}"));
let canonical = profile
    .get("username")
    .and_then(|v| v.as_str())
    .unwrap_or(USER)
    .to_string();
println!("Player: {} ({})", canonical, jstr(&profile, "name"));

let stats = get_json(&format!("{BASE}/player/{canonical}/stats"));
let daily_rating = jget(jget(&stats, "chess_daily"), "last")
    .get("rating")
    .and_then(|v| v.as_i64())
    .unwrap_or(0);
println!("Daily rating: {}", daily_rating);

let resp = get_json(&format!("{BASE}/player/{canonical}/clubs"));

#[derive(Clone)]
struct Membership {
    slug: String,
    name: String,
    url: String,
    icon: String,
    joined: i64,
    joined_date: String,
}

let mut memberships: Vec<Membership> = jget(&resp, "clubs")
    .as_array()
    .map(|clubs| {
        clubs
            .iter()
            .map(|c| {
                let url = jstr(c, "url").to_string();
                let joined = ji64(c, "joined").unwrap_or(0);
                Membership {
                    slug: slug_of(&url),
                    name: jstr(c, "name").to_string(),
                    url,
                    icon: jstr(c, "icon").to_string(),
                    joined,
                    joined_date: if joined == 0 { String::new() } else { fmt_date(joined) },
                }
            })
            .collect()
    })
    .unwrap_or_default();
memberships.sort_by(|a, b| b.joined.cmp(&a.joined));
println!("Clubs: {}", memberships.len());
for m in &memberships {
    println!("  {} (joined {})", m.name, m.joined_date);
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
```

## Fetch club details

`GET /club/{slug}` returns the public club profile: `club_id`, `members_count`,
`average_daily_rating`, `country` (a country API URL — the two-letter code is
its last segment), `created`, `last_activity`, `admin` usernames, `visibility`
and `description`. All memberships are fetched in parallel; failures degrade to
`None` and the row keeps only its list data.

```rust
#[derive(Clone, Default)]
struct ClubDetail {
    club_id: i64,
    members_count: i64,
    avg_daily_rating: i64,
    country: String,
    created_date: String,
    last_activity: i64,
    last_activity_date: String,
    admins: i64,
    visibility: String,
    description: String,
}

fn country_code(country_url: &str) -> String {
    slug_of(country_url).to_uppercase()
}

fn fetch_club(slug: &str) -> Option<ClubDetail> {
    let d = get_json_opt(&format!("{BASE}/club/{slug}"))?;
    let created = ji64(&d, "created").unwrap_or(0);
    let last_act = ji64(&d, "last_activity").unwrap_or(0);
    Some(ClubDetail {
        club_id: ji64(&d, "club_id").unwrap_or(0),
        members_count: ji64(&d, "members_count").unwrap_or(0),
        avg_daily_rating: ji64(&d, "average_daily_rating").unwrap_or(0),
        country: country_code(jstr(&d, "country")),
        created_date: if created == 0 { String::new() } else { fmt_date(created) },
        last_activity: last_act,
        last_activity_date: if last_act == 0 { String::new() } else { fmt_date(last_act) },
        admins: jget(&d, "admin").as_array().map(|a| a.len() as i64).unwrap_or(0),
        visibility: jstr(&d, "visibility").to_string(),
        description: jstr(&d, "description").to_string(),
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

let slugs: Vec<String> = memberships.iter().map(|m| m.slug.clone()).collect();
let details: Vec<Option<ClubDetail>> = par_map(&slugs, MAX_WORKERS, |s| fetch_club(s));
println!("Details fetched: {}", details.iter().flatten().count());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
Details fetched: 5
```

## Join memberships with details

Each `Membership` is paired with its `ClubDetail`. `size_rank` is the club's
position when all memberships are sorted by `members_count` descending — rank 1
is the biggest club the player belongs to. `days_since_activity` measures club
dormancy against `now_ts()`.

```rust
struct Row {
    m: Membership,
    d: Option<ClubDetail>,
    size_rank: i64,
}

// Rank by member count (clubs without detail sort last).
let mut order: Vec<usize> = (0..memberships.len()).collect();
order.sort_by(|&a, &b| {
    let ma = details.get(a).and_then(|d| d.as_ref()).map(|d| d.members_count).unwrap_or(0);
    let mb = details.get(b).and_then(|d| d.as_ref()).map(|d| d.members_count).unwrap_or(0);
    mb.cmp(&ma)
});
let mut rank_of = vec![0i64; memberships.len()];
for (pos, &idx) in order.iter().enumerate() {
    rank_of[idx] = pos as i64 + 1;
}

let rows: Vec<Row> = memberships
    .iter()
    .enumerate()
    .map(|(i, m)| Row {
        m: m.clone(),
        d: details.get(i).cloned().flatten(),
        size_rank: rank_of[i],
    })
    .collect();

let now = now_ts();
fn days_since(ts: i64, now: i64) -> i64 {
    if ts == 0 { -1 } else { (now - ts).div_euclid(86400) }
}
println!("Rows: {}", rows.len());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
Details fetched: 5
Rows: 5
```

## Headline summary

`summary` is the small payload a mini-app would render: club count, active vs
dormant split (`RECENT_DAYS` window on the club's own `last_activity`), total
members across memberships, the largest club, and the player's daily rating for
context.

```rust
let mut total_members = 0i64;
let mut active = 0i64;
let mut biggest: Option<&Row> = None;
for r in &rows {
    if let Some(d) = &r.d {
        total_members += d.members_count;
        if days_since(d.last_activity, now) >= 0 && days_since(d.last_activity, now) <= RECENT_DAYS {
            active += 1;
        }
        if biggest.map(|b| d.members_count > b.d.as_ref().map(|x| x.members_count).unwrap_or(0)).unwrap_or(true) {
            biggest = Some(r);
        }
    }
}

let summary = json!({
    "player": canonical.as_str(),
    "daily_rating": daily_rating,
    "clubs": rows.len(),
    "with_details": rows.iter().filter(|r| r.d.is_some()).count(),
    "active": active,
    "dormant": rows.iter().filter(|r| r.d.is_some()).count() as i64 - active,
    "total_members": total_members,
    "largest": biggest.map(|r| json!({
        "name": r.m.name.as_str(),
        "members": r.d.as_ref().map(|d| d.members_count).unwrap_or(0),
    })),
    "generated": iso_now(),
});
println!("{}", serde_json::to_string_pretty(&summary).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
Details fetched: 5
Rows: 5
{
  "player": "redeyesdarknessmetaldrago",
  "daily_rating": 1273,
  "clubs": 5,
  "with_details": 5,
  "active": 2,
  "dormant": 3,
  "total_members": 254367,
  "largest": {
    "name": "Chess.com Community",
    "members": 207581
  },
  "generated": "2026-12-03T01:11:55+00:00"
}
```

## Club table

`clubs_table` is the per-club breakdown sorted by size rank: name, slug, member
count, size rank, club country, average daily rating (with the delta vs the
player's own daily rating), creation date, last activity and days since active,
admin count, visibility and join date.

```rust
let clubs_table: Vec<serde_json::Value> = rows
    .iter()
    .map(|r| {
        let d = r.d.as_ref();
        let members = d.map(|x| x.members_count).unwrap_or(0);
        let avg = d.map(|x| x.avg_daily_rating).unwrap_or(0);
        json!({
            "name": r.m.name.as_str(),
            "slug": r.m.slug.as_str(),
            "url": r.m.url.as_str(),
            "members": members,
            "size_rank": r.size_rank,
            "country": d.map(|x| x.country.as_str()).unwrap_or(""),
            "avg_daily_rating": avg,
            "rating_delta": if avg == 0 || daily_rating == 0 { serde_json::Value::Null } else { json!(daily_rating - avg) },
            "created": d.map(|x| x.created_date.as_str()).unwrap_or(""),
            "last_activity": d.map(|x| x.last_activity_date.as_str()).unwrap_or(""),
            "days_since_activity": d.map(|x| days_since(x.last_activity, now)).unwrap_or(-1),
            "admins": d.map(|x| x.admins).unwrap_or(0),
            "visibility": d.map(|x| x.visibility.as_str()).unwrap_or(""),
            "joined": r.m.joined_date.as_str(),
        })
    })
    .collect();
println!("{}", serde_json::to_string_pretty(&clubs_table).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
Details fetched: 5
Rows: 5
{
  "player": "redeyesdarknessmetaldrago",
  "daily_rating": 1273,
  "clubs": 5,
  "with_details": 5,
  "active": 2,
  "dormant": 3,
  "total_members": 254367,
  "largest": {
    "name": "Chess.com Community",
    "members": 207581
  },
  "generated": "2026-12-03T01:11:57+00:00"
}
[
  {
    "name": "Chess.com Community",
    "slug": "chess-com-community",
    "url": "https://www.chess.com/club/chess-com-community",
    "members": 207581,
    "size_rank": 1,
    "country": "XX",
    "avg_daily_rating": 0,
    "rating_delta": null,
    "created": "2023-05-18",
    "last_activity": "2026-12-02",
    "days_since_activity": 0,
    "admins": 17,
    "visibility": "public",
    "joined": "2025-05-06"
  },
  {
    "name": "Chess.com Developer Community",
    "slug": "chess-com-developer-community",
    "url": "https://www.chess.com/club/chess-com-developer-community",
    "members": 23551,
    "size_rank": 2,
    "country": "XX",
    "avg_daily_rating": 867,
    "rating_delta": 406,
    "created": "2017-07-17",
    "last_activity": "2024-12-16",
    "days_since_activity": 716,
    "admins": 6,
    "visibility": "public",
    "joined": "2023-01-19"
  },
  {
    "name": "RMIT Chess Club Vietnam",
    "slug": "rmit-chess-club-vietnam",
    "url": "https://www.chess.com/club/rmit-chess-club-vietnam",
    "members": 23,
    "size_rank": 5,
    "country": "VN",
    "avg_daily_rating": 1044,
    "rating_delta": 229,
    "created": "2022-10-20",
    "last_activity": "2022-10-20",
    "days_since_activity": 1504,
    "admins": 1,
    "visibility": "private",
    "joined": "2022-10-20"
  },
  {
    "name": "Rapid chess club",
    "slug": "rapid-chess-club-1",
    "url": "https://www.chess.com/club/rapid-chess-club-1",
    "members": 167,
    "size_rank": 4,
    "country": "VN",
    "avg_daily_rating": 941,
    "rating_delta": 332,
    "created": "2022-03-28",
    "last_activity": "2023-09-25",
    "days_since_activity": 1164,
    "admins": 2,
    "visibility": "public",
    "joined": "2022-09-13"
  },
  {
    "name": "Vietnam Group",
    "slug": "vietnam-group",
    "url": "https://www.chess.com/club/vietnam-group",
    "members": 23045,
    "size_rank": 3,
    "country": "VN",
    "avg_daily_rating": 739,
    "rating_delta": 534,
    "created": "2009-01-06",
    "last_activity": "2026-10-22",
    "days_since_activity": 41,
    "admins": 5,
    "visibility": "public",
    "joined": "2022-08-22"
  }
]
```

## By country and activity

`by_country` counts memberships per club country (from the detail endpoint's
country URL). `activity_buckets` groups clubs by recency of `last_activity`:
active within `RECENT_DAYS`, quiet within a year, or dormant beyond that.

```rust
let mut by_country: HashMap<String, i64> = HashMap::new();
let mut buckets: HashMap<String, i64> = HashMap::new();
for r in &rows {
    if let Some(d) = &r.d {
        if d.country.is_empty() {
            *by_country.entry("unknown".to_string()).or_insert(0) += 1;
        } else {
            *by_country.entry(d.country.clone()).or_insert(0) += 1;
        }
        let days = days_since(d.last_activity, now);
        let b = if days <= RECENT_DAYS {
            "active"
        } else if days <= 365 {
            "quiet"
        } else {
            "dormant"
        };
        *buckets.entry(b.to_string()).or_insert(0) += 1;
    }
}
let mut countries: Vec<String> = by_country.keys().cloned().collect();
countries.sort();
let by_country_json: serde_json::Map<String, serde_json::Value> = countries
    .iter()
    .map(|c| (c.clone(), json!(by_country[c])))
    .collect();

let breakdowns = json!({
    "by_country": by_country_json,
    "activity": buckets,
});
println!("{}", serde_json::to_string_pretty(&breakdowns).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
Details fetched: 5
Rows: 5
{
  "player": "redeyesdarknessmetaldrago",
  "daily_rating": 1273,
  "clubs": 5,
  "with_details": 5,
  "active": 2,
  "dormant": 3,
  "total_members": 254367,
  "largest": {
    "name": "Chess.com Community",
    "members": 207581
  },
  "generated": "2026-12-03T01:11:58+00:00"
}
[
  {
    "name": "Chess.com Community",
    "slug": "chess-com-community",
    "url": "https://www.chess.com/club/chess-com-community",
    "members": 207581,
    "size_rank": 1,
    "country": "XX",
    "avg_daily_rating": 0,
    "rating_delta": null,
    "created": "2023-05-18",
    "last_activity": "2026-12-02",
    "days_since_activity": 0,
    "admins": 17,
    "visibility": "public",
    "joined": "2025-05-06"
  },
  {
    "name": "Chess.com Developer Community",
    "slug": "chess-com-developer-community",
    "url": "https://www.chess.com/club/chess-com-developer-community",
    "members": 23551,
    "size_rank": 2,
    "country": "XX",
    "avg_daily_rating": 867,
    "rating_delta": 406,
    "created": "2017-07-17",
    "last_activity": "2024-12-16",
    "days_since_activity": 716,
    "admins": 6,
    "visibility": "public",
    "joined": "2023-01-19"
  },
  {
    "name": "RMIT Chess Club Vietnam",
    "slug": "rmit-chess-club-vietnam",
    "url": "https://www.chess.com/club/rmit-chess-club-vietnam",
    "members": 23,
    "size_rank": 5,
    "country": "VN",
    "avg_daily_rating": 1044,
    "rating_delta": 229,
    "created": "2022-10-20",
    "last_activity": "2022-10-20",
    "days_since_activity": 1504,
    "admins": 1,
    "visibility": "private",
    "joined": "2022-10-20"
  },
  {
    "name": "Rapid chess club",
    "slug": "rapid-chess-club-1",
    "url": "https://www.chess.com/club/rapid-chess-club-1",
    "members": 167,
    "size_rank": 4,
    "country": "VN",
    "avg_daily_rating": 941,
    "rating_delta": 332,
    "created": "2022-03-28",
    "last_activity": "2023-09-25",
    "days_since_activity": 1164,
    "admins": 2,
    "visibility": "public",
    "joined": "2022-09-13"
  },
  {
    "name": "Vietnam Group",
    "slug": "vietnam-group",
    "url": "https://www.chess.com/club/vietnam-group",
    "members": 23045,
    "size_rank": 3,
    "country": "VN",
    "avg_daily_rating": 739,
    "rating_delta": 534,
    "created": "2009-01-06",
    "last_activity": "2026-10-22",
    "days_since_activity": 41,
    "admins": 5,
    "visibility": "public",
    "joined": "2022-08-22"
  }
]
{
  "by_country": {
    "VN": 3,
    "XX": 2
  },
  "activity": {
    "active": 2,
    "dormant": 3
  }
}
```

## Join timeline

`join_timeline` counts memberships per join year — when the player accumulated
clubs — plus the most recent join date overall.

```rust
let mut by_join_year: HashMap<i64, i64> = HashMap::new();
for r in &rows {
    if r.m.joined > 0 {
        let (y, ..) = ymd_hms(r.m.joined);
        *by_join_year.entry(y).or_insert(0) += 1;
    }
}
let mut jyears: Vec<i64> = by_join_year.keys().copied().collect();
jyears.sort();
let join_timeline: serde_json::Map<String, serde_json::Value> = jyears
    .iter()
    .map(|y| (y.to_string(), json!(by_join_year[y])))
    .collect();
println!("{}", serde_json::to_string_pretty(&join_timeline).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
Details fetched: 5
Rows: 5
{
  "player": "redeyesdarknessmetaldrago",
  "daily_rating": 1273,
  "clubs": 5,
  "with_details": 5,
  "active": 2,
  "dormant": 3,
  "total_members": 254367,
  "largest": {
    "name": "Chess.com Community",
    "members": 207581
  },
  "generated": "2026-12-03T01:12:00+00:00"
}
[
  {
    "name": "Chess.com Community",
    "slug": "chess-com-community",
    "url": "https://www.chess.com/club/chess-com-community",
    "members": 207581,
    "size_rank": 1,
    "country": "XX",
    "avg_daily_rating": 0,
    "rating_delta": null,
    "created": "2023-05-18",
    "last_activity": "2026-12-02",
    "days_since_activity": 0,
    "admins": 17,
    "visibility": "public",
    "joined": "2025-05-06"
  },
  {
    "name": "Chess.com Developer Community",
    "slug": "chess-com-developer-community",
    "url": "https://www.chess.com/club/chess-com-developer-community",
    "members": 23551,
    "size_rank": 2,
    "country": "XX",
    "avg_daily_rating": 867,
    "rating_delta": 406,
    "created": "2017-07-17",
    "last_activity": "2024-12-16",
    "days_since_activity": 716,
    "admins": 6,
    "visibility": "public",
    "joined": "2023-01-19"
  },
  {
    "name": "RMIT Chess Club Vietnam",
    "slug": "rmit-chess-club-vietnam",
    "url": "https://www.chess.com/club/rmit-chess-club-vietnam",
    "members": 23,
    "size_rank": 5,
    "country": "VN",
    "avg_daily_rating": 1044,
    "rating_delta": 229,
    "created": "2022-10-20",
    "last_activity": "2022-10-20",
    "days_since_activity": 1504,
    "admins": 1,
    "visibility": "private",
    "joined": "2022-10-20"
  },
  {
    "name": "Rapid chess club",
    "slug": "rapid-chess-club-1",
    "url": "https://www.chess.com/club/rapid-chess-club-1",
    "members": 167,
    "size_rank": 4,
    "country": "VN",
    "avg_daily_rating": 941,
    "rating_delta": 332,
    "created": "2022-03-28",
    "last_activity": "2023-09-25",
    "days_since_activity": 1164,
    "admins": 2,
    "visibility": "public",
    "joined": "2022-09-13"
  },
  {
    "name": "Vietnam Group",
    "slug": "vietnam-group",
    "url": "https://www.chess.com/club/vietnam-group",
    "members": 23045,
    "size_rank": 3,
    "country": "VN",
    "avg_daily_rating": 739,
    "rating_delta": 534,
    "created": "2009-01-06",
    "last_activity": "2026-10-22",
    "days_since_activity": 41,
    "admins": 5,
    "visibility": "public",
    "joined": "2022-08-22"
  }
]
{
  "by_country": {
    "VN": 3,
    "XX": 2
  },
  "activity": {
    "active": 2,
    "dormant": 3
  }
}
{
  "2022": 3,
  "2023": 1,
  "2025": 1
}
```

## Write the payloads

Two JSON files under `data/`: `{user}_clubs.json` is the full report — every
membership joined with its club detail, headline summary, table, breakdowns and
join timeline — while `{user}_clubs_summary.json` is the slim aggregate a static
mini-app would consume.

```rust
let slug = canonical.to_lowercase().replace(|c: char| !c.is_ascii_alphanumeric(), "");

let clubs_json: Vec<serde_json::Value> = rows
    .iter()
    .map(|r| {
        let d = r.d.as_ref();
        json!({
            "name": r.m.name.as_str(),
            "slug": r.m.slug.as_str(),
            "url": r.m.url.as_str(),
            "icon": r.m.icon.as_str(),
            "joined": r.m.joined_date.as_str(),
            "members": d.map(|x| x.members_count).unwrap_or(0),
            "size_rank": r.size_rank,
            "club_id": d.map(|x| x.club_id).unwrap_or(0),
            "country": d.map(|x| x.country.as_str()).unwrap_or(""),
            "avg_daily_rating": d.map(|x| x.avg_daily_rating).unwrap_or(0),
            "created": d.map(|x| x.created_date.as_str()).unwrap_or(""),
            "last_activity": d.map(|x| x.last_activity_date.as_str()).unwrap_or(""),
            "admins": d.map(|x| x.admins).unwrap_or(0),
            "visibility": d.map(|x| x.visibility.as_str()).unwrap_or(""),
            "description": d.map(|x| x.description.as_str()).unwrap_or(""),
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
    "clubs": clubs_json,
    "table": clubs_table,
    "breakdowns": breakdowns,
    "join_timeline": join_timeline,
});

let out = data_dir.join(format!("{slug}_clubs.json"));
std::fs::write(&out, serde_json::to_string_pretty(&payload).unwrap() + "
").unwrap();
println!("{}", out.display());

let slim = json!({
    "player": canonical.as_str(),
    "summary": jget(&payload, "summary"),
    "breakdowns": jget(&payload, "breakdowns"),
});
let out2 = data_dir.join(format!("{slug}_clubs_summary.json"));
std::fs::write(&out2, serde_json::to_string_pretty(&slim).unwrap() + "
").unwrap();
println!("{}", out2.display());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
Details fetched: 5
Rows: 5
{
  "player": "redeyesdarknessmetaldrago",
  "daily_rating": 1273,
  "clubs": 5,
  "with_details": 5,
  "active": 2,
  "dormant": 3,
  "total_members": 254367,
  "largest": {
    "name": "Chess.com Community",
    "members": 207581
  },
  "generated": "2026-12-03T01:12:01+00:00"
}
[
  {
    "name": "Chess.com Community",
    "slug": "chess-com-community",
    "url": "https://www.chess.com/club/chess-com-community",
    "members": 207581,
    "size_rank": 1,
    "country": "XX",
    "avg_daily_rating": 0,
    "rating_delta": null,
    "created": "2023-05-18",
    "last_activity": "2026-12-02",
    "days_since_activity": 0,
    "admins": 17,
    "visibility": "public",
    "joined": "2025-05-06"
  },
  {
    "name": "Chess.com Developer Community",
    "slug": "chess-com-developer-community",
    "url": "https://www.chess.com/club/chess-com-developer-community",
    "members": 23551,
    "size_rank": 2,
    "country": "XX",
    "avg_daily_rating": 867,
    "rating_delta": 406,
    "created": "2017-07-17",
    "last_activity": "2024-12-16",
    "days_since_activity": 716,
    "admins": 6,
    "visibility": "public",
    "joined": "2023-01-19"
  },
  {
    "name": "RMIT Chess Club Vietnam",
    "slug": "rmit-chess-club-vietnam",
    "url": "https://www.chess.com/club/rmit-chess-club-vietnam",
    "members": 23,
    "size_rank": 5,
    "country": "VN",
    "avg_daily_rating": 1044,
    "rating_delta": 229,
    "created": "2022-10-20",
    "last_activity": "2022-10-20",
    "days_since_activity": 1504,
    "admins": 1,
    "visibility": "private",
    "joined": "2022-10-20"
  },
  {
    "name": "Rapid chess club",
    "slug": "rapid-chess-club-1",
    "url": "https://www.chess.com/club/rapid-chess-club-1",
    "members": 167,
    "size_rank": 4,
    "country": "VN",
    "avg_daily_rating": 941,
    "rating_delta": 332,
    "created": "2022-03-28",
    "last_activity": "2023-09-25",
    "days_since_activity": 1164,
    "admins": 2,
    "visibility": "public",
    "joined": "2022-09-13"
  },
  {
    "name": "Vietnam Group",
    "slug": "vietnam-group",
    "url": "https://www.chess.com/club/vietnam-group",
    "members": 23045,
    "size_rank": 3,
    "country": "VN",
    "avg_daily_rating": 739,
    "rating_delta": 534,
    "created": "2009-01-06",
    "last_activity": "2026-10-22",
    "days_since_activity": 41,
    "admins": 5,
    "visibility": "public",
    "joined": "2022-08-22"
  }
]
{
  "by_country": {
    "VN": 3,
    "XX": 2
  },
  "activity": {
    "active": 2,
    "dormant": 3
  }
}
{
  "2022": 3,
  "2023": 1,
  "2025": 1
}
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_clubs.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_clubs_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
println!(
    "{}: {} clubs, {} members total, {} active",
    canonical,
    rows.len(),
    commas(total_members),
    active,
);
if let Some(b) = biggest {
    println!(
        "Largest: {} ({} members, avg daily {})",
        b.m.name,
        b.d.as_ref().map(|d| commas(d.members_count)).unwrap_or_default(),
        b.d.as_ref().map(|d| d.avg_daily_rating).unwrap_or(0),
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

println!("\n### {canonical} — Clubs\n");
let s = &summary;
let largest = jget(s, "largest");
let headline = md_table(
    &["Metric", "Value"],
    &[
        vec!["Clubs".into(), md_num(rows.len() as i64)],
        vec!["With details".into(), md_num(jget(s, "with_details").as_i64().unwrap_or(0))],
        vec!["Active (90d)".into(), md_num(active)],
        vec!["Dormant".into(), md_num(jget(s, "dormant").as_i64().unwrap_or(0))],
        vec!["Total members".into(), md_num(total_members)],
        vec!["Daily rating".into(), if daily_rating > 0 { daily_rating.to_string() } else { "-".into() }],
        vec!["Largest club".into(), if largest.is_null() { "-".into() } else { format!("{} ({} members)", jstr(largest, "name"), md_num(jget(largest, "members").as_i64().unwrap_or(0))) }],
    ],
);
println!("{headline}");

let mut sorted_clubs = clubs_table.clone();
sorted_clubs.sort_by_key(|c| jget(c, "size_rank").as_i64().unwrap_or(0));
let rows_out: Vec<Vec<String>> = sorted_clubs
    .iter()
    .take(15)
    .map(|c| {
        let delta = jget(c, "rating_delta");
        vec![
            jstr(c, "name").to_string(),
            md_num(jget(c, "members").as_i64().unwrap_or(0)),
            md_num(jget(c, "size_rank").as_i64().unwrap_or(0)),
            {
                let co = jstr(c, "country");
                if co.is_empty() { "-".into() } else { co.to_string() }
            },
            {
                let r = jget(c, "avg_daily_rating").as_i64().unwrap_or(0);
                if r > 0 { r.to_string() } else { "-".into() }
            },
            if delta.is_null() { "-".into() } else { format!("{:+}", delta.as_i64().unwrap_or(0)) },
            {
                let la = jstr(c, "last_activity");
                if la.is_empty() { "-".into() } else { la.to_string() }
            },
        ]
    })
    .collect();
if !rows_out.is_empty() {
    println!("\n### Top clubs by size\n");
    println!("{}", md_table(&["Club", "Members", "Rank", "Country", "Avg daily", "Δ vs you", "Last activity"], &rows_out));
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
Details fetched: 5
Rows: 5
{
  "player": "redeyesdarknessmetaldrago",
  "daily_rating": 1273,
  "clubs": 5,
  "with_details": 5,
  "active": 2,
  "dormant": 3,
  "total_members": 254367,
  "largest": {
    "name": "Chess.com Community",
    "members": 207581
  },
  "generated": "2026-12-03T01:12:02+00:00"
}
[
  {
    "name": "Chess.com Community",
    "slug": "chess-com-community",
    "url": "https://www.chess.com/club/chess-com-community",
    "members": 207581,
    "size_rank": 1,
    "country": "XX",
    "avg_daily_rating": 0,
    "rating_delta": null,
    "created": "2023-05-18",
    "last_activity": "2026-12-02",
    "days_since_activity": 0,
    "admins": 17,
    "visibility": "public",
    "joined": "2025-05-06"
  },
  {
    "name": "Chess.com Developer Community",
    "slug": "chess-com-developer-community",
    "url": "https://www.chess.com/club/chess-com-developer-community",
    "members": 23551,
    "size_rank": 2,
    "country": "XX",
    "avg_daily_rating": 867,
    "rating_delta": 406,
    "created": "2017-07-17",
    "last_activity": "2024-12-16",
    "days_since_activity": 716,
    "admins": 6,
    "visibility": "public",
    "joined": "2023-01-19"
  },
  {
    "name": "RMIT Chess Club Vietnam",
    "slug": "rmit-chess-club-vietnam",
    "url": "https://www.chess.com/club/rmit-chess-club-vietnam",
    "members": 23,
    "size_rank": 5,
    "country": "VN",
    "avg_daily_rating": 1044,
    "rating_delta": 229,
    "created": "2022-10-20",
    "last_activity": "2022-10-20",
    "days_since_activity": 1504,
    "admins": 1,
    "visibility": "private",
    "joined": "2022-10-20"
  },
  {
    "name": "Rapid chess club",
    "slug": "rapid-chess-club-1",
    "url": "https://www.chess.com/club/rapid-chess-club-1",
    "members": 167,
    "size_rank": 4,
    "country": "VN",
    "avg_daily_rating": 941,
    "rating_delta": 332,
    "created": "2022-03-28",
    "last_activity": "2023-09-25",
    "days_since_activity": 1164,
    "admins": 2,
    "visibility": "public",
    "joined": "2022-09-13"
  },
  {
    "name": "Vietnam Group",
    "slug": "vietnam-group",
    "url": "https://www.chess.com/club/vietnam-group",
    "members": 23045,
    "size_rank": 3,
    "country": "VN",
    "avg_daily_rating": 739,
    "rating_delta": 534,
    "created": "2009-01-06",
    "last_activity": "2026-10-22",
    "days_since_activity": 41,
    "admins": 5,
    "visibility": "public",
    "joined": "2022-08-22"
  }
]
{
  "by_country": {
    "VN": 3,
    "XX": 2
  },
  "activity": {
    "active": 2,
    "dormant": 3
  }
}
{
  "2022": 3,
  "2023": 1,
  "2025": 1
}
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_clubs.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_clubs_summary.json
redeyesdarknessmetaldrago: 5 clubs, 254,367 members total, 2 active
Largest: Chess.com Community (207,581 members, avg daily 0)

### redeyesdarknessmetaldrago — Clubs

| Metric | Value |
| --- | --- |
| Clubs | 5 |
| With details | 5 |
| Active (90d) | 2 |
| Dormant | 3 |
| Total members | 254,367 |
| Daily rating | 1273 |
| Largest club | Chess.com Community (207,581 members) |


### Top clubs by size

| Club | Members | Rank | Country | Avg daily | Δ vs you | Last activity |
| --- | --- | --- | --- | --- | --- | --- |
| Chess.com Community | 207,581 | 1 | XX | - | - | 2026-12-02 |
| Chess.com Developer Community | 23,551 | 2 | XX | 867 | +406 | 2024-12-16 |
| Vietnam Group | 23,045 | 3 | VN | 739 | +534 | 2026-10-22 |
| Rapid chess club | 167 | 4 | VN | 941 | +332 | 2023-09-25 |
| RMIT Chess Club Vietnam | 23 | 5 | VN | 1044 | +229 | 2022-10-20 |

()
```

## How it works

- `GET /player/{user}` resolves the canonical username;
  `GET /player/{user}/stats` supplies the daily rating used for the
  rating-context delta; `GET /player/{user}/clubs` lists memberships with join
  and last-activity timestamps.
- `GET /club/{slug}` (slug = last segment of the club `url`) adds
  `members_count`, `average_daily_rating`, `country`, `created`,
  `last_activity`, `admin`, `visibility` and `description`; fetched in parallel
  with graceful degradation.
- Aggregates: size rank among memberships, active/dormant buckets on the club's
  own `last_activity`, country and join-year breakdowns.
- Payloads: `data/<user>_clubs.json` (full report) and
  `data/<user>_clubs_summary.json` (aggregates only).

Honest gaps: the API exposes no member list, standings or club games — this is
club-level metadata only, so no club Elo, no member overlap and no club-vs-club
comparison beyond the public counters.
