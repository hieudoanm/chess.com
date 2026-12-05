---
title: 'chess.com Endings (Rust Version)'
description: 'How games end — checkmates, resignations, flags and every draw reason — across a player's archive, from the public chess.com API.'
author: 'hieudoan'
date: '2026-12-01'
order: 10
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'endings']
---

# chess.com Endings

Every finished chess game ends somehow — mate, resignation, flag, abandonment,
or one of the draw reasons. chess.com's archive JSON records the _method_ on
each player's `result` field, which makes a full termination taxonomy possible
without a single PGN:

- **Method counts** — every way games end, overall and as percentages.
- **Win vs loss asymmetry** — how the player wins versus how they lose (do they
  flag less than they get flagged? resign more?).
- **Draw reasons** — agreement, repetition, insufficient material, stalemate and
  the rare endings.
- **By speed** — whether bullet chess ends in more flags and rapid in more
  mates.
- **By colour** — whether the player mates/flags/resigns differently as White
  and Black.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: `result` names the _method_, not the move count — there is no "mate
in 12 vs mate in 40" distinction, and `abandoned` lumps connection losses with
rage-quits. Threefold-repetition claims that never reach the server never appear
at all.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `MAX_WORKERS` bounds the parallel archive fetches;
`DATA_DIR` is where payloads are written.

The result semantics are the same ones the Stalkers notebook verified against
live data: the winner's `result` is `"win"` (or `"won"` / `"variantwin"`), the
loser's names the method (`"resigned"`, `"checkmated"`, `"timeout"`,
`"abandoned"`), and draws share a draw-method string on both sides
(`"repetition"`, `"agreed"`, `"insufficient"`, `"stalemate"`, ...).
`outcome_for` classifies a game from the user's side; `method_of` extracts the
termination label.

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

const WIN_RESULTS: [&str; 3] = ["win", "won", "variantwin"];
const DRAW_RESULTS: [&str; 8] = ["agreed", "repetition", "insufficient",
    "startingposition", "stalemate", "timevsinsufficient",
    "timeoutvsinsufficient", "variantdraw"];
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

### `get_json`, `fmt_date`, `speed_of`, `outcome_for` and `method_of`

The GET wrappers, date formatter and speed bucketing match the other notebooks.
`outcome_for` classifies win/loss/draw from both players' `result` fields;
`method_of` returns the termination label — the loser's result for decisive
games, the shared draw-method for draws — normalised to a small taxonomy
(`mate`, `resign`, `flag`, `abandon`, `agree`, `repetition`, `insufficient`,
`stalemate`, `other`).

```rust
fn get_json_opt(url: &str) -> Option<serde_json::Value> {
    ureq::get(url)
        .set("User-Agent", "chess-endings-notebook/0.1")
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

fn method_of(raw: &str) -> &'static str {
    match raw {
        "checkmated" => "mate",
        "resigned" => "resign",
        "timeout" => "flag",
        "abandoned" => "abandon",
        "agreed" => "agree",
        "repetition" => "repetition",
        "insufficient" => "insufficient",
        "stalemate" => "stalemate",
        "startingposition" => "startpos",
        "timevsinsufficient" | "timeoutvsinsufficient" => "flag_vs_material",
        _ => "other",
    }
}
```

## Fetch the profile and archive list

`GET /player/{user}` resolves the canonical username and
`GET /player/{user}/games/archives` lists every monthly archive — the same scan
the other archive notebooks perform.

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

## Scan archives into ending records

`scan_archive` keeps one record per game involving `USER`: outcome
(win/loss/draw), the user colour, speed, and the termination label — `method_of`
applied to the loser's `result` for decisive games or the shared draw-method
string for draws. Records are sorted by `end_time`.

```rust
#[derive(Clone)]
struct Ending {
    ts: i64,
    date: String,
    outcome: &'static str,
    color: &'static str,
    speed: &'static str,
    method: &'static str,
    url: String,
}

fn scan_archive(url: &str, user_lower: &str) -> Vec<Ending> {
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
        let (me, opp, color) = if wuser { (white, black, "white") } else { (black, white, "black") };
        let ures = jstr(me, "result");
        let ores = jstr(opp, "result");
        let outcome = outcome_for(ures, ores);
        // termination: loser's method for decisive games, shared draw
        // method for draws (both sides carry the same string).
        let raw = if outcome == "draw" {
            if DRAW_RESULTS.contains(&ures) { ures } else { ores }
        } else if outcome == "win" {
            ores
        } else {
            ures
        };
        let ts = ji64(g, "end_time").unwrap_or(0);
        found.push(Ending {
            ts,
            date: fmt_date(ts),
            outcome,
            color,
            speed: speed_of(jstr(g, "time_control")),
            method: method_of(raw),
            url: jstr(g, "url").to_string(),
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

## Aggregate all endings

Run the scan, then bucket every game by `method` — the full taxonomy count.
`pct` is each method's share of all games.

```rust
let user_lower = canonical.to_lowercase();
let chunks = par_map(&archives, MAX_WORKERS, |url| scan_archive(url, &user_lower));
let mut endings: Vec<Ending> = Vec::new();
for chunk in chunks {
    endings.extend(chunk);
}
endings.sort_by(|a, b| a.ts.cmp(&b.ts));
println!("Games analysed: {}", endings.len());

let mut by_method: HashMap<&'static str, i64> = HashMap::new();
for e in &endings {
    *by_method.entry(e.method).or_insert(0) += 1;
}
let total = endings.len() as f64;
let mut methods: Vec<&'static str> = by_method.keys().copied().collect();
methods.sort_by(|a, b| by_method[b].cmp(&by_method[a]));

let method_order = ["mate", "resign", "flag", "abandon", "agree",
                    "repetition", "insufficient", "stalemate", "startpos",
                    "flag_vs_material", "other"];
let by_method_json: serde_json::Map<String, serde_json::Value> = method_order
    .iter()
    .filter(|m| by_method.contains_key(**m))
    .map(|m| {
        let n = by_method[m];
        (m.to_string(), json!({"games": n, "pct": r1(n as f64 / total * 100.0)}))
    })
    .collect();
