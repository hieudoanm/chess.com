---
title: 'chess.com Versus Masters'
description:
  'A Chess.com player’s record against titled players — GMs, IMs, FMs, CMs, NMs
  and the women titles — broken down by title, opening, and time control.'
author: 'hieudoan'
date: '2026-11-29'
order: 2
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com']
---
# chess.com Versus Masters

What is a Chess.com player's record against titled players? This notebook is
the Mars port of the `versus-masters` mini-app: it downloads the public
titled-player lists, scans every monthly game archive for games against
GMs, IMs, FMs, CMs and NMs (plus the women titles), and renders the same
dashboard — score by time control, by title, top ECO openings, recent
form, per-opponent records, and every game — as HTML.

Set `USER` in the setup cell, then run the cells top to bottom. CSVs and
the JSON payload are written to `data/` for the static mini-app.

```python

import csv
import json
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html import escape
from pathlib import Path
from urllib.request import Request, urlopen

USER = "RedEyesDarknessMetalDrago"
BASE = "https://api.chess.com/pub"
TITLES = ["GM", "IM", "FM", "CM", "NM", "WGM", "WIM", "WFM", "WCM", "WNM"]
MAX_WORKERS = 8
SPEEDS = ["bullet", "blitz", "rapid", "-"]
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)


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


def get_json(url):
    req = Request(url, headers={"User-Agent": "chess-versus-notebook/0.1"})
    with urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def get_text(url):
    req = Request(url, headers={"User-Agent": "chess-versus-notebook/0.1"})
    with urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8")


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

```python

print("Fetching titled players...")
titled = defaultdict(set)
for title in TITLES:
    players = get_json(f"{BASE}/titled/{title}").get("players", [])
    for p in players:
        titled[p.lower()].add(title)
    print(f"  {title}: {len(players)} players")
print(f"Total titled usernames: {len(titled)}")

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


def game_outcome(g):
    """Return (opponent, user_is_white) if the game involves a titled player."""
    white = g.get("White", "").lower()
    black = g.get("Black", "").lower()
    if white == user_lower:
        return black, True
    if black == user_lower:
        return white, False
    return None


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

Fetching titled players...
  GM: 1752 players
  IM: 2712 players
  FM: 5038 players
  CM: 2808 players
  NM: 2640 players
  WGM: 272 players
  WIM: 495 players
  WFM: 1005 players
  WCM: 670 players
  WNM: 34 players
Total titled usernames: 17426
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 54
  scanned 10/54
  scanned 20/54
  scanned 30/54
  scanned 40/54
  scanned 50/54
Games vs titled players: 184

```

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


def wdl(rows):
    w = sum(g["outcome"] == "win" for g in rows)
    d = sum(g["outcome"] == "draw" for g in rows)
    l = sum(g["outcome"] == "loss" for g in rows)
    n = len(rows)
    return {
        "games": n, "wins": w, "draws": d, "losses": l,
        "score": round((w + 0.5 * d) / n, 4) if n else 0.0,
    }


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

## How it works

- `GET /titled/{title}` lists every player holding each FIDE-style title.
- Each monthly archive is fetched as PGN (`{archive}/pgn`) and parsed into
  per-game header tags; games against titled opponents are kept.
- W/D/L is derived from the PGN `Result` tag and the player's colour;
  speed comes from `TimeControl`, openings from `ECO`.
- The payload feeds the interactive `/apps/versus-masters/` page on this site; the
  original script is `page/mini-apps/chess/versus-masters/versus.py` in
  the profile repo.
