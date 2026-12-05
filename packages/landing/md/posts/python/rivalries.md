---
title: 'chess.com Rivalries (Python Version)'
description:
  'Who a Chess.com player faces the most — most played opponents, dead heats,
  best scores, and worst matchups, computed from the public API.'
author: 'hieudoan'
date: '2026-11-29'
order: 1
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com']
---

# chess.com Rivalries

Who does a Chess.com player face the most — and who are their biggest rivals?
This notebook is the Mars port of the `rivalries` mini-app: it fetches the
player's monthly game archives from the public chess.com API, aggregates results
per opponent, enriches profiles, ranks the matchups, and exports the payload
that feeds the static mini-app.

Set `USER` in the setup cell, then run the cells top to bottom. The final
payload is also written to `data/<user>_rivalries.json` for the static mini-app.

## Setup

Imports and shared helpers. `USER` is the Chess.com username to analyse.
`MIN_GAMES` is the minimum head-to-head length before an opponent can appear in
the score-ranked tables — without it, a single lucky game would top every
ranking. `JSON_TOP` caps how many rows each table ships.

The helpers encode chess.com's result semantics: the winner's `result` is
`"win"`/`"won"`/`"variantwin"`, while `"resigned"`, `"checkmated"` and
`"timeout"` belong to the _losing_ side — so `outcome_for` needs both players'
result fields to classify a game. `side_of` picks out the user's side of a game
JSON; `add_wdl`/`score_of` are the aggregation primitives; `enrich_profile`
fetches title/avatar/name for display later.

```python
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

USER = "RedEyesDarknessMetalDrago"
BASE = "https://api.chess.com/pub"
MAX_WORKERS = 8
MIN_GAMES = 5    # minimum games for score-based rankings (filters 1-game flukes)
JSON_TOP = 100   # rows shipped per score-ranked table
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)

# On the Chess.com API the winner's result is "win"/"won"/"variantwin";
# "resigned"/"checkmated"/"timeout"/"abandoned" are the loser's results.
WIN_RESULTS = {"win", "won", "variantwin"}
DRAW_RESULTS = {"agreed", "repetition", "insufficient", "startingposition"}
```

### `get_json`

Thin GET wrapper — centralises the User-Agent header chess.com requires and the
JSON decoding.

```python
def get_json(url):
    req = Request(url, headers={"User-Agent": "chess-rivalries-notebook/0.1"})
    with urlopen(req, timeout=30) as r:
        return json.loads(r.read())
```

### `iso_date`

Convert epoch seconds to `YYYY-MM-DD` — used for the first/last-seen bounds on
each opponent.

```python
def iso_date(ts):
    if not ts:
        return ""
    return datetime.fromtimestamp(int(ts), tz=timezone.utc).strftime("%Y-%m-%d")
```

### `outcome_for`

Classify a game from the user's perspective using **both** players' `result`
fields: the winner's result is `"win"`/`"won"`/`"variantwin"`, the loser's names
the method, and draws share a draw-method string. Classifying from both sides is
what makes timeout/resignation losses come out correctly.

```python
def outcome_for(user_result, opp_result):
    """Classify a game from the user's perspective using both result fields."""
    if user_result in WIN_RESULTS:
        return "win"
    if opp_result in WIN_RESULTS:
        return "loss"
    if user_result in DRAW_RESULTS or opp_result in DRAW_RESULTS:
        return "draw"
    return "loss"
```

### `side_of`

Return `(user_side, opponent_side)` for a game JSON, or `None` when `USER` isn't
one of the two players — the filter that decides which games count.

```python
def side_of(game, user_lower):
    """Return (user_side, opponent_side) or None when the user is absent."""
    white, black = game.get("white", {}), game.get("black", {})
    if white.get("username", "").lower() == user_lower:
        return white, black
    if black.get("username", "").lower() == user_lower:
        return black, white
    return None
```

### `add_wdl`

Increment an aggregation bucket's game count and the matching wins/draws/losses
counter in one place.

```python
def add_wdl(bucket, outcome):
    bucket["games"] += 1
    bucket[{"win": "wins", "draw": "draws", "loss": "losses"}[outcome]] += 1
```

### `score_of`

Score = (wins + 0.5 × draws) / games — the chess.com convention used for every
ranking below.

```python
def score_of(s):
    return (s["wins"] + 0.5 * s["draws"]) / s["games"] if s["games"] else 0.0
```

### `enrich_profile`

