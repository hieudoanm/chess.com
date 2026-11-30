---
title: 'chess.com Versus Masters (Python Version)'
description:
  'A Chess.com player’s record against titled players — GMs, IMs, FMs, CMs, NMs
  and the women titles — broken down by title, opening, and time control.'
author: 'hieudoan'
date: '2026-11-29'
order: 2
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com']
---

# chess.com Versus Masters

What is a Chess.com player's record against titled players? This notebook is the
Mars port of the `versus-masters` mini-app: it downloads the public
titled-player lists, scans every monthly game archive for games against GMs,
IMs, FMs, CMs and NMs (plus the women titles), aggregates the results by speed,
title and opening, and exports the payloads that feed the static mini-app and
CSVs.

Set `USER` in the setup cell, then run the cells top to bottom. CSVs and the
JSON payload are written to `data/` for the static mini-app.

## Setup

Imports and shared helpers. `TITLES` is the set of FIDE-style titles the
analysis covers — the ten most common on chess.com. `SPEEDS` is the fixed
ordering used for every time-control split.

`get_json`/`get_text` are the two fetch primitives (JSON vs raw PGN). `speed_of`
buckets `TimeControl` into bullet/blitz/rapid/other. `iter_games` is a small
state machine that yields the `[Tag "value"]` header dict of each game inside a
multi-game PGN blob — the archive PGN endpoint returns one big text file, not
JSON, which is why this notebook parses PGN instead of the JSON archives the
other notebooks use.

```python
import csv
import json
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

USER = "RedEyesDarknessMetalDrago"
BASE = "https://api.chess.com/pub"
TITLES = ["GM", "IM", "FM", "CM", "NM", "WGM", "WIM", "WFM", "WCM", "WNM"]
MAX_WORKERS = 8
SPEEDS = ["bullet", "blitz", "rapid", "-"]
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)
```

### `speed_of`

Classify a `base+increment` time control string as bullet (<3 min), blitz (<10
min) or rapid — the speed buckets used for every split below.

```python
def speed_of(time_control):
    """Classify a 'base+increment' time control as bullet/blitz/rapid."""
    base = time_control.split("+")[0].strip()
    if not base.isdigit():
        return "-"
    secs = int(base)
    if secs < 180:
        return "bullet"
    if secs < 600:
        return "blitz"
    return "rapid"
```

### `get_json`

GET wrapper returning parsed JSON — used for the titled-player lists and profile
endpoints.

```python
def get_json(url):
    req = Request(url, headers={"User-Agent": "chess-versus-notebook/0.1"})
    with urlopen(req, timeout=30) as r:
        return json.loads(r.read())
```

### `get_text`

GET wrapper returning raw text — needed because the archive PGN endpoint doesn't
return JSON.

```python
def get_text(url):
    req = Request(url, headers={"User-Agent": "chess-versus-notebook/0.1"})
    with urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8")
```

### `iter_games`

State machine that yields each game's `[Tag "value"]` header dict from a
multi-game PGN blob. PGN archives are one big text file, so games are delimited
by blank lines — this is the parser that recovers per-game metadata (White,
Black, Result, ECO, TimeControl, Date).

```python
def iter_games(pgn):
    """Yield header dicts for each game in a PGN blob."""
    headers = {}
    for line in pgn.splitlines():
        line = line.strip()
        if line.startswith("[") and line.endswith("]"):
            m = re.match(r'\[(\w+)\s+"(.*)"\]', line)
            if m:
                headers[m.group(1)] = m.group(2)
        elif line == "" or not line.startswith("["):
            if headers:
                yield headers
                headers = {}
    if headers:
        yield headers
```

## Fetch the titled-player lists

`GET /titled/{title}` returns every chess.com username holding that title. The
loop builds `titled`: a lowercase-username → set-of-titles map used later to
decide whether a game opponent "counts" as a master. A player can hold several
titles, hence the set.

