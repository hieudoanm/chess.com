---
title: 'chess.con Insights'
description:
  'A chess.com and lichess.org-style insights dashboard rebuilt from the public
  chess.com API — accuracy, openings, time controls, colour splits, rating
  history, form and streaks.'
author: 'hieudoan'
date: '2026-11-29'
order: 3
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'lichess']
---
# chess.con Insights

What do the **Insights** dashboards of chess.com and lichess.org actually
measure — and how much of it can be rebuilt from public data? This notebook
reimplements the core of both products' insights features on top of the
chess.com public API alone:

- **chess.com Insights / Game Review** — accuracy, W/D/L splits by time
  control, opening performance, and recent form.
- **lichess.org Insights / performance** — score by opening, time control
  and colour, plus a ratings-over-time graph built from per-game rating
  snapshots.

Set `USER` in the setup cell, then run the cells top to bottom. The
aggregated payload is written to `data/` as JSON.

What is *not* replicated, honestly: per-move engine evaluations, blunder /
mistake / inaccuracy counts (chess.com does not expose evals publicly),
lichess puzzle ratings and puzzle-theme accuracy (that data lives on
lichess.org accounts, not chess.com), and most accuracy values — chess.com
only publishes per-game accuracies for a small share of games.

```python

import json
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

USER = "RedEyesDarknessMetalDrago"
BASE = "https://api.chess.com/pub"
MAX_WORKERS = 8
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)


def get_json(url):
    req = Request(url, headers={"User-Agent": "chess-insights-notebook/0.1"})
    with urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def outcome_for(player_result):
    """Map a chess.com player result string to win/draw/loss."""
    if player_result in ("win", "checkmated", "resigned", "timeout",
                         "won"):
        return "win"
    if player_result in ("draw", "agreed", "repetition", "insufficient",
                         "stalemate", "timevsinsufficient"):
        return "draw"
    return "loss"


def fmt_date(seconds):
    return datetime.fromtimestamp(
        seconds, tz=timezone.utc).strftime("%Y.%m.%d")


def opening_name(eco_url):
    """Turn a chess.com openings URL into a readable name."""
    slug = eco_url.rstrip("/").rsplit("/", 1)[-1]
    return " ".join(w.capitalize() for w in slug.split("-") if w)

```

```python

profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username", USER)
player_info = {
    "name": profile.get("name", ""),
    "country": profile.get("country", ""),
    "joined": profile.get("joined", 0),
    "url": profile.get("url", ""),
    "avatar": profile.get("avatar", ""),
}
stats = get_json(f"{BASE}/player/{canonical}/stats")
ratings = {}
for key, section in stats.items():
    last = (section or {}).get("last") or {}
    if key.startswith("chess_") and last.get("rating"):
        ratings[key.removeprefix("chess_")] = last["rating"]
print(f"Player: {canonical} ({player_info['name']})")
print(f"Ratings: {ratings}")

archives = sorted(
    get_json(f"{BASE}/player/{canonical}/games/archives")
    .get("archives", [])
)
print(f"Archives to scan: {len(archives)}")

user_lower = canonical.lower()


def fetch_archive(url):
    try:
        return get_json(url).get("games", [])
    except Exception as e:
        print(f"  archive failed {url}: {e}")
        return []


def normalize(g):
    """Flatten one chess.com JSON game into an insight record."""
    white = g.get("white", {})
    black = g.get("black", {})
    if white.get("username", "").lower() == user_lower:
        me, opp, color = white, black, "white"
    elif black.get("username", "").lower() == user_lower:
        me, opp, color = black, white, "black"
    else:
        return None
    acc = g.get("accuracies") or {}
    return {
        "date": fmt_date(g.get("end_time", 0)),
        "opponent": opp.get("username", ""),
        "color": color,
        "outcome": outcome_for(me.get("result", "")),
        "result": g.get("result", ""),
        "opening": opening_name(g.get("eco", "")),
        "time_class": g.get("time_class", "-"),
        "time_control": g.get("time_control", "-"),
        "rated": bool(g.get("rated")),
        "my_rating": me.get("rating"),
        "opp_rating": opp.get("rating"),
        "accuracy": acc.get(color),
        "opp_accuracy": acc.get("black" if color == "white" else "white"),
    }


games = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(fetch_archive, archives):
        games.extend(r for g in chunk if (r := normalize(g)))

games.sort(key=lambda g: g["date"])
print(f"Games analysed: {len(games)}")

```

```text

Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2078, 'blitz': 2046}
Archives to scan: 54
Games analysed: 40801

```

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


def mean(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 1) if xs else None


totals = wdl(games)
by_class = {c: wdl([g for g in games if g["time_class"] == c])
            for c in ("bullet", "blitz", "rapid", "daily")}
by_color = {c: wdl([g for g in games if g["color"] == c])
            for c in ("white", "black")}

# Opening performance — lichess Insights style: score per opening.
opening_agg = {}
for g in games:
    e = opening_agg.setdefault(g["opening"] or "?", {
        "name": g["opening"], "games": 0, "wins": 0, "draws": 0,
        "losses": 0,
    })
    e["games"] += 1
    e[{"win": "wins", "draw": "draws", "loss": "losses"}[g["outcome"]]] += 1