One `GET /player/{opp}` call → title/avatar/name for the opponents shown in the
tables; returns `{}` on failure so enrichment never breaks the run.

```python
def enrich_profile(username):
    try:
        p = get_json(f"{BASE}/player/{username}")
        return {
            "title": p.get("title") or "",
            "avatar": p.get("avatar") or "",
            "name": p.get("name") or "",
        }
    except Exception:
        return {}
```

## Fetch the profile and archive list

`GET /player/{user}` resolves the canonical username, and
`GET /player/{user}/games/archives` lists every monthly archive — one JSON blob
of games per month. For an active account this is 50+ archives; the next cell
scans them all in parallel.

```python
user_lower = USER.lower()
profile = get_json(f"{BASE}/player/{USER}")
archives = get_json(f"{BASE}/player/{USER}/games/archives").get("archives", [])
print(f"{USER}: {len(archives)} archives")
```

```text
RedEyesDarknessMetalDrago: 55 archives
```

## Scan archives for the user's games

`scan_archive` pulls one archive's JSON and keeps only games where `side_of`
finds `USER` on either side, recording the opponent's username and both sides'
raw `result` strings plus the game date. The `ThreadPoolExecutor` fans the
archive requests out across `MAX_WORKERS = 8` connections — the dominant cost of
the notebook, since each archive can hold hundreds of games.

### `scan_archive`

Pull one archive's JSON and keep only games involving `USER`, recording the
opponent's username, both sides' raw `result` strings, and the game date.
Classification is deferred to the aggregation step.

```python
def scan_archive(url):
    try:
        data = get_json(url)
    except Exception as e:
        print(f"  archive failed {url}: {e}")
        return []
    found = []
    for g in data.get("games", []):
        sides = side_of(g, user_lower)
        if sides is None:
            continue
        user_side, opp_side = sides
        opp = opp_side.get("username", "")
        if not opp:
            continue
        found.append({
            "opponent": opp,
            "opp_result": opp_side.get("result", ""),
            "user_result": user_side.get("result", ""),
            "date": iso_date(g.get("end_time")),
        })
    return found
```

## Scan all archives

Run `scan_archive` over every monthly archive in parallel, concatenate the kept
games — each a `(opponent, result, date)` triple — for the aggregation step.

```python
games = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(scan_archive, archives):
        games.extend(chunk)
print(f"{USER}: {len(games)} games total")
```

```text
RedEyesDarknessMetalDrago: 40974 games total
```

## Aggregate results per opponent

Every scanned game is classified win/draw/loss and folded into a per- opponent
bucket: games, W/D/L, and the first/last date seen (archives arrive
oldest-first, so the bounds fall out for free). `score_of` is the
chess.com-style score — wins count 1, draws 0.5.

```python
opp_agg = {}
for g in games:
    outcome = outcome_for(g["user_result"], g["opp_result"])
    key = g["opponent"].lower()
    o = opp_agg.setdefault(key, {
        "opponent": g["opponent"],
        "games": 0, "wins": 0, "draws": 0, "losses": 0,
        "first_date": g["date"], "last_date": g["date"],
    })
    add_wdl(o, outcome)
    # Archives arrive oldest->newest, so first/last seen are the bounds.
    if g["date"]:
        if not o["first_date"]:
            o["first_date"] = g["date"]
        o["last_date"] = g["date"]

opponents = sorted(opp_agg.values(),
                   key=lambda o: (-o["games"], o["opponent"].lower()))
for o in opponents:
    o["score"] = round(score_of(o), 4)
```

## Rank the opponents

From the aggregated table, four views emerge:

- `most` / `most_played` — sheer volume: who you play most.
- `best` / `worst` — score rankings restricted to `MIN_GAMES` games, the "who do
  you beat / who beats you" tables.
- `dead_heat` — the opponent whose score is closest to 50%, i.e. the true rival.
- `beat_me_most` — simply the worst matchup, for the callout card.

```python
contenders = [o for o in opponents if o["games"] >= MIN_GAMES]
best = sorted(contenders,
              key=lambda o: (-o["score"], -o["games"], o["opponent"].lower()))[:JSON_TOP]
worst = sorted(contenders,
               key=lambda o: (o["score"], -o["games"], o["opponent"].lower()))[:JSON_TOP]
dead_heat = (min(contenders,
                 key=lambda o: (abs(o["score"] - 0.5), -o["games"]))
             if contenders else None)
most_played = opponents[0] if opponents else None
beat_me_most = worst[0] if worst else None
most = opponents[:JSON_TOP]
len(opponents), len(contenders)
```

