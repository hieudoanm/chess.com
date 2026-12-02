---
title: 'chess.com Wrapped (Python Version)'
description:
  'Spotify-Wrapped-style yearly recaps of a Chess.com player — games,
  score, rating journey, streaks, nemesis/rival cards, favourite openings
  and monthly activity, rebuilt from the public game archives.'
author: 'hieudoan'
date: '2026-12-02'
order: 11
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'wrapped']
---

# chess.com Wrapped

Spotify Wrapped, but for chess.com. Six notebooks — `wrapped-2021.mars`
through `wrapped-2026.mars` — each rebuild one year of a player's public
game archives into a recap payload:

- **Totals** — games, wins/draws/losses, score %, rated games, unique
  opponents, games as White.
- **Rating journey** — min, max, and start→end rating across the year.
- **Streaks** — longest consecutive win and loss runs.
- **Opponents** — most-played opponent, nemesis (most losses), rival
  (losing record, 5+ games), best record (10+ games), and a top-10 table.
- **Openings & speeds** — favourite ECO opening and time control, plus the
  full speed mix.
- **Calendar** — busiest day, top weekday, top month, and a per-month
  W/D/L timeline.

Set `USER` and `YEAR` in the setup cell of any notebook, then run the cells
top to bottom. Payloads are written to `data/` as JSON for the static
site. The six notebooks are identical except for the `YEAR` constant —
the writeup below describes the shared structure.

Honest gaps: archives only contain _rated and casual games played on
chess.com_ — puzzles, lessons and games played elsewhere do not appear.
Draws are counted from the player's own result string (`draw`, `agreed`,
`repetition`, `insufficient`, `stalemate`, `timevsinsufficient`,
`50move`); everything else non-`win` is a loss.

## Setup

Imports and shared configuration. `YEAR` selects the archive year;
`MAX_WORKERS` bounds parallel archive fetches; `DATA_DIR` is where payloads
land. `DRAW_RESULTS` holds the exact draw set — the subtle part of the
whole analysis, since chess.com stores the *method* in each side's
`result` field rather than a clean win/draw/loss enum.

```python
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote
from urllib.request import Request, urlopen

USER = "RedEyesDarknessMetalDrago"
BASE = "https://api.chess.com/pub"
YEAR = 2021
MAX_WORKERS = 8
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)

SPEEDS = ["bullet", "blitz", "rapid", "daily", "-"]
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
DRAW_RESULTS = {"draw", "agreed", "repetition", "insufficient", "stalemate",
                "timevsinsufficient", "50move"}
```

### `outcome_for` semantics

Chess.com stores the method in each side's `result` field: the winner's is
literally `"win"`, the loser's names how the game ended (`"checkmated"`,
`"resigned"`, `"timeout"`, `"abandoned"`, `"50move"`-adjacent draw
variants, ...), and draws use `"draw"`, `"agreed"`, `"repetition"`,
`"insufficient"`, `"stalemate"`, `"timevsinsufficient"` or `"50move"`.
Getting this wrong silently turns every draw into a loss — worth a unit
test if this code ever grows one.

```python
def outcome_for(player_result):
    """Map a player's own chess.com result string to win/draw/loss."""
    if player_result == "win":
        return "win"
    if player_result in DRAW_RESULTS:
        return "draw"
    return "loss"
```

The other helpers match the notebook family: `get_json_opt`/`get_json` are
the GET wrappers, `fmt_date`/`month_key` render epoch seconds,
`speed_of` buckets `base+increment` into bullet/blitz/rapid/daily, and
`opening_name` decodes ECO URL slugs like `/opening/modern-defense-...`
into title-cased names.

## Fetch the year's archives

`GET /player/{user}` resolves the canonical username and `GET
/player/{user}/games/archives` lists every monthly archive URL. Only URLs
containing `/{YEAR}/` are kept — that filter is what turns one notebook
into six independent recaps.

```python
profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username") or USER
arch_resp = get_json(f"{BASE}/player/{canonical}/games/archives")
all_archives = sorted(arch_resp.get("archives") or [])
archives = [u for u in all_archives if f"/{YEAR}/" in u]
```

## Scan archives into play records

`scan_archive` flattens each monthly archive into wrapped records:
timestamp, rated flag, speed bucket, outcome, opponent username/title and
ratings, colour, and decoded opening name. The user's side is found by
username match; the opponent's side supplies rating and title.

```python
def scan_archive(url, user_lower):
    data = get_json_opt(url)
    if data is None:
        return []
    found = []
    for g in data.get("games") or []:
        white = g.get("white") or {}
        black = g.get("black") or {}
        wuser = (white.get("username") or "").lower() == user_lower
        buser = (black.get("username") or "").lower() == user_lower
        if not (wuser or buser):
            continue
        me = white if wuser else black
        opp = black if wuser else white
        found.append({
            "ts": g.get("end_time") or 0,
            "rated": True if g.get("rated") is None else bool(g.get("rated")),
            "speed": speed_of(g.get("time_control") or ""),
            "outcome": outcome_for(me.get("result") or ""),
            "opponent": opp.get("username") or "?",
            "opponent_title": opp.get("title") or "",
            "my_rating": me.get("rating"),
            "opp_rating": opp.get("rating"),
            "color": "white" if wuser else "black",
            "opening": opening_name(g.get("eco") or ""),
        })
    return found
```

Archives are fetched in parallel with `ThreadPoolExecutor`, then plays are
filtered again on the UTC year of `ts` — monthly archives line up with
calendar months, but `end_time` can spill a few hours across a boundary,
and streaks depend on order.

## Headline totals and rating journey

`wdl` counts wins/draws/losses and the score (`(W + ½D) / N`). `totals`
adds rated-game count, unique opponents, White-game count, and the first/
last game dates. `rating` tracks min/max plus start→end — the player's
rating *after* each of their games, in chronological order.

## Streaks and opponent cards

One pass builds consecutive win/loss runs (draws break both). The
opponent aggregation produces four headline cards:

- **top_opponent** — most games played against.
- **nemesis** — opponent with the most wins *against* you.
- **rival** — losing record (score < 50%) over 5+ games.
- **best_opponent** — highest score over 10+ games.

`top_opponents` ships the ten most-played opponents for the table.

## Openings, speeds and calendar

`Counter`s produce the remaining panels: favourite opening by ECO
frequency, speed mix, busiest day, top weekday, top month, and a
per-month W/D/L timeline.

## Write the payloads

Two JSON files under `data/` per year:

- `{user}_wrapped_{year}.json` — the full recap.
- `{user}_wrapped_{year}_summary.json` — the compact card stats.

## How it works

- Archives are monthly; only `/{year}/` URLs are fetched.
- Outcome comes from the player's own `result` string — see the
  `outcome_for` cell for the exact draw set.
- Filenames embed the canonical username and year, so re-running for a
  different `USER`/`YEAR` never clobbers another recap.
- Rust version: `mars/posts/rust/wrapped-{year}.mars` — identical stats
  with `ureq` + `serde_json`.
