---
title: 'chess.com Rivalries'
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
player's monthly game archives from the public chess.com API, aggregates
results per opponent, enriches profiles, and renders the same dashboard —
most played, dead heat, best score, worst matchup — as HTML.

Set `USER` in the setup cell, then run the cells top to bottom. The final
payload is also written to `data/<user>_rivalries.json` for the static
mini-app.

```python

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html import escape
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


def get_json(url):
    req = Request(url, headers={"User-Agent": "chess-rivalries-notebook/0.1"})
    with urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def iso_date(ts):
    if not ts:
        return ""
    return datetime.fromtimestamp(int(ts), tz=timezone.utc).strftime("%Y-%m-%d")


def outcome_for(user_result, opp_result):
    """Classify a game from the user's perspective using both result fields."""
    if user_result in WIN_RESULTS:
        return "win"
    if opp_result in WIN_RESULTS:
        return "loss"
    if user_result in DRAW_RESULTS or opp_result in DRAW_RESULTS:
        return "draw"
    return "loss"


def side_of(game, user_lower):
    """Return (user_side, opponent_side) or None when the user is absent."""
    white, black = game.get("white", {}), game.get("black", {})
    if white.get("username", "").lower() == user_lower:
        return white, black
    if black.get("username", "").lower() == user_lower:
        return black, white
    return None


def add_wdl(bucket, outcome):
    bucket["games"] += 1
    bucket[{"win": "wins", "draw": "draws", "loss": "losses"}[outcome]] += 1


def score_of(s):
    return (s["wins"] + 0.5 * s["draws"]) / s["games"] if s["games"] else 0.0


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

```python

user_lower = USER.lower()
profile = get_json(f"{BASE}/player/{USER}")
archives = get_json(f"{BASE}/player/{USER}/games/archives").get("archives", [])
print(f"{USER}: {len(archives)} archives")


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


games = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(scan_archive, archives):
        games.extend(chunk)
print(f"{USER}: {len(games)} games total")

```

```text

RedEyesDarknessMetalDrago: 54 archives
RedEyesDarknessMetalDrago: 40801 games total

```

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

(24667, 1055)

```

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

PosixPath('/Users/hieudoan/git/github.com/hieudoanm/chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_rivalries.json')

```

## How it works

- `GET /player/{user}/games/archives` lists monthly archive URLs.
- Each archive's JSON games are scanned in parallel; every game is
  classified win/draw/loss from both players' `result` fields.
- Opponents are aggregated, ranked by games played and by score (min
  `MIN_GAMES` games), then enriched via `GET /player/{opponent}` for
  title/avatar/name.

The interactive version lives at `/apps/rivalries/` on this site; the original
script is `page/mini-apps/chess/rivalries/rivalries.py` in the profile repo.