```text
(24730, 1066)
```

## Enrich opponent profiles

The rankings only carry usernames. Every opponent that appears in a callout or
table gets one `GET /player/{opponent}` call (parallel) to attach title, avatar
and display name — the fields the static mini-app renders.

```python
# Enrich every opponent the dashboard displays (callouts + both tables).
shown = {}
for o in [most_played, dead_heat, beat_me_most, *most, *best, *worst]:
    if o:
        shown[o["opponent"].lower()] = o
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    profiles = list(ex.map(lambda o: enrich_profile(o["opponent"]), shown.values()))
for o, prof in zip(shown.values(), profiles):
    o.update(prof)
```

## Build and write the payload

The final `*_rivalries.json` assembles the profile, the three callouts, both
score tables and the most-played table into one document. This is the file the
`/apps/rivalries/` mini-app consumes — kept next to the notebook under `data/`
(gitignored; the curated copy lives in `src/components/apps/rivalries/`).

```python
payload = {
    "username": profile.get("username") or USER,
    "player": {
        "name": profile.get("name") or "",
        "username": profile.get("username") or USER,
        "avatar": profile.get("avatar") or "",
        "url": f"https://www.chess.com/member/{USER}",
    },
    "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    "opponents": len(opponents),
    "min_games": MIN_GAMES,
    "most_played": most_played,
    "most": most,
    "dead_heat": dead_heat,
    "beat_me_most": beat_me_most,
    "best": best,
    "worst": worst,
}

out = DATA_DIR / f"{user_lower}_rivalries.json"
out.write_text(json.dumps(payload, indent=2) + "\n")
out
```

```text
PosixPath('/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_rivalries.json')
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown tables (via `pandas` `to_markdown`, which
needs `tabulate`), so the exported post shows the numbers as real tables.

```python
print(f"{USER}: {payload['opponents']} distinct opponents, "
      f"{len(games):,} games")
print("\nCallouts:")
for label, o in [("Most played", payload["most_played"]),
                 ("Dead heat", payload["dead_heat"]),
                 ("Beat me most", payload["beat_me_most"])]:
    if o:
        print(f"  {label:14} {o['opponent']:24} "
              f"{o['games']:>3}g  score {o['score'] * 100:5.1f}%")
print("\nI score against them most (top 5):")
for o in payload["best"][:5]:
    print(f"  {o['score'] * 100:5.1f}%  ({o['games']:>3}g)  {o['opponent']}")
print("\nThey score against me most (top 5):")
for o in payload["worst"][:5]:
    print(f"  {o['score'] * 100:5.1f}%  ({o['games']:>3}g)  {o['opponent']}")

# --- Markdown recap (rendered as tables in the exported post) ---
import pandas as pd

def _pct(x):
    return f"{x * 100:.1f}%" if x is not None else "-"

print(f"\n### {USER} — Rivalries\n")
print(f"{payload['opponents']:,} distinct opponents across {len(games):,} games\n")

def _opp_row(o):
    return {"Opponent": o["opponent"], "Games": o["games"],
            "W": o["wins"], "D": o["draws"], "L": o["losses"],
            "Score": _pct(o["score"]),
            "First": o.get("first_date") or "-",
            "Last": o.get("last_date") or "-"}

cards = [{"Card": label, "Opponent": o["opponent"], "Games": o["games"],
          "Score": _pct(o["score"])}
         for label, o in [("Most played", payload["most_played"]),
                          ("Dead heat", payload["dead_heat"]),
                          ("Beat me most", payload["beat_me_most"])] if o]
if cards:
    print("### Callouts\n")
    print(pd.DataFrame(cards).to_markdown(index=False))

if payload["best"]:
    print("\n### I score against them most\n")
    print(pd.DataFrame([_opp_row(o) for o in payload["best"][:10]])
          .to_markdown(index=False))
if payload["worst"]:
    print("\n### They score against me most\n")
    print(pd.DataFrame([_opp_row(o) for o in payload["worst"][:10]])
          .to_markdown(index=False))
```

```text
RedEyesDarknessMetalDrago: 24730 distinct opponents, 40,974 games

Callouts:
  Most played    wannabeeplayer            62g  score  76.6%
  Dead heat      Tham4242                  27g  score  50.0%
  Beat me most   ashwinikumar1081           8g  score   0.0%