```python
print("Fetching titled players...")
titled = defaultdict(set)
for title in TITLES:
    players = get_json(f"{BASE}/titled/{title}").get("players", [])
    for p in players:
        titled[p.lower()].add(title)
    print(f"  {title}: {len(players)} players")
print(f"Total titled usernames: {len(titled)}")
```

```text
Fetching titled players...
  GM: 1752 players
  IM: 2712 players
  FM: 5041 players
  CM: 2813 players
  NM: 2640 players
  WGM: 272 players
  WIM: 495 players
  WFM: 1005 players
  WCM: 670 players
  WNM: 34 players
Total titled usernames: 17434
```

## Fetch the profile and archive list

Standard preamble shared with the other notebooks: resolve the canonical
username, build `player_info` for the payload, and list the monthly game
archives. `user_lower` is the lowercase form used for all matching.

```python
profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username", USER)
player_info = {
    "name": profile.get("name", ""),
    "country": profile.get("country", ""),
    "joined": profile.get("joined", 0),
    "last_online": profile.get("last_online", 0),
    "status": profile.get("status", ""),
    "url": profile.get("url", ""),
    "avatar": profile.get("avatar", ""),
}
print(f"Player: {canonical} ({player_info['name']})")

archives = get_json(f"{BASE}/player/{canonical}/games/archives").get("archives", [])
archives.sort()
print(f"Archives to scan: {len(archives)}")

user_lower = canonical.lower()
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 54
```

## Scan PGN archives for titled opponents

For each archive, `get_text(f"{url}/pgn")` downloads the raw PGN and
`iter_games` yields per-game headers. `game_outcome` checks whether the user is
White or Black and returns the opponent — then `titled` decides if that opponent
holds a title. Surviving games record opponent, titles, date, result, outcome
(derived from the PGN `Result` tag plus colour), ECO and speed.

Archives are scanned in parallel with progress every ten.

### `game_outcome`

Return `(opponent, user_is_white)` when the game involves `USER`, else `None`.
Knowing the user's colour is what lets the PGN `Result` tag be oriented
correctly — `1-0` means White won, which is only a user win when the user is
White.

```python
def game_outcome(g):
    """Return (opponent, user_is_white) if the game involves a titled player."""
    white = g.get("White", "").lower()
    black = g.get("Black", "").lower()
    if white == user_lower:
        return black, True
    if black == user_lower:
        return white, False
    return None
```

### `scan_archive`

Download one archive's PGN, yield its games, and keep only those against titled
opponents. Outcome comes from the `Result` tag plus the user's colour; each kept
game records opponent, titles, date, ECO and speed.

```python
def scan_archive(url):
    try:
        pgn = get_text(f"{url}/pgn")
    except Exception as e:
        print(f"  archive failed {url}: {e}")
        return []
    found = []
    for g in iter_games(pgn):
        info = game_outcome(g)
        if info is None:
            continue
        opp, is_white = info
        titles = titled.get(opp)
        if not titles:
            continue
        result = g.get("Result", "*")
        if result == "1/2-1/2":
            outcome = "draw"
        elif (is_white and result == "1-0") or (not is_white and result == "0-1"):
            outcome = "win"
        else:
            outcome = "loss"
        tc = g.get("TimeControl", "-")
        found.append({
            "opponent": opp,
            "title": "/".join(sorted(titles)),
            "date": g.get("Date", ""),
            "result": result,
            "outcome": outcome,
            "eco": g.get("ECO", ""),
            "time_control": tc,
            "speed": speed_of(tc),
        })
    return found
```

## Scan all archives

Run `scan_archive` over every monthly archive in parallel (PGN is much larger
than JSON, hence the progress prints), then sort the kept games by date.

```python
games = []
done = 0
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(scan_archive, archives):
        games.extend(chunk)
        done += 1
        if done % 10 == 0:
            print(f"  scanned {done}/{len(archives)}")

games.sort(key=lambda g: g["date"])
print(f"Games vs titled players: {len(games)}")
```

```text
  scanned 10/54
  scanned 20/54
  scanned 30/54
  scanned 40/54
  scanned 50/54
Games vs titled players: 184
```

## Aggregate per opponent

