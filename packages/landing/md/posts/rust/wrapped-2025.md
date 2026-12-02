---
title: 'chess.com Wrapped 2025 (Rust Version)'
description:
  'Spotify-Wrapped-style recap of 2025: 7,680 games, 51.6% score, rating
  1975→2160, streaks, nemesis/rival cards and favourite openings — rebuilt from
  the public chess.com archives by Rust Mars notebook `wrapped-2025`.'
author: 'hieudoan'
date: '2026-12-02'
order: 16
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'wrapped']
---

# chess.com Wrapped 2025

One notebook, one year: `mars/posts/rust/wrapped-2025.mars` fetches every
monthly archive belonging to 2025, flattens the games into play records and
packages the recap as JSON under `data/`. This writeup covers that single year —
the notebook structure is identical across all six wrapped notebooks, only the
`YEAR` constant and payload filenames change.

## The 2025 recap

| Metric              | Value                                               |
| ------------------- | --------------------------------------------------- |
| Games               | 7,680 (3,601W / 732D / 3,347L)                      |
| Score               | 51.6%                                               |
| Rating              | 1975 → 2160 (+185) · range 1559–2201                |
| Longest streaks     | 10 wins · 15 losses                                 |
| Unique opponents    | 6,118 (3,837 games as White)                        |
| Favourite opening   | Modern Defense With 1 E4 2.D4 Bg7 3.Nf3 (523 games) |
| Favourite speed     | bullet (4501 games)                                 |
| Busiest day         | 2025-09-02 (218 games)                              |
| Top weekday / month | Friday / 2025-09                                    |
| First → last game   | 2025-02-06 → 2025-12-31                             |

Opponent cards:

- **Most played:** **stpetjjiiji** — 13 games, 10W/1D/2L (score 80.8%)
- **Nemesis:** **Slaught3rhous3** — 7 games, 2W/0D/5L (score 28.6%)
- **Rival:** **Slaught3rhous3** — 7 games, 2W/0D/5L (score 28.6%)
- **Best record:** **stpetjjiiji** — 13 games, 10W/1D/2L (score 80.8%)

### Monthly timeline

| Month   | Games |   W |   D |   L | Score |
| ------- | ----: | --: | --: | --: | ----: |
| 2025-02 |   347 | 168 |  35 | 144 | 53.5% |
| 2025-03 |   849 | 396 |  81 | 372 | 51.4% |
| 2025-04 |   835 | 397 |  83 | 355 | 52.5% |
| 2025-05 |   404 | 181 |  44 | 179 | 50.2% |
| 2025-06 |   121 |  56 |  15 |  50 | 52.5% |
| 2025-07 |   250 | 113 |  32 | 105 | 51.6% |
| 2025-08 |   791 | 350 |  93 | 348 | 50.1% |
| 2025-09 | 1,370 | 638 | 124 | 608 | 51.1% |
| 2025-10 |   703 | 338 |  71 | 294 | 53.1% |
| 2025-11 |   800 | 383 |  59 | 358 | 51.6% |
| 2025-12 | 1,210 | 581 |  95 | 534 | 51.9% |

### Speed mix

| Speed  | Games | Share |
| ------ | ----: | ----: |
| Bullet | 4,501 | 58.6% |
| Blitz  | 3,125 | 40.7% |
| Rapid  |    54 |  0.7% |

### Top opponents

|   # | Opponent           | Games |   W |   D |   L | Score |
| --: | ------------------ | ----: | --: | --: | --: | ----: |
|   1 | **stpetjjiiji**    |    13 |  10 |   1 |   2 | 80.8% |
|   2 | **F_door**         |     9 |   5 |   1 |   3 | 61.1% |
|   3 | **itstime4potato** |     8 |   6 |   1 |   1 | 81.2% |
|   4 | **x-0810773676**   |     8 |   7 |   0 |   1 | 87.5% |
|   5 | **Fidel888**       |     7 |   4 |   1 |   2 | 64.3% |
|   6 | **Slaught3rhous3** |     7 |   2 |   0 |   5 | 28.6% |
|   7 | **hombreperdido**  |     7 |   1 |   1 |   5 | 21.4% |
|   8 | **Bnhwy**          |     6 |   5 |   0 |   1 | 83.3% |
|   9 | **Cocosaurius**    |     6 |   3 |   0 |   3 | 50.0% |
|  10 | **Felkrajcar**     |     6 |   4 |   0 |   2 | 66.7% |

## How the notebook produces it

### Setup

```rust
const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const YEAR: i64 = 2025;
const MAX_WORKERS: usize = 8;
```

`YEAR = 2025` is the only knob — archives are monthly JSON blobs under
`/player/{user}/games/{year}/{month}`, so filtering the archive list on `/2025/`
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

- `data/{user}_wrapped_2025.json` — the full recap above.
- `data/{user}_wrapped_2025_summary.json` — the compact card stats the static
  site embeds.

## How it works

- Archives are monthly; only `/2025/` URLs are fetched.
- Outcome comes from the player's own `result` string.
- Payload filenames embed the canonical username and year — re-running for a
  different `USER`/`YEAR` never clobbers another recap.
- Notebooks:
  [`wrapped-2025.mars`](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/rust/wrapped-2025.mars)
  ([python version](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/python/wrapped-2025.mars)).

Other years: [2021](./wrapped-2021.md) · [2022](./wrapped-2022.md) ·
[2023](./wrapped-2023.md) · [2024](./wrapped-2024.md) ·
[2026](./wrapped-2026.md) — [python version](../python/wrapped-2025.md)
