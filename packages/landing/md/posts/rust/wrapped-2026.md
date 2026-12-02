---
title: 'chess.com Wrapped 2026 (Rust Version)'
description:
  'Spotify-Wrapped-style recap of 2026: 13,703 games, 51.7% score, rating
  2167→2110, streaks, nemesis/rival cards and favourite openings — rebuilt from
  the public chess.com archives by Rust Mars notebook `wrapped-2026`.'
author: 'hieudoan'
date: '2026-12-02'
order: 17
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'wrapped']
---

# chess.com Wrapped 2026

One notebook, one year: `mars/posts/rust/wrapped-2026.mars` fetches every
monthly archive belonging to 2026, flattens the games into play records and
packages the recap as JSON under `data/`. This writeup covers that single year —
the notebook structure is identical across all six wrapped notebooks, only the
`YEAR` constant and payload filenames change.

## The 2026 recap

| Metric              | Value                                               |
| ------------------- | --------------------------------------------------- |
| Games               | 13,703 (6,543W / 1,085D / 6,075L)                   |
| Score               | 51.7%                                               |
| Rating              | 2167 → 2110 (-57) · range 1883–2336                 |
| Longest streaks     | 11 wins · 12 losses                                 |
| Unique opponents    | 8,337 (6,854 games as White)                        |
| Favourite opening   | Modern Defense With 1 E4 2.D4 Bg7 3.Nf3 (826 games) |
| Favourite speed     | bullet (13472 games)                                |
| Busiest day         | 2026-06-11 (186 games)                              |
| Top weekday / month | Monday / 2026-06                                    |
| First → last game   | 2026-01-03 → 2026-12-01                             |

Opponent cards:

- **Most played:** **wannabeeplayer** — 61 games, 42W/13D/6L (score 79.5%)
- **Nemesis:** **AleCom87** — 40 games, 19W/1D/20L (score 48.8%)
- **Rival:** **AleCom87** — 40 games, 19W/1D/20L (score 48.8%)
- **Best record:** **FrancisWeed** — 12 games, 11W/0D/1L (score 91.7%)

### Monthly timeline

| Month   | Games |     W |   D |     L | Score |
| ------- | ----: | ----: | --: | ----: | ----: |
| 2026-01 |   609 |   281 |  44 |   284 | 49.8% |
| 2026-02 | 1,270 |   608 | 102 |   560 | 51.9% |
| 2026-03 |   421 |   200 |  23 |   198 | 50.2% |
| 2026-04 | 1,058 |   508 |  83 |   467 | 51.9% |
| 2026-05 |   829 |   395 |  65 |   369 | 51.6% |
| 2026-06 | 2,578 | 1,257 | 199 | 1,122 | 52.6% |
| 2026-07 | 1,789 |   855 | 152 |   782 | 52.0% |
| 2026-08 | 1,273 |   607 |  98 |   568 | 51.5% |
| 2026-09 |   984 |   458 |  84 |   442 | 50.8% |
| 2026-10 | 1,722 |   813 | 148 |   761 | 51.5% |
| 2026-11 | 1,131 |   538 |  85 |   508 | 51.3% |
| 2026-12 |    39 |    23 |   2 |    14 | 61.5% |

### Speed mix

| Speed  |  Games | Share |
| ------ | -----: | ----: |
| Bullet | 13,472 | 98.3% |
| Blitz  |    198 |  1.4% |
| Rapid  |     33 |  0.2% |

### Top opponents

|   # | Opponent           | Games |   W |   D |   L | Score |
| --: | ------------------ | ----: | --: | --: | --: | ----: |
|   1 | **wannabeeplayer** |    61 |  42 |  13 |   6 | 79.5% |
|   2 | **podgeeeee**      |    46 |  29 |   1 |  16 | 64.1% |
|   3 | **aaaalexzz**      |    42 |  21 |   9 |  12 | 60.7% |
|   4 | **khoidangvu**     |    41 |  29 |   1 |  11 | 72.0% |
|   5 | **AleCom87**       |    40 |  19 |   1 |  20 | 48.8% |
|   6 | **DaviLan**        |    40 |  28 |   6 |   6 | 77.5% |
|   7 | **TRITWN**         |    32 |  21 |   2 |   9 | 68.8% |
|   8 | **niviola03**      |    30 |  11 |   2 |  17 | 40.0% |
|   9 | **dagrakak10**     |    27 |  16 |   2 |   9 | 63.0% |
|  10 | **OMFSStudent**    |    25 |   5 |   1 |  19 | 22.0% |

## How the notebook produces it

### Setup

```rust
const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const YEAR: i64 = 2026;
const MAX_WORKERS: usize = 8;
```

`YEAR = 2026` is the only knob — archives are monthly JSON blobs under
`/player/{user}/games/{year}/{month}`, so filtering the archive list on `/2026/`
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

- `data/{user}_wrapped_2026.json` — the full recap above.
- `data/{user}_wrapped_2026_summary.json` — the compact card stats the static
  site embeds.

## How it works

- Archives are monthly; only `/2026/` URLs are fetched.
- Outcome comes from the player's own `result` string.
- Payload filenames embed the canonical username and year — re-running for a
  different `USER`/`YEAR` never clobbers another recap.
- Notebooks:
  [`wrapped-2026.mars`](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/rust/wrapped-2026.mars)
  ([python version](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/python/wrapped-2026.mars)).

Other years: [2021](./wrapped-2021.md) · [2022](./wrapped-2022.md) ·
[2023](./wrapped-2023.md) · [2024](./wrapped-2024.md) ·
[2025](./wrapped-2025.md) — [python version](../python/wrapped-2026.md)