Fold the kept games into one W/D/L bucket per opponent title-combo, tracking
first/last date, then emit a sorted `opponents` list with score. This is the
per-opponent table behind the mini-app's opponent view.

```python
# Per-opponent W/D/L aggregation
agg = {}
for g in games:
    e = agg.setdefault(g["opponent"], {
        "title": g["title"], "games": 0, "wins": 0, "draws": 0, "losses": 0,
        "first": "", "last": "",
    })
    e["games"] += 1
    e[{"win": "wins", "draw": "draws", "loss": "losses"}[g["outcome"]]] += 1
    if not e["first"] or g["date"] < e["first"]:
        e["first"] = g["date"]
    if g["date"] > e["last"]:
        e["last"] = g["date"]

opponents = []
for opp, e in sorted(agg.items(), key=lambda kv: (-kv[1]["games"], kv[0])):
    score = (e["wins"] + 0.5 * e["draws"]) / e["games"] if e["games"] else 0.0
    opponents.append({
        "opponent": opp, "title": e["title"], "games": e["games"],
        "wins": e["wins"], "draws": e["draws"], "losses": e["losses"],
        "score": round(score, 4),
        "first_date": e["first"], "last_date": e["last"],
    })
```

## Split by speed, title and opening

Three breakdowns of the same game set:

- `by_speed` — record per time-control bucket.
- `by_title` — record against holders of each title, including how many distinct
  players hold it and a per-speed sub-split.
- `by_eco` — record per ECO opening code.

`wdl` is the shared rollup helper. The `stats` dict assembles everything into
the payload shape the static app consumes.

### `wdl`

Standard rollup — games / wins / draws / losses plus score (wins + half draws
over games).

```python
def wdl(rows):
    w = sum(g["outcome"] == "win" for g in rows)
    d = sum(g["outcome"] == "draw" for g in rows)
    l = sum(g["outcome"] == "loss" for g in rows)
    n = len(rows)
    return {
        "games": n, "wins": w, "draws": d, "losses": l,
        "score": round((w + 0.5 * d) / n, 4) if n else 0.0,
    }
```

## Compute the splits

Using `wdl`: `by_speed` per time-control bucket, `by_title` per title (with
player counts and per-speed sub-splits), `by_eco` per opening — then assemble
everything into the `stats` payload.

```python
by_speed = {s: wdl([g for g in games if g["speed"] == s]) for s in SPEEDS}

title_users = defaultdict(set)
for o in opponents:
    for t in o["title"].split("/"):
        title_users[t].add(o["opponent"])
by_title = []
for t in TITLES:
    rows = [g for g in games if t in g["title"].split("/")]
    entry = wdl(rows)
    entry["title"] = t
    entry["players"] = len(title_users.get(t, ()))
    entry["usernames"] = sorted(title_users.get(t, ()))
    entry["by_speed"] = {s: wdl([g for g in rows if g["speed"] == s])
                         for s in SPEEDS}
    by_title.append(entry)

eco_agg = {}
for g in games:
    e = eco_agg.setdefault(g["eco"],
                           {"games": 0, "wins": 0, "draws": 0, "losses": 0})
    e["games"] += 1
    e[{"win": "wins", "draw": "draws", "loss": "losses"}[g["outcome"]]] += 1
by_eco = sorted(
    ({"eco": eco, "games": e["games"], "wins": e["wins"],
      "draws": e["draws"], "losses": e["losses"],
      "score": round((e["wins"] + 0.5 * e["draws"]) / e["games"], 4)}
     for eco, e in eco_agg.items()),
    key=lambda x: (-x["games"], x["eco"]),
)

stats = {
    "username": canonical,
    "player": player_info,
    "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    "totals": wdl(games),
    "by_speed": by_speed,
    "by_title": by_title,
    "by_eco": by_eco,
    "opponents": opponents,
    "games": games,
}
len(opponents), stats["totals"]
```

```text
(127, {'games': 184, 'wins': 93, 'draws': 18, 'losses': 73, 'score': 0.5543})
```

## Export payloads