I score against them most (top 5):
  100.0%  ( 12g)  BigMac9011
  100.0%  (  8g)  astgmtmr
  100.0%  (  8g)  Jay8877
  100.0%  (  6g)  jrphoner
  100.0%  (  6g)  Melvin01

They score against me most (top 5):
    0.0%  (  8g)  ashwinikumar1081
    0.0%  (  8g)  L8_Blooming_CHESS_Prodigy
    0.0%  (  7g)  bekim009
    0.0%  (  7g)  davidammi
    0.0%  (  6g)  Alex_kot

### RedEyesDarknessMetalDrago — Rivalries

24,730 distinct opponents across 40,974 games

### Callouts

| Card         | Opponent         |   Games | Score   |
|:-------------|:-----------------|--------:|:--------|
| Most played  | wannabeeplayer   |      62 | 76.6%   |
| Dead heat    | Tham4242         |      27 | 50.0%   |
| Beat me most | ashwinikumar1081 |       8 | 0.0%    |

### I score against them most

| Opponent      |   Games |   W |   D |   L | Score   | First      | Last       |
|:--------------|--------:|----:|----:|----:|:--------|:-----------|:-----------|
| BigMac9011    |      12 |  12 |   0 |   0 | 100.0%  | 2022-12-24 | 2022-12-24 |
| astgmtmr      |       8 |   8 |   0 |   0 | 100.0%  | 2021-10-14 | 2021-10-14 |
| Jay8877       |       8 |   8 |   0 |   0 | 100.0%  | 2021-10-15 | 2021-10-15 |
| jrphoner      |       6 |   6 |   0 |   0 | 100.0%  | 2025-08-20 | 2026-08-17 |
| Melvin01      |       6 |   6 |   0 |   0 | 100.0%  | 2023-04-10 | 2023-04-10 |
| sambhav       |       6 |   6 |   0 |   0 | 100.0%  | 2022-03-17 | 2022-07-03 |
| shrish2020    |       6 |   6 |   0 |   0 | 100.0%  | 2022-04-21 | 2023-02-21 |
| 1chidi        |       5 |   5 |   0 |   0 | 100.0%  | 2022-06-07 | 2022-10-10 |
| Crocodile2025 |       5 |   5 |   0 |   0 | 100.0%  | 2025-08-21 | 2026-09-13 |
| pdx4343       |       5 |   5 |   0 |   0 | 100.0%  | 2022-03-31 | 2023-01-11 |

### They score against me most

| Opponent                  |   Games |   W |   D |   L | Score   | First      | Last       |
|:--------------------------|--------:|----:|----:|----:|:--------|:-----------|:-----------|
| ashwinikumar1081          |       8 |   0 |   0 |   8 | 0.0%    | 2022-10-06 | 2023-07-25 |
| L8_Blooming_CHESS_Prodigy |       8 |   0 |   0 |   8 | 0.0%    | 2026-04-18 | 2026-09-14 |
| bekim009                  |       7 |   0 |   0 |   7 | 0.0%    | 2025-04-27 | 2026-12-02 |
| davidammi                 |       7 |   0 |   0 |   7 | 0.0%    | 2024-07-24 | 2026-11-24 |
| Alex_kot                  |       6 |   0 |   0 |   6 | 0.0%    | 2025-08-23 | 2026-02-24 |
| studenteyasmin            |       6 |   0 |   0 |   6 | 0.0%    | 2022-04-21 | 2022-12-25 |
| Amnay86                   |       5 |   0 |   0 |   5 | 0.0%    | 2026-06-03 | 2026-11-14 |
| anandpaxon                |       5 |   0 |   0 |   5 | 0.0%    | 2024-01-22 | 2026-04-06 |
| denreyyyyy                |       5 |   0 |   0 |   5 | 0.0%    | 2026-07-06 | 2026-07-15 |
| Dexo_Chess                |       5 |   0 |   0 |   5 | 0.0%    | 2026-03-06 | 2026-06-04 |
```

## How it works

- `GET /player/{user}/games/archives` lists monthly archive URLs.
- Each archive's JSON games are scanned in parallel; every game is classified
  win/draw/loss from both players' `result` fields.
- Opponents are aggregated, ranked by games played and by score (min `MIN_GAMES`
  games), then enriched via `GET /player/{opponent}` for title/avatar/name.

The interactive version lives at `/apps/rivalries/` on this site; the original
script is `page/mini-apps/chess/rivalries/rivalries.py` in the profile repo.
