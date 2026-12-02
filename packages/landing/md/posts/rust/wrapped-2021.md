---
title: 'chess.com Wrapped 2021 (Rust Version)'
description:
  'Spotify-Wrapped-style recap of 2021: 1,888 games, 56.8% score, rating
  524→1541, streaks, nemesis/rival cards and favourite openings — rebuilt from
  the public chess.com archives by Rust Mars notebook `wrapped-2021`.'
author: 'hieudoan'
date: '2026-12-02'
order: 12
tags: ['chess', 'mini-apps', 'mars', 'rust', 'chess.com', 'wrapped']
---

# chess.com Wrapped 2021

One notebook, one year: `mars/posts/rust/wrapped-2021.mars` fetches every
monthly archive belonging to 2021, flattens the games into play records and
packages the recap as JSON under `data/`. This writeup covers that single year —
the notebook structure is identical across all six wrapped notebooks, only the
`YEAR` constant and payload filenames change.

## The 2021 recap

| Metric              | Value                               |
| ------------------- | ----------------------------------- |
| Games               | 1,888 (1,012W / 122D / 754L)        |
| Score               | 56.8%                               |
| Rating              | 524 → 1541 (+1017) · range 524–1791 |
| Longest streaks     | 14 wins · 7 losses                  |
| Unique opponents    | 1,523 (941 games as White)          |
| Favourite opening   | Philidor Defense 3.Bc4 (42 games)   |
| Favourite speed     | bullet (1372 games)                 |
| Busiest day         | 2021-12-23 (130 games)              |
| Top weekday / month | Thursday / 2021-12                  |
| First → last game   | 2021-10-13 → 2021-12-30             |

Opponent cards:

- **Most played:** **Aladine2020** — 9 games, 6W/1D/2L (score 72.2%)
- **Nemesis:** **MIMarina** — 9 games, 6W/0D/3L (score 66.7%)
- **Rival:** **alinutza007** — 5 games, 0W/4D/1L (score 40.0%)
- **Best record:** —

### Monthly timeline

| Month   | Games |   W |   D |   L | Score |
| ------- | ----: | --: | --: | --: | ----: |
| 2021-10 |   503 | 330 |  23 | 150 | 67.9% |
| 2021-11 |   381 | 184 |  27 | 170 | 51.8% |
| 2021-12 | 1,004 | 498 |  72 | 434 | 53.2% |

### Speed mix

| Speed  | Games | Share |
| ------ | ----: | ----: |
| Bullet | 1,372 | 72.7% |
| Blitz  |   503 | 26.6% |
| Rapid  |    13 |  0.7% |

### Top opponents

|   # | Opponent            | Games |   W |   D |   L |  Score |
| --: | ------------------- | ----: | --: | --: | --: | -----: |
|   1 | **Aladine2020**     |     9 |   6 |   1 |   2 |  72.2% |
|   2 | **MIMarina**        |     9 |   6 |   0 |   3 |  66.7% |
|   3 | **Jay8877**         |     8 |   8 |   0 |   0 | 100.0% |
|   4 | **astgmtmr**        |     8 |   8 |   0 |   0 | 100.0% |
|   5 | **gordongecko2**    |     8 |   5 |   1 |   2 |  68.8% |
|   6 | **djizapyramide**   |     7 |   4 |   0 |   3 |  57.1% |
|   7 | **nofriendsHans**   |     7 |   4 |   0 |   3 |  57.1% |
|   8 | **AD1964**          |     5 |   3 |   0 |   2 |  60.0% |
|   9 | **Gonzalo_G**       |     5 |   2 |   1 |   2 |  50.0% |
|  10 | **PhungAnhTu_2010** |     5 |   4 |   0 |   1 |  80.0% |

## How the notebook produces it

### Setup

```rust
const USER: &str = "RedEyesDarknessMetalDrago";
const BASE: &str = "https://api.chess.com/pub";
const YEAR: i64 = 2021;
const MAX_WORKERS: usize = 8;
```

`YEAR = 2021` is the only knob — archives are monthly JSON blobs under
`/player/{user}/games/{year}/{month}`, so filtering the archive list on `/2021/`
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

- `data/{user}_wrapped_2021.json` — the full recap above.
- `data/{user}_wrapped_2021_summary.json` — the compact card stats the static
  site embeds.

## How it works

- Archives are monthly; only `/2021/` URLs are fetched.
- Outcome comes from the player's own `result` string.
- Payload filenames embed the canonical username and year — re-running for a
  different `USER`/`YEAR` never clobbers another recap.
- Notebooks:
  [`wrapped-2021.mars`](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/rust/wrapped-2021.mars)
  ([python version](https://github.com/hieudoanm/chess.com/blob/master/packages/landing/mars/posts/python/wrapped-2021.mars)).

Other years: [2022](./wrapped-2022.md) · [2023](./wrapped-2023.md) ·
[2024](./wrapped-2024.md) · [2025](./wrapped-2025.md) ·
[2026](./wrapped-2026.md) — [python version](../python/wrapped-2021.md)
