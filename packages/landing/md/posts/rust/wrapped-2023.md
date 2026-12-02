---
title: 'chess.com Wrapped 2023 (Rust Version)'
description:
  'Spotify-Wrapped-style recap of 2023: 7,350 games, 52.8% score, rating
  1708→2001, streaks, nemesis/rival cards and favourite openings — rebuilt from
  the public chess.com archives by Rust Mars notebook `wrapped-2023`.'
author: 'hieudoan'
date: '2026-12-02'
order: 14
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'wrapped']
---

# chess.com Wrapped 2023

One notebook, one year: `mars/posts/rust/wrapped-2023.mars` fetches every
monthly archive belonging to 2023, flattens the games into play records and
packages the recap as JSON under `data/`. This writeup covers that single year —
the notebook structure is identical across all six wrapped notebooks, only the
`YEAR` constant and payload filenames change.

## The 2023 recap

| Metric              | Value                                               |
| ------------------- | --------------------------------------------------- |
| Games               | 7,350 (3,592W / 576D / 3,182L)                      |
| Score               | 52.8%                                               |
| Rating              | 1708 → 2001 (+293) · range 673–2028                 |
| Longest streaks     | 11 wins · 10 losses                                 |
| Unique opponents    | 5,386 (3,675 games as White)                        |
| Favourite opening   | Modern Defense With 1 E4 2.D4 Bg7 3.Nf3 (486 games) |
| Favourite speed     | bullet (5799 games)                                 |
| Busiest day         | 2023-12-25 (218 games)                              |
| Top weekday / month | Monday / 2023-12                                    |
| First → last game   | 2023-01-01 → 2023-12-30                             |

Opponent cards:

- **Most played:** **BeansSquared115** — 26 games, 9W/4D/13L (score 42.3%)
- **Nemesis:** **BeansSquared115** — 26 games, 9W/4D/13L (score 42.3%)
- **Rival:** **BeansSquared115** — 26 games, 9W/4D/13L (score 42.3%)
- **Best record:** **jattmate** — 12 games, 10W/0D/2L (score 83.3%)

### Monthly timeline

| Month   | Games |   W |   D |   L | Score |
| ------- | ----: | --: | --: | --: | ----: |
| 2023-01 | 1,113 | 555 |  70 | 488 | 53.0% |
| 2023-02 |   614 | 306 |  40 | 268 | 53.1% |
| 2023-03 |   383 | 201 |  43 | 139 | 58.1% |
| 2023-04 |   579 | 289 |  51 | 239 | 54.3% |
| 2023-05 |   493 | 244 |  30 | 219 | 52.5% |
| 2023-06 |   350 | 171 |  33 | 146 | 53.6% |
| 2023-07 |   743 | 353 |  59 | 331 | 51.5% |
| 2023-08 | 1,038 | 493 |  80 | 465 | 51.3% |
| 2023-09 |   515 | 250 |  38 | 227 | 52.2% |
| 2023-10 |     1 |   0 |   0 |   1 |  0.0% |
| 2023-11 |    77 |  35 |   4 |  38 | 48.0% |
| 2023-12 | 1,444 | 695 | 128 | 621 | 52.6% |

### Speed mix

| Speed  | Games | Share |
| ------ | ----: | ----: |
| Bullet | 5,799 | 78.9% |
| Blitz  | 1,023 | 13.9% |
| Rapid  |   491 |  6.7% |
| Other  |    37 |  0.5% |

### Top opponents

|   # | Opponent            | Games |   W |   D |   L | Score |
| --: | ------------------- | ----: | --: | --: | --: | ----: |
|   1 | **BeansSquared115** |    26 |   9 |   4 |  13 | 42.3% |
|   2 | **jemrov**          |    25 |  10 |   5 |  10 | 50.0% |
|   3 | **vemadv**          |    18 |  11 |   3 |   4 | 69.4% |
|   4 | **Mariojrob3**      |    16 |   8 |   3 |   5 | 59.4% |
|   5 | **twoshotsnobird**  |    15 |  12 |   0 |   3 | 80.0% |
|   6 | **philirtus**       |    14 |   5 |   1 |   8 | 39.3% |
|   7 | **Fpjoubert**       |    13 |  10 |   0 |   3 | 76.9% |
|   8 | **backtrackpilot**  |    13 |   7 |   0 |   6 | 53.8% |
|   9 | **ChessDrumm7**     |    12 |   9 |   0 |   3 | 75.0% |
|  10 | **Giorgi_Gege**     |    12 |   8 |   1 |   3 | 70.8% |

## How the notebook produces it

### Setup

```rust
const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const YEAR: i64 = 2023;
const MAX_WORKERS: usize = 8;
```

`YEAR = 2023` is the only knob — archives are monthly JSON blobs under
`/player/{user}/games/{year}/{month}`, so filtering the archive list on `/2023/`
selects exactly this year's months:

```rust
let archives: Vec<String> = all_archives
    .iter()
    .filter(|u| u.contains(&format!("/{YEAR}/")))
    .cloned()
    .collect();
```

### Outcome semantics

Chess.com stores the _method_ in each side's `result` field: the winner's is
`"win"`, the loser's names how the game ended (`"checkmated"`, `"resigned"`,
`"timeout"`, ...), and draws use `"draw"`, `"agreed"`, `"repetition"`,
`"insufficient"`, `"stalemate"`, `"timevsinsufficient"` or `"50move"`.
`DRAW_RESULTS` holds that set — getting it wrong silently turns every draw into
a loss.

```rust
fn outcome_for(player_result: &str) -> &'static str {
    if player_result == "win" {
        "win"
    } else if DRAW_RESULTS.contains(&player_result) {
        "draw"
    } else {
        "loss"
    }
}
```

### Records → payload

Each game becomes a record (timestamp, speed bucket, outcome, opponent, ratings,
colour, decoded ECO opening). The notebook then computes totals (W/D/L + score),
the rating min/max/start→end, longest win/loss streaks, per-opponent cards (most
played / nemesis / rival / best), opening and speed favourites, calendar stats
and the per-month timeline — and writes two files:

- `data/{user}_wrapped_2023.json` — the full recap above.
- `data/{user}_wrapped_2023_summary.json` — the compact card stats the static
  site embeds.

## How it works

- Archives are monthly; only `/2023/` URLs are fetched.
- Outcome comes from the player's own `result` string.
- Payload filenames embed the canonical username and year — re-running for a
  different `USER`/`YEAR` never clobbers another recap.
- Notebooks:
  [`wrapped-2023.mars`](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/rust/wrapped-2023.mars)
  ([python version](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/python/wrapped-2023.mars)).

Other years: [2021](./wrapped-2021.md) · [2022](./wrapped-2022.md) ·
[2024](./wrapped-2024.md) · [2025](./wrapped-2025.md) ·
[2026](./wrapped-2026.md) — [python version](../python/wrapped-2023.md)
