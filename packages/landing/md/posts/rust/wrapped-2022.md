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

One notebook, one year: `mars/posts/rust/wrapped-2022.mars` fetches every
monthly archive belonging to 2022, flattens the games into play records and
packages the recap as JSON under `data/`. This writeup covers that single year —
the notebook structure is identical across all six wrapped notebooks, only the
`YEAR` constant and payload filenames change.

## The 2022 recap

| Metric              | Value                                               |
| ------------------- | --------------------------------------------------- |
| Games               | 8,945 (4,526W / 513D / 3,906L)                      |
| Score               | 53.5%                                               |
| Rating              | 1553 → 1547 (-6) · range 400–1881                   |
| Longest streaks     | 16 wins · 9 losses                                  |
| Unique opponents    | 5,280 (4,471 games as White)                        |
| Favourite opening   | Modern Defense With 1 E4 2.D4 Bg7 3.Nf3 (454 games) |
| Favourite speed     | bullet (7060 games)                                 |
| Busiest day         | 2022-06-16 (197 games)                              |
| Top weekday / month | Thursday / 2022-06                                  |
| First → last game   | 2022-01-02 → 2022-12-31                             |

Opponent cards:

- **Most played:** **matamare19** — 35 games, 14W/2D/19L (score 42.9%)
- **Nemesis:** **matamare19** — 35 games, 14W/2D/19L (score 42.9%)
- **Rival:** **matamare19** — 35 games, 14W/2D/19L (score 42.9%)
- **Best record:** **BigMac9011** — 12 games, 12W/0D/0L (score 100.0%)

### Monthly timeline

| Month   | Games |   W |   D |   L | Score |
| ------- | ----: | --: | --: | --: | ----: |
| 2022-01 | 1,058 | 528 |  92 | 438 | 54.2% |
| 2022-02 |   443 | 225 |  14 | 204 | 52.4% |
| 2022-03 |   377 | 186 |  21 | 170 | 52.1% |
| 2022-04 |   760 | 397 |  35 | 328 | 54.5% |
| 2022-05 |   781 | 383 |  38 | 360 | 51.5% |
| 2022-06 | 1,580 | 789 |  94 | 697 | 52.9% |
| 2022-07 |   487 | 245 |  28 | 214 | 53.2% |
| 2022-08 |   882 | 445 |  42 | 395 | 52.8% |
| 2022-09 | 1,017 | 532 |  65 | 420 | 55.5% |
| 2022-10 |   861 | 437 |  53 | 371 | 53.8% |
| 2022-11 |   242 | 111 |  10 | 121 | 47.9% |
| 2022-12 |   457 | 248 |  21 | 188 | 56.6% |

### Speed mix

| Speed  | Games | Share |
| ------ | ----: | ----: |
| Bullet | 7,060 | 78.9% |
| Blitz  | 1,632 | 18.2% |
| Rapid  |   217 |  2.4% |
| Other  |    33 |  0.4% |
| Daily  |     3 |  0.0% |

### Top opponents

|   # | Opponent            | Games |   W |   D |   L | Score |
| --: | ------------------- | ----: | --: | --: | --: | ----: |
|   1 | **matamare19**      |    35 |  14 |   2 |  19 | 42.9% |
|   2 | **Fpjoubert**       |    26 |  14 |   0 |  12 | 53.8% |
|   3 | **mavroskavalaris** |    25 |  12 |   1 |  12 | 50.0% |
|   4 | **BB2110**          |    20 |  13 |   0 |   7 | 65.0% |
|   5 | **Mongocho96**      |    19 |  12 |   0 |   7 | 63.2% |
|   6 | **frietkot3**       |    19 |  10 |   0 |   9 | 52.6% |
|   7 | **hmbjr23**         |    18 |  11 |   2 |   5 | 66.7% |
|   8 | **JaxJ**            |    17 |  12 |   0 |   5 | 70.6% |
|   9 | **TeniendoControl** |    17 |   7 |   1 |   9 | 44.1% |
|  10 | **herrifendi**      |    17 |  11 |   0 |   6 | 64.7% |

## How the notebook produces it

### Setup

```rust
const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const YEAR: i64 = 2022;
const MAX_WORKERS: usize = 8;
```

`YEAR = 2022` is the only knob — archives are monthly JSON blobs under
`/player/{user}/games/{year}/{month}`, so filtering the archive list on `/2022/`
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

- `data/{user}_wrapped_2022.json` — the full recap above.
- `data/{user}_wrapped_2022_summary.json` — the compact card stats the static
  site embeds.

## How it works

- Archives are monthly; only `/2022/` URLs are fetched.
- Outcome comes from the player's own `result` string.
- Payload filenames embed the canonical username and year — re-running for a
  different `USER`/`YEAR` never clobbers another recap.
- Notebooks:
  [`wrapped-2022.mars`](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/rust/wrapped-2022.mars)
  ([python version](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/python/wrapped-2022.mars)).

Other years: [2021](./wrapped-2021.md) · [2023](./wrapped-2023.md) ·
[2024](./wrapped-2024.md) · [2025](./wrapped-2025.md) ·
[2026](./wrapped-2026.md) — [python version](../python/wrapped-2022.md)