println!("{}", serde_json::to_string_pretty(&by_method_json).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
{
  "mate": {
    "games": 7247,
    "pct": 17.7
  },
  "resign": {
    "games": 16304,
    "pct": 39.8
  },
  "flag": {
    "games": 13941,
    "pct": 34.0
  },
  "abandon": {
    "games": 347,
    "pct": 0.8
  },
  "agree": {
    "games": 111,
    "pct": 0.3
  },
  "repetition": {
    "games": 1620,
    "pct": 4.0
  },
  "insufficient": {
    "games": 477,
    "pct": 1.2
  },
  "stalemate": {
    "games": 317,
    "pct": 0.8
  },
  "flag_vs_material": {
    "games": 600,
    "pct": 1.5
  },
  "other": {
    "games": 10,
    "pct": 0.0
  }
}
```

## Win/loss/draw outcomes

`outcomes` splits games by result and cross-tabulates method within each outcome
— e.g. of the player's wins, how many were by mate vs resignation vs flag; of
their losses, the same. This is the asymmetry the intro promised.

```rust
#[derive(Default)]
struct OutcomeAgg {
    games: i64,
    methods: HashMap<&'static str, i64>,
}

let mut by_outcome: HashMap<&'static str, OutcomeAgg> = HashMap::new();
for e in &endings {
    let agg = by_outcome.entry(e.outcome).or_default();
    agg.games += 1;
    *agg.methods.entry(e.method).or_insert(0) += 1;
}

let mut outcomes_json = serde_json::Map::new();
for outcome in ["win", "loss", "draw"] {
    if let Some(agg) = by_outcome.get(outcome) {
        let mut ms = serde_json::Map::new();
        let mut keys: Vec<&&'static str> = agg.methods.keys().collect();
        keys.sort_by(|a, b| agg.methods[*b].cmp(&agg.methods[*a]));
        for k in keys {
            ms.insert(k.to_string(), json!({
                "games": agg.methods[*k],
                "pct": r1(agg.methods[*k] as f64 / agg.games as f64 * 100.0),
            }));
        }
        outcomes_json.insert(outcome.to_string(), json!({
            "games": agg.games,
            "methods": ms,
        }));
    }
}
println!("{}", serde_json::to_string_pretty(&outcomes_json).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
{
  "mate": {
    "games": 7247,
    "pct": 17.7
  },
  "resign": {
    "games": 16304,
    "pct": 39.8
  },
  "flag": {
    "games": 13941,
    "pct": 34.0
  },
  "abandon": {
    "games": 347,
    "pct": 0.8
  },
  "agree": {
    "games": 111,
    "pct": 0.3
  },
  "repetition": {
    "games": 1620,
    "pct": 4.0
  },
  "insufficient": {
    "games": 477,
    "pct": 1.2
  },
  "stalemate": {
    "games": 317,
    "pct": 0.8
  },
  "flag_vs_material": {
    "games": 600,
    "pct": 1.5
  },
  "other": {
    "games": 10,
    "pct": 0.0
  }
}
{
  "win": {
    "games": 19952,
    "methods": {
      "flag": {
        "games": 9231,
        "pct": 46.3
      },
      "resign": {
        "games": 6806,
        "pct": 34.1
      },
      "mate": {
        "games": 3639,
        "pct": 18.2
      },
      "abandon": {
        "games": 276,
        "pct": 1.4
      }
    }
  },
  "loss": {
    "games": 17897,
    "methods": {
      "resign": {
        "games": 9498,
        "pct": 53.1
      },
      "flag": {
        "games": 4710,
        "pct": 26.3
      },
      "mate": {
        "games": 3608,
        "pct": 20.2
      },
      "abandon": {
        "games": 71,
        "pct": 0.4
      },
      "other": {
        "games": 10,
        "pct": 0.1
      }
    }
  },
  "draw": {
    "games": 3125,
    "methods": {
      "repetition": {
        "games": 1620,
        "pct": 51.8
      },
      "flag_vs_material": {
        "games": 600,
        "pct": 19.2
      },
      "insufficient": {
        "games": 477,
        "pct": 15.3
      },
      "stalemate": {
        "games": 317,
        "pct": 10.1
      },
      "agree": {
        "games": 111,
        "pct": 3.6
      }
    }
  }
}
```

## By speed and colour

`by_speed` and `by_color` give the same method breakdown per bucket — flag rates
should climb as time control shrinks, and White/Black may differ in mate and
resignation shares.

```rust
fn breakdown<'a, I>(items: I) -> serde_json::Value
where
    I: Iterator<Item = &'a Ending>,
{
    let mut counts: HashMap<&'static str, i64> = HashMap::new();
    let mut total = 0i64;
    for e in items {
        *counts.entry(e.method).or_insert(0) += 1;
        total += 1;
    }
    let mut keys: Vec<&'static str> = counts.keys().copied().collect();
    keys.sort_by(|a, b| counts[b].cmp(&counts[a]));
    let mut m = serde_json::Map::new();
    for k in keys {
        m.insert(k.to_string(), json!({
            "games": counts[k],
            "pct": if total == 0 { 0.0 } else { r1(counts[k] as f64 / total as f64 * 100.0) },
        }));
    }
    serde_json::Value::Object(m)
}

let mut by_speed = serde_json::Map::new();
for sp in SPEEDS {
    let rows: Vec<&Ending> = endings.iter().filter(|e| e.speed == sp).collect();
    if !rows.is_empty() {
        by_speed.insert(sp.to_string(), json!({
            "games": rows.len(),
            "methods": breakdown(rows.iter().copied()),
        }));
    }
}

let mut by_color = serde_json::Map::new();
for color in ["white", "black"] {
    let rows: Vec<&Ending> = endings.iter().filter(|e| e.color == color).collect();
    if !rows.is_empty() {
        by_color.insert(color.to_string(), json!({
            "games": rows.len(),
            "methods": breakdown(rows.iter().copied()),
        }));
    }
}
println!("{}", serde_json::to_string_pretty(&by_speed).unwrap());
println!("{}", serde_json::to_string_pretty(&by_color).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
{
  "mate": {
    "games": 7247,
    "pct": 17.7
  },
  "resign": {
    "games": 16304,
    "pct": 39.8
  },
  "flag": {
    "games": 13941,
    "pct": 34.0
  },
  "abandon": {
    "games": 347,
    "pct": 0.8
  },
  "agree": {
    "games": 111,
    "pct": 0.3
  },
  "repetition": {
    "games": 1620,
    "pct": 4.0
  },
  "insufficient": {
    "games": 477,
    "pct": 1.2
  },
  "stalemate": {
    "games": 317,
    "pct": 0.8
  },
  "flag_vs_material": {
    "games": 600,
    "pct": 1.5
  },
  "other": {
    "games": 10,
    "pct": 0.0
  }
}
{
  "win": {
    "games": 19952,
    "methods": {
      "flag": {
        "games": 9231,
        "pct": 46.3
      },
      "resign": {
        "games": 6806,
        "pct": 34.1
      },
      "mate": {
        "games": 3639,
        "pct": 18.2
      },
      "abandon": {
        "games": 276,
        "pct": 1.4
      }
    }
  },
  "loss": {
    "games": 17897,
    "methods": {
      "resign": {
        "games": 9498,
        "pct": 53.1
      },
      "flag": {
        "games": 4710,
        "pct": 26.3
      },
      "mate": {
        "games": 3608,
        "pct": 20.2
      },
      "abandon": {
        "games": 71,
        "pct": 0.4
      },
      "other": {
        "games": 10,
        "pct": 0.1
      }
    }
  },
  "draw": {
    "games": 3125,
    "methods": {
      "repetition": {
        "games": 1620,
        "pct": 51.8
      },
      "flag_vs_material": {
        "games": 600,
        "pct": 19.2
      },
      "insufficient": {
        "games": 477,
        "pct": 15.3
      },
      "stalemate": {
        "games": 317,
        "pct": 10.1
      },
      "agree": {
        "games": 111,
        "pct": 3.6
      }
    }
  }
}
{
  "bullet": {
    "games": 33427,
    "methods": {
      "flag": {
        "games": 12775,
        "pct": 38.2
      },
      "resign": {
        "games": 12095,
        "pct": 36.2
      },
      "mate": {
        "games": 5978,
        "pct": 17.9
      },
      "repetition": {
        "games": 1170,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 530,
        "pct": 1.6
      },
      "insufficient": {
        "games": 353,
        "pct": 1.1
      },
      "stalemate": {
        "games": 260,
        "pct": 0.8
      },
      "abandon": {
        "games": 212,
        "pct": 0.6
      },
      "agree": {
        "games": 49,
        "pct": 0.1
      },
      "other": {
        "games": 5,
        "pct": 0.0
      }
    }
  },
  "blitz": {
    "games": 6652,
    "methods": {
      "resign": {
        "games": 3656,
        "pct": 55.0
      },
      "mate": {
        "games": 1122,
        "pct": 16.9
      },
      "flag": {
        "games": 1094,
        "pct": 16.4
      },
      "repetition": {
        "games": 390,
        "pct": 5.9
      },
      "abandon": {
        "games": 116,
        "pct": 1.7
      },
      "insufficient": {
        "games": 110,
        "pct": 1.7
      },
      "flag_vs_material": {
        "games": 68,
        "pct": 1.0
      },
      "stalemate": {
        "games": 48,
        "pct": 0.7
      },
      "agree": {
        "games": 44,
        "pct": 0.7
      },
      "other": {
        "games": 4,
        "pct": 0.1
      }
    }
  },
  "rapid": {
    "games": 822,
    "methods": {
      "resign": {
        "games": 527,
        "pct": 64.1
      },
      "mate": {
        "games": 130,
        "pct": 15.8
      },
      "repetition": {
        "games": 57,
        "pct": 6.9
      },
      "flag": {
        "games": 51,
        "pct": 6.2
      },
      "abandon": {
        "games": 18,
        "pct": 2.2
      },
      "insufficient": {
        "games": 14,
        "pct": 1.7
      },
      "agree": {
        "games": 13,
        "pct": 1.6
      },
      "stalemate": {
        "games": 9,
        "pct": 1.1
      },
      "flag_vs_material": {
        "games": 2,
        "pct": 0.2
      },
      "other": {
        "games": 1,
        "pct": 0.1
      }
    }
  },
  "daily": {
    "games": 3,
    "methods": {
      "abandon": {
        "games": 1,
        "pct": 33.3
      },
      "resign": {
        "games": 1,
        "pct": 33.3
      },
      "mate": {
        "games": 1,
        "pct": 33.3
      }
    }
  },
  "-": {
    "games": 70,
    "methods": {
      "resign": {
        "games": 25,
        "pct": 35.7
      },
      "flag": {
        "games": 21,
        "pct": 30.0
      },
      "mate": {
        "games": 16,
        "pct": 22.9
      },
      "agree": {
        "games": 5,
        "pct": 7.1
      },
      "repetition": {
        "games": 3,
        "pct": 4.3
      }
    }
  }
}
{
  "white": {
    "games": 20484,
    "methods": {
      "resign": {
        "games": 8149,
        "pct": 39.8
      },
      "flag": {
        "games": 6971,
        "pct": 34.0
      },
      "mate": {
        "games": 3547,
        "pct": 17.3
      },
      "repetition": {
        "games": 906,
        "pct": 4.4
      },
      "flag_vs_material": {
        "games": 303,
        "pct": 1.5
      },
      "insufficient": {
        "games": 228,
        "pct": 1.1
      },
      "stalemate": {
        "games": 162,
        "pct": 0.8
      },
      "abandon": {
        "games": 154,
        "pct": 0.8
      },
      "agree": {
        "games": 57,
        "pct": 0.3
      },
      "other": {
        "games": 7,
        "pct": 0.0
      }
    }
  },
  "black": {
    "games": 20490,
    "methods": {
      "resign": {
        "games": 8155,
        "pct": 39.8
      },
      "flag": {
        "games": 6970,
        "pct": 34.0
      },
      "mate": {
        "games": 3700,
        "pct": 18.1
      },
      "repetition": {
        "games": 714,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 297,
        "pct": 1.4
      },
      "insufficient": {
        "games": 249,
        "pct": 1.2
      },
      "abandon": {
        "games": 193,
        "pct": 0.9
      },
      "stalemate": {
        "games": 155,
        "pct": 0.8
      },
      "agree": {
        "games": 54,
        "pct": 0.3
      },
      "other": {
        "games": 3,
        "pct": 0.0
      }
    }
  }
}
```

## Signature endings

`signature` finds the most recent game for each termination method — the "how
did my last flag loss happen" question answered with a date, colour, speed and
the game's chess.com URL (the archive JSON carries `url` per game, stored on
each `Ending` record).

```rust
let mut last_by_method: HashMap<&'static str, &Ending> = HashMap::new();
for e in &endings {
    last_by_method.insert(e.method, e); // sorted by ts → last wins
}
let signature: Vec<serde_json::Value> = method_order
    .iter()
    .filter_map(|m| {
        last_by_method.get(m).map(|e| {
            json!({
                "method": m,
                "date": e.date.as_str(),
                "outcome": e.outcome,
                "speed": e.speed,
                "color": e.color,
                "url": e.url.as_str(),
            })
        })
    })
    .collect();
println!("{}", serde_json::to_string_pretty(&signature).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
{
  "mate": {
    "games": 7247,
    "pct": 17.7
  },
  "resign": {
    "games": 16304,
    "pct": 39.8
  },
  "flag": {
    "games": 13941,
    "pct": 34.0
  },
  "abandon": {
    "games": 347,
    "pct": 0.8
  },
  "agree": {
    "games": 111,
    "pct": 0.3
  },
  "repetition": {
    "games": 1620,
    "pct": 4.0
  },
  "insufficient": {
    "games": 477,
    "pct": 1.2
  },
  "stalemate": {
    "games": 317,
    "pct": 0.8
  },
  "flag_vs_material": {
    "games": 600,
    "pct": 1.5
  },
  "other": {
    "games": 10,
    "pct": 0.0
  }
}
{
  "win": {
    "games": 19952,
    "methods": {
      "flag": {
        "games": 9231,
        "pct": 46.3
      },
      "resign": {
        "games": 6806,
        "pct": 34.1
      },
      "mate": {
        "games": 3639,
        "pct": 18.2
      },
      "abandon": {
        "games": 276,
        "pct": 1.4
      }
    }
  },
  "loss": {
    "games": 17897,
    "methods": {
      "resign": {
        "games": 9498,
        "pct": 53.1
      },
      "flag": {
        "games": 4710,
        "pct": 26.3
      },
      "mate": {
        "games": 3608,
        "pct": 20.2
      },
      "abandon": {
        "games": 71,
        "pct": 0.4
      },
      "other": {
        "games": 10,
        "pct": 0.1
      }
    }
  },
  "draw": {
    "games": 3125,
    "methods": {
      "repetition": {
        "games": 1620,
        "pct": 51.8
      },
      "flag_vs_material": {
        "games": 600,
        "pct": 19.2
      },
      "insufficient": {
        "games": 477,
        "pct": 15.3
      },
      "stalemate": {
        "games": 317,
        "pct": 10.1
      },
      "agree": {
        "games": 111,
        "pct": 3.6
      }
    }
  }
}
{
  "bullet": {
    "games": 33427,
    "methods": {
      "flag": {
        "games": 12775,
        "pct": 38.2
      },
      "resign": {
        "games": 12095,
        "pct": 36.2
      },
      "mate": {
        "games": 5978,
        "pct": 17.9
      },
      "repetition": {
        "games": 1170,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 530,
        "pct": 1.6
      },
      "insufficient": {
        "games": 353,
        "pct": 1.1
      },
      "stalemate": {
        "games": 260,
        "pct": 0.8
      },
      "abandon": {
        "games": 212,
        "pct": 0.6
      },
      "agree": {
        "games": 49,
        "pct": 0.1
      },
      "other": {
        "games": 5,
        "pct": 0.0
      }
    }
  },
  "blitz": {
    "games": 6652,
    "methods": {
      "resign": {
        "games": 3656,
        "pct": 55.0
      },
      "mate": {
        "games": 1122,
        "pct": 16.9
      },
      "flag": {
        "games": 1094,
        "pct": 16.4
      },
      "repetition": {
        "games": 390,
        "pct": 5.9
      },
      "abandon": {
        "games": 116,
        "pct": 1.7
      },
      "insufficient": {
        "games": 110,
        "pct": 1.7
      },
      "flag_vs_material": {
        "games": 68,
        "pct": 1.0
      },
      "stalemate": {
        "games": 48,
        "pct": 0.7
      },
      "agree": {
        "games": 44,
        "pct": 0.7
      },
      "other": {
        "games": 4,
        "pct": 0.1
      }
    }
  },
  "rapid": {
    "games": 822,
    "methods": {
      "resign": {
        "games": 527,
        "pct": 64.1
      },
      "mate": {
        "games": 130,
        "pct": 15.8
      },
      "repetition": {
        "games": 57,
        "pct": 6.9
      },
      "flag": {
        "games": 51,
        "pct": 6.2
      },
      "abandon": {
        "games": 18,
        "pct": 2.2
      },
      "insufficient": {
        "games": 14,
        "pct": 1.7
      },
      "agree": {
        "games": 13,
        "pct": 1.6
      },
      "stalemate": {
        "games": 9,
        "pct": 1.1
      },
      "flag_vs_material": {
        "games": 2,
        "pct": 0.2
      },
      "other": {
        "games": 1,
        "pct": 0.1
      }
    }
  },
  "daily": {
    "games": 3,
    "methods": {
      "resign": {
        "games": 1,
        "pct": 33.3
      },
      "mate": {
        "games": 1,
        "pct": 33.3
      },
      "abandon": {
        "games": 1,
        "pct": 33.3
      }
    }
  },
  "-": {
    "games": 70,
    "methods": {
      "resign": {
        "games": 25,
        "pct": 35.7
      },
      "flag": {
        "games": 21,
        "pct": 30.0
      },
      "mate": {
        "games": 16,
        "pct": 22.9
      },
      "agree": {
        "games": 5,
        "pct": 7.1
      },
      "repetition": {
        "games": 3,
        "pct": 4.3
      }
    }
  }
}
{
  "white": {
    "games": 20484,
    "methods": {
      "resign": {
        "games": 8149,
        "pct": 39.8
      },
      "flag": {
        "games": 6971,
        "pct": 34.0
      },
      "mate": {
        "games": 3547,
        "pct": 17.3
      },
      "repetition": {
        "games": 906,
        "pct": 4.4
      },
      "flag_vs_material": {
        "games": 303,
        "pct": 1.5
      },
      "insufficient": {
        "games": 228,
        "pct": 1.1
      },
      "stalemate": {
        "games": 162,
        "pct": 0.8
      },
      "abandon": {
        "games": 154,
        "pct": 0.8
      },
      "agree": {
        "games": 57,
        "pct": 0.3
      },
      "other": {
        "games": 7,
        "pct": 0.0
      }
    }
  },
  "black": {
    "games": 20490,
    "methods": {
      "resign": {
        "games": 8155,
        "pct": 39.8
      },
      "flag": {
        "games": 6970,
        "pct": 34.0
      },
      "mate": {
        "games": 3700,
        "pct": 18.1
      },
      "repetition": {
        "games": 714,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 297,
        "pct": 1.4
      },
      "insufficient": {
        "games": 249,
        "pct": 1.2
      },
      "abandon": {
        "games": 193,
        "pct": 0.9
      },
      "stalemate": {
        "games": 155,
        "pct": 0.8
      },
      "agree": {
        "games": 54,
        "pct": 0.3
      },
      "other": {
        "games": 3,
        "pct": 0.0
      }
    }
  }
}
[
  {
    "method": "mate",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188571227806"
  },
  {
    "method": "resign",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188576398002"
  },
  {
    "method": "flag",
    "date": "2026-12-02",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188570194104"
  },
  {
    "method": "abandon",
    "date": "2026-11-30",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188386162424"
  },
  {
    "method": "agree",
    "date": "2026-10-12",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/185216073994"
  },
  {
    "method": "repetition",
    "date": "2026-12-02",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188564705012"
  },
  {
    "method": "insufficient",
    "date": "2026-11-30",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188385331736"
  },
  {
    "method": "stalemate",
    "date": "2026-11-28",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188224661990"
  },
  {
    "method": "flag_vs_material",
    "date": "2026-11-29",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188318104372"
  },
  {
    "method": "other",
    "date": "2026-11-26",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188062350886"
  }
]
```

## Summary and payloads

`summary` rolls up the headline numbers; the payload write emits
`{user}_endings.json` (full method/outcome/speed/colour breakdowns + signature
endings) and `{user}_endings_summary.json` (aggregates only).

```rust
let decisive = endings.iter().filter(|e| e.outcome != "draw").count() as f64;
let wins = endings.iter().filter(|e| e.outcome == "win").count() as f64;
let draws = endings.iter().filter(|e| e.outcome == "draw").count() as f64;
let summary = json!({
    "player": canonical.as_str(),
    "games": endings.len(),
    "wins": wins as i64,
    "draws": draws as i64,
    "losses": (endings.len() as f64 - wins - draws) as i64,
    "decisive_pct": if endings.is_empty() { 0.0 } else { r1(decisive / endings.len() as f64 * 100.0) },
    "top_methods": by_method_json,
    "generated": iso_now(),
});
println!("{}", serde_json::to_string_pretty(&summary).unwrap());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
{
  "mate": {
    "games": 7247,
    "pct": 17.7
  },
  "resign": {
    "games": 16304,
    "pct": 39.8
  },
  "flag": {
    "games": 13941,
    "pct": 34.0
  },
  "abandon": {
    "games": 347,
    "pct": 0.8
  },
  "agree": {
    "games": 111,
    "pct": 0.3
  },
  "repetition": {
    "games": 1620,
    "pct": 4.0
  },
  "insufficient": {
    "games": 477,
    "pct": 1.2
  },
  "stalemate": {
    "games": 317,
    "pct": 0.8
  },
  "flag_vs_material": {
    "games": 600,
    "pct": 1.5
  },
  "other": {
    "games": 10,
    "pct": 0.0
  }
}
{
  "win": {
    "games": 19952,
    "methods": {
      "flag": {
        "games": 9231,
        "pct": 46.3
      },
      "resign": {
        "games": 6806,
        "pct": 34.1
      },
      "mate": {
        "games": 3639,
        "pct": 18.2
      },
      "abandon": {
        "games": 276,
        "pct": 1.4
      }
    }
  },
  "loss": {
    "games": 17897,
    "methods": {
      "resign": {
        "games": 9498,
        "pct": 53.1
      },
      "flag": {
        "games": 4710,
        "pct": 26.3
      },
      "mate": {
        "games": 3608,
        "pct": 20.2
      },
      "abandon": {
        "games": 71,
        "pct": 0.4
      },
      "other": {
        "games": 10,
        "pct": 0.1
      }
    }
  },
  "draw": {
    "games": 3125,
    "methods": {
      "repetition": {
        "games": 1620,
        "pct": 51.8
      },
      "flag_vs_material": {
        "games": 600,
        "pct": 19.2
      },
      "insufficient": {
        "games": 477,
        "pct": 15.3
      },
      "stalemate": {
        "games": 317,
        "pct": 10.1
      },
      "agree": {
        "games": 111,
        "pct": 3.6
      }
    }
  }
}
{
  "bullet": {
    "games": 33427,
    "methods": {
      "flag": {
        "games": 12775,
        "pct": 38.2
      },
      "resign": {
        "games": 12095,
        "pct": 36.2
      },
      "mate": {
        "games": 5978,
        "pct": 17.9
      },
      "repetition": {
        "games": 1170,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 530,
        "pct": 1.6
      },
      "insufficient": {
        "games": 353,
        "pct": 1.1
      },
      "stalemate": {
        "games": 260,
        "pct": 0.8
      },
      "abandon": {
        "games": 212,
        "pct": 0.6
      },
      "agree": {
        "games": 49,
        "pct": 0.1
      },
      "other": {
        "games": 5,
        "pct": 0.0
      }
    }
  },
  "blitz": {
    "games": 6652,
    "methods": {
      "resign": {
        "games": 3656,
        "pct": 55.0
      },
      "mate": {
        "games": 1122,
        "pct": 16.9
      },
      "flag": {
        "games": 1094,
        "pct": 16.4
      },
      "repetition": {
        "games": 390,
        "pct": 5.9
      },
      "abandon": {
        "games": 116,
        "pct": 1.7
      },
      "insufficient": {
        "games": 110,
        "pct": 1.7
      },
      "flag_vs_material": {
        "games": 68,
        "pct": 1.0
      },
      "stalemate": {
        "games": 48,
        "pct": 0.7
      },
      "agree": {
        "games": 44,
        "pct": 0.7
      },
      "other": {
        "games": 4,
        "pct": 0.1
      }
    }
  },
  "rapid": {
    "games": 822,
    "methods": {
      "resign": {
        "games": 527,
        "pct": 64.1
      },
      "mate": {
        "games": 130,
        "pct": 15.8
      },
      "repetition": {
        "games": 57,
        "pct": 6.9
      },
      "flag": {
        "games": 51,
        "pct": 6.2
      },
      "abandon": {
        "games": 18,
        "pct": 2.2
      },
      "insufficient": {
        "games": 14,
        "pct": 1.7
      },
      "agree": {
        "games": 13,
        "pct": 1.6
      },
      "stalemate": {
        "games": 9,
        "pct": 1.1
      },
      "flag_vs_material": {
        "games": 2,
        "pct": 0.2
      },
      "other": {
        "games": 1,
        "pct": 0.1
      }
    }
  },
  "daily": {
    "games": 3,
    "methods": {
      "abandon": {
        "games": 1,
        "pct": 33.3
      },
      "mate": {
        "games": 1,
        "pct": 33.3
      },
      "resign": {
        "games": 1,
        "pct": 33.3
      }
    }
  },
  "-": {
    "games": 70,
    "methods": {
      "resign": {
        "games": 25,
        "pct": 35.7
      },
      "flag": {
        "games": 21,
        "pct": 30.0
      },
      "mate": {
        "games": 16,
        "pct": 22.9
      },
      "agree": {
        "games": 5,
        "pct": 7.1
      },
      "repetition": {
        "games": 3,
        "pct": 4.3
      }
    }
  }
}
{
  "white": {
    "games": 20484,
    "methods": {
      "resign": {
        "games": 8149,
        "pct": 39.8
      },
      "flag": {
        "games": 6971,
        "pct": 34.0
      },
      "mate": {
        "games": 3547,
        "pct": 17.3
      },
      "repetition": {
        "games": 906,
        "pct": 4.4
      },
      "flag_vs_material": {
        "games": 303,
        "pct": 1.5
      },
      "insufficient": {
        "games": 228,
        "pct": 1.1
      },
      "stalemate": {
        "games": 162,
        "pct": 0.8
      },
      "abandon": {
        "games": 154,
        "pct": 0.8
      },
      "agree": {
        "games": 57,
        "pct": 0.3
      },
      "other": {
        "games": 7,
        "pct": 0.0
      }
    }
  },
  "black": {
    "games": 20490,
    "methods": {
      "resign": {
        "games": 8155,
        "pct": 39.8
      },
      "flag": {
        "games": 6970,
        "pct": 34.0
      },
      "mate": {
        "games": 3700,
        "pct": 18.1
      },
      "repetition": {
        "games": 714,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 297,
        "pct": 1.4
      },
      "insufficient": {
        "games": 249,
        "pct": 1.2
      },
      "abandon": {
        "games": 193,
        "pct": 0.9
      },
      "stalemate": {
        "games": 155,
        "pct": 0.8
      },
      "agree": {
        "games": 54,
        "pct": 0.3
      },
      "other": {
        "games": 3,
        "pct": 0.0
      }
    }
  }
}
[
  {
    "method": "mate",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188571227806"
  },
  {
    "method": "resign",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188576398002"
  },
  {
    "method": "flag",
    "date": "2026-12-02",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188570194104"
  },
  {
    "method": "abandon",
    "date": "2026-11-30",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188386162424"
  },
  {
    "method": "agree",
    "date": "2026-10-12",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/185216073994"
  },
  {
    "method": "repetition",
    "date": "2026-12-02",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188564705012"
  },
  {
    "method": "insufficient",
    "date": "2026-11-30",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188385331736"
  },
  {
    "method": "stalemate",
    "date": "2026-11-28",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188224661990"
  },
  {
    "method": "flag_vs_material",
    "date": "2026-11-29",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188318104372"
  },
  {
    "method": "other",
    "date": "2026-11-26",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188062350886"
  }
]
{
  "player": "redeyesdarknessmetaldrago",
  "games": 40974,
  "wins": 19952,
  "draws": 3125,
  "losses": 17897,
  "decisive_pct": 92.4,
  "top_methods": {
    "mate": {
      "games": 7247,
      "pct": 17.7
    },
    "resign": {
      "games": 16304,
      "pct": 39.8
    },
    "flag": {
      "games": 13941,
      "pct": 34.0
    },
    "abandon": {
      "games": 347,
      "pct": 0.8
    },
    "agree": {
      "games": 111,
      "pct": 0.3
    },
    "repetition": {
      "games": 1620,
      "pct": 4.0
    },
    "insufficient": {
      "games": 477,
      "pct": 1.2
    },
    "stalemate": {
      "games": 317,
      "pct": 0.8
    },
    "flag_vs_material": {
      "games": 600,
      "pct": 1.5
    },
    "other": {
      "games": 10,
      "pct": 0.0
    }
  },
  "generated": "2026-12-03T09:37:33+00:00"
}
```

## Write the payloads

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
    "by_method": by_method_json,
    "outcomes": outcomes_json,
    "by_speed": by_speed,
    "by_color": by_color,
    "signature": signature,
    "archives_scanned": archives.len(),
});

let out = data_dir.join(format!("{slug}_endings.json"));
std::fs::write(&out, serde_json::to_string_pretty(&payload).unwrap() + "
").unwrap();
println!("{}", out.display());

let slim = json!({
    "player": canonical.as_str(),
    "summary": jget(&payload, "summary"),
    "by_method": jget(&payload, "by_method"),
    "outcomes": jget(&payload, "outcomes"),
});
let out2 = data_dir.join(format!("{slug}_endings_summary.json"));
std::fs::write(&out2, serde_json::to_string_pretty(&slim).unwrap() + "
").unwrap();
println!("{}", out2.display());
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
{
  "mate": {
    "games": 7247,
    "pct": 17.7
  },
  "resign": {
    "games": 16304,
    "pct": 39.8
  },
  "flag": {
    "games": 13941,
    "pct": 34.0
  },
  "abandon": {
    "games": 347,
    "pct": 0.8
  },
  "agree": {
    "games": 111,
    "pct": 0.3
  },
  "repetition": {
    "games": 1620,
    "pct": 4.0
  },
  "insufficient": {
    "games": 477,
    "pct": 1.2
  },
  "stalemate": {
    "games": 317,
    "pct": 0.8
  },
  "flag_vs_material": {
    "games": 600,
    "pct": 1.5
  },
  "other": {
    "games": 10,
    "pct": 0.0
  }
}
{
  "win": {
    "games": 19952,
    "methods": {
      "flag": {
        "games": 9231,
        "pct": 46.3
      },
      "resign": {
        "games": 6806,
        "pct": 34.1
      },
      "mate": {
        "games": 3639,
        "pct": 18.2
      },
      "abandon": {
        "games": 276,
        "pct": 1.4
      }
    }
  },
  "loss": {
    "games": 17897,
    "methods": {
      "resign": {
        "games": 9498,
        "pct": 53.1
      },
      "flag": {
        "games": 4710,
        "pct": 26.3
      },
      "mate": {
        "games": 3608,
        "pct": 20.2
      },
      "abandon": {
        "games": 71,
        "pct": 0.4
      },
      "other": {
        "games": 10,
        "pct": 0.1
      }
    }
  },
  "draw": {
    "games": 3125,
    "methods": {
      "repetition": {
        "games": 1620,
        "pct": 51.8
      },
      "flag_vs_material": {
        "games": 600,
        "pct": 19.2
      },
      "insufficient": {
        "games": 477,
        "pct": 15.3
      },
      "stalemate": {
        "games": 317,
        "pct": 10.1
      },
      "agree": {
        "games": 111,
        "pct": 3.6
      }
    }
  }
}
{
  "bullet": {
    "games": 33427,
    "methods": {
      "flag": {
        "games": 12775,
        "pct": 38.2
      },
      "resign": {
        "games": 12095,
        "pct": 36.2
      },
      "mate": {
        "games": 5978,
        "pct": 17.9
      },
      "repetition": {
        "games": 1170,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 530,
        "pct": 1.6
      },
      "insufficient": {
        "games": 353,
        "pct": 1.1
      },
      "stalemate": {
        "games": 260,
        "pct": 0.8
      },
      "abandon": {
        "games": 212,
        "pct": 0.6
      },
      "agree": {
        "games": 49,
        "pct": 0.1
      },
      "other": {
        "games": 5,
        "pct": 0.0
      }
    }
  },
  "blitz": {
    "games": 6652,
    "methods": {
      "resign": {
        "games": 3656,
        "pct": 55.0
      },
      "mate": {
        "games": 1122,
        "pct": 16.9
      },
      "flag": {
        "games": 1094,
        "pct": 16.4
      },
      "repetition": {
        "games": 390,
        "pct": 5.9
      },
      "abandon": {
        "games": 116,
        "pct": 1.7
      },
      "insufficient": {
        "games": 110,
        "pct": 1.7
      },
      "flag_vs_material": {
        "games": 68,
        "pct": 1.0
      },
      "stalemate": {
        "games": 48,
        "pct": 0.7
      },
      "agree": {
        "games": 44,
        "pct": 0.7
      },
      "other": {
        "games": 4,
        "pct": 0.1
      }
    }
  },
  "rapid": {
    "games": 822,
    "methods": {
      "resign": {
        "games": 527,
        "pct": 64.1
      },
      "mate": {
        "games": 130,
        "pct": 15.8
      },
      "repetition": {
        "games": 57,
        "pct": 6.9
      },
      "flag": {
        "games": 51,
        "pct": 6.2
      },
      "abandon": {
        "games": 18,
        "pct": 2.2
      },
      "insufficient": {
        "games": 14,
        "pct": 1.7
      },
      "agree": {
        "games": 13,
        "pct": 1.6
      },
      "stalemate": {
        "games": 9,
        "pct": 1.1
      },
      "flag_vs_material": {
        "games": 2,
        "pct": 0.2
      },
      "other": {
        "games": 1,
        "pct": 0.1
      }
    }
  },
  "daily": {
    "games": 3,
    "methods": {
      "mate": {
        "games": 1,
        "pct": 33.3
      },
      "resign": {
        "games": 1,
        "pct": 33.3
      },
      "abandon": {
        "games": 1,
        "pct": 33.3
      }
    }
  },
  "-": {
    "games": 70,
    "methods": {
      "resign": {
        "games": 25,
        "pct": 35.7
      },
      "flag": {
        "games": 21,
        "pct": 30.0
      },
      "mate": {
        "games": 16,
        "pct": 22.9
      },
      "agree": {
        "games": 5,
        "pct": 7.1
      },
      "repetition": {
        "games": 3,
        "pct": 4.3
      }
    }
  }
}
{
  "white": {
    "games": 20484,
    "methods": {
      "resign": {
        "games": 8149,
        "pct": 39.8
      },
      "flag": {
        "games": 6971,
        "pct": 34.0
      },
      "mate": {
        "games": 3547,
        "pct": 17.3
      },
      "repetition": {
        "games": 906,
        "pct": 4.4
      },
      "flag_vs_material": {
        "games": 303,
        "pct": 1.5
      },
      "insufficient": {
        "games": 228,
        "pct": 1.1
      },
      "stalemate": {
        "games": 162,
        "pct": 0.8
      },
      "abandon": {
        "games": 154,
        "pct": 0.8
      },
      "agree": {
        "games": 57,
        "pct": 0.3
      },
      "other": {
        "games": 7,
        "pct": 0.0
      }
    }
  },
  "black": {
    "games": 20490,
    "methods": {
      "resign": {
        "games": 8155,
        "pct": 39.8
      },
      "flag": {
        "games": 6970,
        "pct": 34.0
      },
      "mate": {
        "games": 3700,
        "pct": 18.1
      },
      "repetition": {
        "games": 714,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 297,
        "pct": 1.4
      },
      "insufficient": {
        "games": 249,
        "pct": 1.2
      },
      "abandon": {
        "games": 193,
        "pct": 0.9
      },
      "stalemate": {
        "games": 155,
        "pct": 0.8
      },
      "agree": {
        "games": 54,
        "pct": 0.3
      },
      "other": {
        "games": 3,
        "pct": 0.0
      }
    }
  }
}
[
  {
    "method": "mate",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188571227806"
  },
  {
    "method": "resign",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188576398002"
  },
  {
    "method": "flag",
    "date": "2026-12-02",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188570194104"
  },
  {
    "method": "abandon",
    "date": "2026-11-30",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188386162424"
  },
  {
    "method": "agree",
    "date": "2026-10-12",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/185216073994"
  },
  {
    "method": "repetition",
    "date": "2026-12-02",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188564705012"
  },
  {
    "method": "insufficient",
    "date": "2026-11-30",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188385331736"
  },
  {
    "method": "stalemate",
    "date": "2026-11-28",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188224661990"
  },
  {
    "method": "flag_vs_material",
    "date": "2026-11-29",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188318104372"
  },
  {
    "method": "other",
    "date": "2026-11-26",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188062350886"
  }
]
{
  "player": "redeyesdarknessmetaldrago",
  "games": 40974,
  "wins": 19952,
  "draws": 3125,
  "losses": 17897,
  "decisive_pct": 92.4,
  "top_methods": {
    "mate": {
      "games": 7247,
      "pct": 17.7
    },
    "resign": {
      "games": 16304,
      "pct": 39.8
    },
    "flag": {
      "games": 13941,
      "pct": 34.0
    },
    "abandon": {
      "games": 347,
      "pct": 0.8
    },
    "agree": {
      "games": 111,
      "pct": 0.3
    },
    "repetition": {
      "games": 1620,
      "pct": 4.0
    },
    "insufficient": {
      "games": 477,
      "pct": 1.2
    },
    "stalemate": {
      "games": 317,
      "pct": 0.8
    },
    "flag_vs_material": {
      "games": 600,
      "pct": 1.5
    },
    "other": {
      "games": 10,
      "pct": 0.0
    }
  },
  "generated": "2026-12-03T09:37:43+00:00"
}
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_endings.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_endings_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown pipe tables, so the exported post shows
the numbers as real tables.

```rust
println!(
    "{}: {} games, {:.1}% decisive",
    canonical,
    commas(endings.len() as i64),
    decisive / endings.len().max(1) as f64 * 100.0,
);
for m in method_order.iter().take(5) {
    if let Some(n) = by_method.get(m) {
        println!("  {}: {} ({:.1}%)", m, commas(*n), *n as f64 / total * 100.0);
    }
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

println!("\n### {canonical} — Endings\n");
let wins = endings.iter().filter(|e| e.outcome == "win").count() as i64;
let draws = endings.iter().filter(|e| e.outcome == "draw").count() as i64;
let losses = endings.len() as i64 - wins - draws;
let decisive = endings.iter().filter(|e| e.outcome != "draw").count() as i64;
let headline = md_table(
    &["Metric", "Value"],
    &[
        vec!["Games".into(), md_num(endings.len() as i64)],
        vec!["Wins".into(), md_num(wins)],
        vec!["Draws".into(), md_num(draws)],
        vec!["Losses".into(), md_num(losses)],
        vec!["Decisive %".into(), format!("{:.1}%", decisive as f64 / (endings.len().max(1) as f64) * 100.0)],
        vec!["Archives scanned".into(), md_num(archives.len() as i64)],
    ],
);
println!("{headline}");

let meth_rows: Vec<Vec<String>> = method_order
    .iter()
    .filter_map(|m| {
        by_method.get(m).map(|n| {
            vec![
                m.to_string(),
                md_num(*n),
                format!("{:.1}%", *n as f64 / total * 100.0),
            ]
        })
    })
    .collect();
if !meth_rows.is_empty() {
    println!("\n### How games end\n");
    println!("{}", md_table(&["Method", "Games", "Share"], &meth_rows));
}

let sig_rows: Vec<Vec<String>> = signature
    .iter()
    .map(|s| {
        vec![
            jstr(s, "method").to_string(),
            jstr(s, "date").to_string(),
            jstr(s, "outcome").to_string(),
            jstr(s, "speed").to_string(),
            jstr(s, "color").to_string(),
        ]
    })
    .collect();
if !sig_rows.is_empty() {
    println!("\n### Signature endings (most recent per method)\n");
    println!("{}", md_table(&["Method", "Date", "Outcome", "Speed", "Colour"], &sig_rows));
}
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
Games analysed: 40974
{
  "mate": {
    "games": 7247,
    "pct": 17.7
  },
  "resign": {
    "games": 16304,
    "pct": 39.8
  },
  "flag": {
    "games": 13941,
    "pct": 34.0
  },
  "abandon": {
    "games": 347,
    "pct": 0.8
  },
  "agree": {
    "games": 111,
    "pct": 0.3
  },
  "repetition": {
    "games": 1620,
    "pct": 4.0
  },
  "insufficient": {
    "games": 477,
    "pct": 1.2
  },
  "stalemate": {
    "games": 317,
    "pct": 0.8
  },
  "flag_vs_material": {
    "games": 600,
    "pct": 1.5
  },
  "other": {
    "games": 10,
    "pct": 0.0
  }
}
{
  "win": {
    "games": 19952,
    "methods": {
      "flag": {
        "games": 9231,
        "pct": 46.3
      },
      "resign": {
        "games": 6806,
        "pct": 34.1
      },
      "mate": {
        "games": 3639,
        "pct": 18.2
      },
      "abandon": {
        "games": 276,
        "pct": 1.4
      }
    }
  },
  "loss": {
    "games": 17897,
    "methods": {
      "resign": {
        "games": 9498,
        "pct": 53.1
      },
      "flag": {
        "games": 4710,
        "pct": 26.3
      },
      "mate": {
        "games": 3608,
        "pct": 20.2
      },
      "abandon": {
        "games": 71,
        "pct": 0.4
      },
      "other": {
        "games": 10,
        "pct": 0.1
      }
    }
  },
  "draw": {
    "games": 3125,
    "methods": {
      "repetition": {
        "games": 1620,
        "pct": 51.8
      },
      "flag_vs_material": {
        "games": 600,
        "pct": 19.2
      },
      "insufficient": {
        "games": 477,
        "pct": 15.3
      },
      "stalemate": {
        "games": 317,
        "pct": 10.1
      },
      "agree": {
        "games": 111,
        "pct": 3.6
      }
    }
  }
}
{
  "bullet": {
    "games": 33427,
    "methods": {
      "flag": {
        "games": 12775,
        "pct": 38.2
      },
      "resign": {
        "games": 12095,
        "pct": 36.2
      },
      "mate": {
        "games": 5978,
        "pct": 17.9
      },
      "repetition": {
        "games": 1170,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 530,
        "pct": 1.6
      },
      "insufficient": {
        "games": 353,
        "pct": 1.1
      },
      "stalemate": {
        "games": 260,
        "pct": 0.8
      },
      "abandon": {
        "games": 212,
        "pct": 0.6
      },
      "agree": {
        "games": 49,
        "pct": 0.1
      },
      "other": {
        "games": 5,
        "pct": 0.0
      }
    }
  },
  "blitz": {
    "games": 6652,
    "methods": {
      "resign": {
        "games": 3656,
        "pct": 55.0
      },
      "mate": {
        "games": 1122,
        "pct": 16.9
      },
      "flag": {
        "games": 1094,
        "pct": 16.4
      },
      "repetition": {
        "games": 390,
        "pct": 5.9
      },
      "abandon": {
        "games": 116,
        "pct": 1.7
      },
      "insufficient": {
        "games": 110,
        "pct": 1.7
      },
      "flag_vs_material": {
        "games": 68,
        "pct": 1.0
      },
      "stalemate": {
        "games": 48,
        "pct": 0.7
      },
      "agree": {
        "games": 44,
        "pct": 0.7
      },
      "other": {
        "games": 4,
        "pct": 0.1
      }
    }
  },
  "rapid": {
    "games": 822,
    "methods": {
      "resign": {
        "games": 527,
        "pct": 64.1
      },
      "mate": {
        "games": 130,
        "pct": 15.8
      },
      "repetition": {
        "games": 57,
        "pct": 6.9
      },
      "flag": {
        "games": 51,
        "pct": 6.2
      },
      "abandon": {
        "games": 18,
        "pct": 2.2
      },
      "insufficient": {
        "games": 14,
        "pct": 1.7
      },
      "agree": {
        "games": 13,
        "pct": 1.6
      },
      "stalemate": {
        "games": 9,
        "pct": 1.1
      },
      "flag_vs_material": {
        "games": 2,
        "pct": 0.2
      },
      "other": {
        "games": 1,
        "pct": 0.1
      }
    }
  },
  "daily": {
    "games": 3,
    "methods": {
      "resign": {
        "games": 1,
        "pct": 33.3
      },
      "mate": {
        "games": 1,
        "pct": 33.3
      },
      "abandon": {
        "games": 1,
        "pct": 33.3
      }
    }
  },
  "-": {
    "games": 70,
    "methods": {
      "resign": {
        "games": 25,
        "pct": 35.7
      },
      "flag": {
        "games": 21,
        "pct": 30.0
      },
      "mate": {
        "games": 16,
        "pct": 22.9
      },
      "agree": {
        "games": 5,
        "pct": 7.1
      },
      "repetition": {
        "games": 3,
        "pct": 4.3
      }
    }
  }
}
{
  "white": {
    "games": 20484,
    "methods": {
      "resign": {
        "games": 8149,
        "pct": 39.8
      },
      "flag": {
        "games": 6971,
        "pct": 34.0
      },
      "mate": {
        "games": 3547,
        "pct": 17.3
      },
      "repetition": {
        "games": 906,
        "pct": 4.4
      },
      "flag_vs_material": {
        "games": 303,
        "pct": 1.5
      },
      "insufficient": {
        "games": 228,
        "pct": 1.1
      },
      "stalemate": {
        "games": 162,
        "pct": 0.8
      },
      "abandon": {
        "games": 154,
        "pct": 0.8
      },
      "agree": {
        "games": 57,
        "pct": 0.3
      },
      "other": {
        "games": 7,
        "pct": 0.0
      }
    }
  },
  "black": {
    "games": 20490,
    "methods": {
      "resign": {
        "games": 8155,
        "pct": 39.8
      },
      "flag": {
        "games": 6970,
        "pct": 34.0
      },
      "mate": {
        "games": 3700,
        "pct": 18.1
      },
      "repetition": {
        "games": 714,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 297,
        "pct": 1.4
      },
      "insufficient": {
        "games": 249,
        "pct": 1.2
      },
      "abandon": {
        "games": 193,
        "pct": 0.9
      },
      "stalemate": {
        "games": 155,
        "pct": 0.8
      },
      "agree": {
        "games": 54,
        "pct": 0.3
      },
      "other": {
        "games": 3,
        "pct": 0.0
      }
    }
  }
}
[
  {
    "method": "mate",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188571227806"
  },
  {
    "method": "resign",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188576398002"
  },
  {
    "method": "flag",
    "date": "2026-12-02",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188570194104"
  },
  {
    "method": "abandon",
    "date": "2026-11-30",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188386162424"
  },
  {
    "method": "agree",
    "date": "2026-10-12",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/185216073994"
  },
  {
    "method": "repetition",
    "date": "2026-12-02",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188564705012"
  },
  {
    "method": "insufficient",
    "date": "2026-11-30",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188385331736"
  },
  {
    "method": "stalemate",
    "date": "2026-11-28",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188224661990"
  },
  {
    "method": "flag_vs_material",
    "date": "2026-11-29",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188318104372"
  },
  {
    "method": "other",
    "date": "2026-11-26",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188062350886"
  }
]
{
  "player": "redeyesdarknessmetaldrago",
  "games": 40974,
  "wins": 19952,
  "draws": 3125,
  "losses": 17897,
  "decisive_pct": 92.4,
  "top_methods": {
    "mate": {
      "games": 7247,
      "pct": 17.7
    },
    "resign": {
      "games": 16304,
      "pct": 39.8
    },
    "flag": {
      "games": 13941,
      "pct": 34.0
    },
    "abandon": {
      "games": 347,
      "pct": 0.8
    },
    "agree": {
      "games": 111,
      "pct": 0.3
    },
    "repetition": {
      "games": 1620,
      "pct": 4.0
    },
    "insufficient": {
      "games": 477,
      "pct": 1.2
    },
    "stalemate": {
      "games": 317,
      "pct": 0.8
    },
    "flag_vs_material": {
      "games": 600,
      "pct": 1.5
    },
    "other": {
      "games": 10,
      "pct": 0.0
    }
  },
  "generated": "2026-12-03T09:37:54+00:00"
}
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_endings.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_endings_summary.json
redeyesdarknessmetaldrago: 40,974 games, 92.4% decisive
  mate: 7,247 (17.7%)
  resign: 16,304 (39.8%)
  flag: 13,941 (34.0%)
  abandon: 347 (0.8%)
  agree: 111 (0.3%)

### redeyesdarknessmetaldrago — Endings

| Metric | Value |
| --- | --- |
| Games | 40,974 |
| Wins | 19,952 |
| Draws | 3,125 |
| Losses | 17,897 |
| Decisive % | 92.4% |
| Archives scanned | 55 |


### How games end

| Method | Games | Share |
| --- | --- | --- |
| mate | 7,247 | 17.7% |
| resign | 16,304 | 39.8% |
| flag | 13,941 | 34.0% |
| abandon | 347 | 0.8% |
| agree | 111 | 0.3% |
| repetition | 1,620 | 4.0% |
| insufficient | 477 | 1.2% |
| stalemate | 317 | 0.8% |
| flag_vs_material | 600 | 1.5% |
| other | 10 | 0.0% |


### Signature endings (most recent per method)

| Method | Date | Outcome | Speed | Colour |
| --- | --- | --- | --- | --- |
| mate | 2026-12-02 | loss | bullet | black |
| resign | 2026-12-02 | loss | bullet | black |
| flag | 2026-12-02 | win | bullet | white |
| abandon | 2026-11-30 | win | bullet | white |
| agree | 2026-10-12 | draw | bullet | white |
| repetition | 2026-12-02 | draw | bullet | black |
| insufficient | 2026-11-30 | draw | bullet | black |
| stalemate | 2026-11-28 | draw | bullet | black |
| flag_vs_material | 2026-11-29 | draw | bullet | white |
| other | 2026-11-26 | loss | bullet | black |

()
```

## How it works

- `GET /player/{user}/games/archives` lists monthly archives; each archive's
  `games` JSON is scanned in parallel keeping outcome, colour, speed and
  termination per game.
- `outcome_for` classifies from both players' `result` fields; `method_of`
  normalises the loser's result (decisive) or the shared draw-method string into
  the taxonomy.
- Breakdowns: overall methods, method-within-outcome, per-speed and per-colour;
  `signature` keeps the most recent game per method.
- Payloads: `data/<user>_endings.json` (full report) and
  `data/<user>_endings_summary.json` (aggregates only).

Honest gaps: `result` names the method, not the move count — no mate-in-N
distinction; `abandoned` mixes connection losses with rage-quits; games decided
by unrecorded threefold claims never appear; variant games use the same `result`
vocabulary so they fold into the same buckets.
