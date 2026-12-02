---
title: 'chess.com Wrapped 2024 (Rust Version)'
description:
  'Spotify-Wrapped-style recap of 2024: 1,389 games, 51.8% score, rating
  1894→1987, streaks, nemesis/rival cards and favourite openings — rebuilt from
  the public chess.com archives by Rust Mars notebook `wrapped-2024`.'
author: 'hieudoan'
date: '2026-12-02'
order: 15
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'wrapped']
---

# chess.com Wrapped 2024

One notebook, one year: `mars/posts/rust/wrapped-2024.mars` fetches every
monthly archive belonging to 2024, flattens the games into play records and
packages the recap as JSON under `data/`. This writeup covers that single year —
the notebook structure is identical across all six wrapped notebooks, only the
`YEAR` constant and payload filenames change.

## The 2024 recap

| Metric              | Value                                              |
| ------------------- | -------------------------------------------------- |
| Games               | 1,389 (668W / 102D / 619L)                         |
| Score               | 51.8%                                              |
| Rating              | 1894 → 1987 (+93) · range 1563–2083                |
| Longest streaks     | 7 wins · 8 losses                                  |
| Unique opponents    | 1,161 (697 games as White)                         |
| Favourite opening   | Modern Defense With 1 E4 2.D4 Bg7 3.Nf3 (81 games) |
| Favourite speed     | bullet (1206 games)                                |
| Busiest day         | 2024-01-04 (167 games)                             |
| Top weekday / month | Thursday / 2024-01                                 |
| First → last game   | 2024-01-01 → 2024-10-24                            |

Opponent cards:

- **Most played:** **SizifGuru** — 15 games, 7W/1D/7L (score 50.0%)
- **Nemesis:** **emmanuelfache** — 15 games, 7W/1D/7L (score 50.0%)
- **Rival:** —
- **Best record:** **Tmod01** — 14 games, 10W/1D/3L (score 75.0%)

### Monthly timeline

| Month   | Games |   W |   D |   L | Score |
| ------- | ----: | --: | --: | --: | ----: |
| 2024-01 | 1,210 | 581 |  90 | 539 | 51.7% |
| 2024-07 |    11 |   5 |   0 |   6 | 45.5% |
| 2024-08 |    33 |  14 |   1 |  18 | 43.9% |
| 2024-09 |   110 |  54 |  10 |  46 | 53.6% |
| 2024-10 |    25 |  14 |   1 |  10 | 58.0% |

### Speed mix

| Speed  | Games | Share |
| ------ | ----: | ----: |
| Bullet | 1,206 | 86.8% |
| Blitz  |   169 | 12.2% |
| Rapid  |    14 |  1.0% |

### Top opponents

|   # | Opponent          | Games |   W |   D |   L |  Score |
| --: | ----------------- | ----: | --: | --: | --: | -----: |
|   1 | **SizifGuru**     |    15 |   7 |   1 |   7 |  50.0% |
|   2 | **emmanuelfache** |    15 |   7 |   1 |   7 |  50.0% |
|   3 | **Tmod01**        |    14 |  10 |   1 |   3 |  75.0% |
|   4 | **ChorapSergey**  |     6 |   3 |   0 |   3 |  50.0% |
|   5 | **JayDG1960**     |     5 |   5 |   0 |   0 | 100.0% |
|   6 | **ghosthomotopy** |     5 |   2 |   1 |   2 |  50.0% |
|   7 | **Omar_aidane**   |     4 |   4 |   0 |   0 | 100.0% |
|   8 | **PogingLaming**  |     4 |   3 |   0 |   1 |  75.0% |
|   9 | **Thally73**      |     4 |   3 |   0 |   1 |  75.0% |
|  10 | **Tuhamim**       |     4 |   4 |   0 |   0 | 100.0% |

## How the notebook produces it

### Setup

```rust
const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const YEAR: i64 = 2024;
const MAX_WORKERS: usize = 8;
```

`YEAR = 2024` is the only knob — archives are monthly JSON blobs under
`/player/{user}/games/{year}/{month}`, so filtering the archive list on `/2024/`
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

- `data/{user}_wrapped_2024.json` — the full recap above.
- `data/{user}_wrapped_2024_summary.json` — the compact card stats the static
  site embeds.

## How it works

- Archives are monthly; only `/2024/` URLs are fetched.
- Outcome comes from the player's own `result` string.
- Payload filenames embed the canonical username and year — re-running for a
  different `USER`/`YEAR` never clobbers another recap.
- Notebooks:
  [`wrapped-2024.mars`](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/rust/wrapped-2024.mars)
  ([python version](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/python/wrapped-2024.mars)).

Other years: [2021](./wrapped-2021.md) · [2022](./wrapped-2022.md) ·
[2023](./wrapped-2023.md) · [2025](./wrapped-2025.md) ·
[2026](./wrapped-2026.md) — [python version](../python/wrapped-2024.md)