by_opening = sorted(
    ({"name": e["name"], "games": e["games"], "wins": e["wins"],
      "draws": e["draws"], "losses": e["losses"],
      "score": round((e["wins"] + 0.5 * e["draws"]) / e["games"], 4)}
     for e in opening_agg.values()),
    key=lambda x: (-x["games"], x["name"]),
)

# Accuracy profile — chess.com Insights style. chess.com only publishes
# accuracies for a small share of games.
acc_games = [g for g in games if g["accuracy"] is not None]
accuracy = {
    "games": len(acc_games),
    "mean": mean([g["accuracy"] for g in acc_games]),
    "by_outcome": {
        o: mean([g["accuracy"] for g in acc_games if g["outcome"] == o])
        for o in ("win", "draw", "loss")
    },
    "sloppy": sum(1 for g in acc_games if g["accuracy"] < 70),
    "worst": sorted(acc_games, key=lambda g: g["accuracy"])[:10],
}

# Ratings over time — the lichess Insights graph analogue. Each game's
# `rating` field is the player's rating *for that time class* at that
# moment, so the per-game series is a real rating history.
rating_history = {}
for g in games:
    if g["my_rating"] is None:
        continue
    rating_history.setdefault(g["time_class"], []).append(
        {"date": g["date"], "rating": g["my_rating"],
         "opponent": g["opp_rating"]})
for rows in rating_history.values():
    rows.sort(key=lambda r: r["date"])

# Monthly form — score and volume per month.
monthly = {}
for g in games:
    m = g["date"][:7]
    e = monthly.setdefault(m, {"games": 0, "wins": 0, "draws": 0,
                               "losses": 0})
    e["games"] += 1
    e[{"win": "wins", "draw": "draws", "loss": "losses"}[g["outcome"]]] += 1
form = [{"month": m, **e,
         "score": round((e["wins"] + 0.5 * e["draws"]) / e["games"], 4)}
        for m, e in sorted(monthly.items())]

# Streaks.
best_unbeaten = best_wins = best_skid = 0
cu = cw = cs = 0
for g in games:
    o = g["outcome"]
    if o == "loss":
        cu = cw = 0
        cs += 1
        best_skid = max(best_skid, cs)
    elif o == "win":
        cu += 1
        cw += 1
        cs = 0
        best_wins = max(best_wins, cw)
    else:
        cu += 1
        cs = 0
    best_unbeaten = max(best_unbeaten, cu)
streaks = {"unbeaten": best_unbeaten, "wins_between_defeats": best_wins,
           "worst_skid": best_skid}

insights = {
    "username": canonical,
    "player": player_info,
    "generated_at": datetime.now(timezone.utc).isoformat(
        timespec="seconds"),
    "ratings": ratings,
    "totals": totals,
    "by_class": by_class,
    "by_color": by_color,
    "by_opening": by_opening,
    "accuracy": accuracy,
    "rating_history": rating_history,
    "form": form,
    "streaks": streaks,
    "games": games,
}
(DATA_DIR / f"{canonical.lower()}_insights.json").write_text(
    json.dumps(insights, indent=2) + "\n")

# Slim payload for the static /posts/insights/ page on this site —
# aggregates only, with rating history thinned to last rating per month.
slug = canonical.lower()
rating_monthly = {}
for cls, rows in rating_history.items():
    by_month = {}
    for r in rows:
        by_month[r["date"][:7]] = r["rating"]
    rating_monthly[cls] = [
        {"month": m, "rating": by_month[m]}
        for m in sorted(by_month)
    ]
summary = {
    "username": canonical,
    "player": player_info,
    "generated_at": insights["generated_at"],
    "ratings": ratings,
    "totals": totals,
    "by_class": by_class,
    "by_color": by_color,
    "by_opening": by_opening[:50],
    "accuracy": accuracy,
    "rating_monthly": rating_monthly,
    "form": form,
    "streaks": streaks,
    "recent": list(reversed(games))[:50],
}
(DATA_DIR / f"{slug}_insights_summary.json").write_text(
    json.dumps(summary, indent=2) + "\n")
(len(games), totals)

```

```text

(40801, {'games': 40801, 'wins': 37601, 'draws': 3119, 'losses': 81, 'score': 0.9598})

```

## How it works

- `GET /player/{user}` supplies the profile; `GET /player/{user}/stats`
  supplies the current rating per time control.
- `GET /player/{user}/games/archives` lists monthly archives; fetching an
  archive URL directly returns every game as JSON with per-side `result`,
  `rating` snapshots, `time_class`, `time_control`, an `eco` openings URL,
  and — for a minority of games — an `accuracies` object.
- W/D/L comes from the player's `result` field on their side of the game;
  opening names are recovered from the ECO URL slug.
- Two payloads are written: the full `*_insights.json` and a slim
  `*_insights_summary.json` (aggregates + monthly rating history) that
  feeds the interactive `/apps/insights/` page on this site.

The same insights power the static pages on this site where they overlap —
see [/versus-masters/](/apps/versus-masters/) for the titled-opponent breakdown
and [/rivalries/](/apps/rivalries/) for the opponent-frequency view.