Three artefacts: `*_games.csv` (one row per titled-opponent game),
`*_games.json` + `*_opponents.json` (the raw records), and `*_stats.json` — the
aggregated payload that feeds `/apps/versus-masters/`. All written under `data/`
next to the notebook.

```python
# CSV + JSON exports next to the notebook working directory
slug = canonical.lower()
with open(DATA_DIR / f"{slug}_games.csv", "w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["opponent", "title", "date", "result", "outcome",
                "eco", "time_control", "speed"])
    for g in games:
        w.writerow([g["opponent"], g["title"], g["date"], g["result"],
                    g["outcome"], g["eco"], g["time_control"], g["speed"]])
(DATA_DIR / f"{slug}_games.json").write_text(
    json.dumps(games, indent=2) + "\n")
(DATA_DIR / f"{slug}_opponents.json").write_text(
    json.dumps(opponents, indent=2) + "\n")
out = DATA_DIR / f"{slug}_stats.json"
out.write_text(json.dumps(stats, indent=2) + "\n")
out
```

```text
PosixPath('/Users/hieudoan/git/github.com/hieudoanm/chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_stats.json')
```

## Results summary

Text recap of the headline numbers — overall score vs titled players, the
speed/title/opening splits, and the most-played titled opponents.

```python
print(f"{canonical}: {stats['totals']['games']} games vs titled "
      f"players, score {stats['totals']['score']:.1%}")
print(f"{len(stats['opponents'])} distinct titled opponents")
print("\nBy time control:")
for s in SPEEDS:
    v = stats["by_speed"][s]
    if v["games"]:
        print(f"  {s:7} {v['games']:>5}g  score {v['score'] * 100:5.1f}%")
print("\nBy title:")
for t in stats["by_title"]:
    if t["games"]:
        print(f"  {t['title']:4} {t['games']:>5}g vs {t['players']:>4} players  "
              f"score {t['score'] * 100:5.1f}%")
print("\nTop ECO openings:")
for e in stats["by_eco"][:5]:
    print(f"  {e['score'] * 100:5.1f}%  ({e['games']:>3}g)  {e['eco']}")
print("\nMost played titled opponents:")
for o in stats["opponents"][:5]:
    print(f"  {o['games']:>3}g  score {o['score'] * 100:5.1f}%  "
          f"{o['opponent']} ({o['title']})")
```

```text
redeyesdarknessmetaldrago: 184 games vs titled players, score 55.4%
127 distinct titled opponents

By time control:
  bullet    150g  score  57.0%
  blitz      34g  score  48.5%

By title:
  GM       4g vs    2 players  score   0.0%
  IM       4g vs    3 players  score  75.0%
  FM      42g vs   28 players  score  54.8%
  CM      39g vs   28 players  score  51.3%
  NM      63g vs   42 players  score  58.7%
  WIM      5g vs    4 players  score  80.0%
  WFM      9g vs    9 players  score  72.2%
  WCM     17g vs   10 players  score  50.0%
  WNM      1g vs    1 players  score   0.0%

Top ECO openings:
   58.8%  ( 74g)  A01
   52.3%  ( 44g)  B06
   73.7%  ( 19g)  A40
   50.0%  (  9g)  A04
   31.2%  (  8g)  A06

Most played titled opponents:
    8g  score  81.2%  fpawn (NM)
    5g  score  80.0%  coachric (NM)
    4g  score  12.5%  backtothebeginning (CM)
    4g  score  75.0%  leykunmesfin (FM)
    4g  score  50.0%  lilyrishu (WCM)
```

## How it works

- `GET /titled/{title}` lists every player holding each FIDE-style title.
- Each monthly archive is fetched as PGN (`{archive}/pgn`) and parsed into
  per-game header tags; games against titled opponents are kept.
- W/D/L is derived from the PGN `Result` tag and the player's colour; speed
  comes from `TimeControl`, openings from `ECO`.
- The payload feeds the interactive `/apps/versus-masters/` page on this site;
  the original script is `page/mini-apps/chess/versus-masters/versus.py` in the
  profile repo.
