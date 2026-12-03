---
title: 'chess.com Insights (Python Version)'
description:
  'A chess.com and lichess.org-style insights dashboard rebuilt from the public
  chess.com API — accuracy, openings, time controls, colour splits, rating
  history, form and streaks.'
author: 'hieudoan'
date: '2026-11-29'
order: 3
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'lichess']
---

# chess.com Insights

Chess.com's 2021 **Insights** launch promised three things: identify your
strengths, pinpoint your weaknesses, and discover whimsical stats. This notebook
rebuilds as much of that as the public API allows, alongside the
lichess.org-style performance dashboard:

- **Strengths / weaknesses** — score by time control, colour, opening, time of
  day (UTC), a wild-vs-solid proxy, and frequent opponents' countries.
- **Whimsical stats** — daypart splits, streaks, and best/worst buckets.
- **lichess.org Insights analogue** — accuracy, rating history and monthly form
  (accuracy is sparse: chess.com publishes it for few games).

Set `USER` in the setup cell, then run the cells top to bottom. The aggregated
payload is written to `data/` as JSON.

Honest gaps: no engine evals, no blunder / mistake / inaccuracy counts, no
official sharp-vs-solid or piece-hanging stats, and opponent country is enriched
only for the most frequent opponents (`COUNTRY_TOP_OPPONENTS`).

## Setup

Imports and shared helpers. `USER` is the Chess.com username; `DATA_DIR` is
where payloads land. Beyond the usual `get_json` fetch wrapper, this notebook
needs two extras:

- `pgn_wildness` — a wild-vs-solid _proxy_: it strips PGN headers and comments
  from the movetext, then measures capture/check density (`x`, `+`, `#` tokens
  per move). Chess.com's official style stats are not public, so this is an
  approximation, documented as such.
- `daypart` / `fmt_date` / `opening_name` — bucket an epoch hour into
  night/morning/afternoon/evening (UTC), format dates, and decode ECO URL slugs
  into opening names.

`outcome_for` maps a single side's `result` string to win/draw/loss — note this
notebook uses the _player's own_ result field (the newer notebooks use both
sides; see the How-it-works cell for the semantics).

```python
import json
import re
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
```

### `get_json`

Thin GET wrapper — every API call in the notebook goes through here so the
User-Agent header (which chess.com requires) and the JSON decoding live in
exactly one place.

```python
def get_json(url):
    req = Request(url, headers={"User-Agent": "chess-insights-notebook/0.1"})
    with urlopen(req, timeout=30) as r:
        return json.loads(r.read())
```

### `outcome_for`

Map a player's own `result` string to win/draw/loss. Note the one-sided
semantics this relies on: the winner's result is `"win"` while the loser's names
the method (`"resigned"`, `"checkmated"`, `"timeout"`). This helper is applied
to the user's side only — the newer notebooks in this folder classify from
_both_ sides' result fields instead, which is more robust.

```python
def outcome_for(player_result):
    """Map a chess.com player result string to win/draw/loss."""
    if player_result in ("win", "checkmated", "resigned", "timeout",
                         "won"):
        return "win"
    if player_result in ("draw", "agreed", "repetition", "insufficient",
                         "stalemate", "timevsinsufficient"):
        return "draw"
    return "loss"
```

### `fmt_date`

Convert epoch seconds to a `YYYY.MM.DD` label — the format used for monthly
grouping and display throughout.

```python
def fmt_date(seconds):
    return datetime.fromtimestamp(
        seconds, tz=timezone.utc).strftime("%Y.%m.%d")
```

### `opening_name`

Decode an ECO URL slug such as `Nimzowitsch-Larsen-Attack-Classical-Variation`
into a readable opening title by splitting on dashes and capitalising.

```python
def opening_name(eco_url):
    """Turn a chess.com openings URL into a readable name."""
    slug = eco_url.rstrip("/").rsplit("/", 1)[-1]
    return " ".join(w.capitalize() for w in slug.split("-") if w)
```

### `pgn_wildness`

Wild-vs-solid _proxy_: strip PGN headers and comments from the movetext, then
measure capture/check density (`x`, `+`, `#` tokens per move). Chess.com's
official sharp-vs-solid classification is not public, so this token-density
measure stands in for it — treat the split as approximate.

```python
def pgn_wildness(pgn):
    """Capture/check density in the PGN movetext — a wild-vs-solid proxy."""
    lines = [ln for ln in pgn.replace("\r\n", "\n").splitlines()
             if not ln.startswith("[")]
    movetext = "\n".join(lines)
    movetext = re.sub(r"\{[^}]*\}", "", movetext)
    movetext = re.sub(r"\d+\.+", " ", movetext)
    tokens = [t for t in movetext.split()
              if t not in ("1-0", "0-1", "1/2-1/2", "*")]
    if not tokens:
        return 0.0
    tactical = sum(("x" in t) + ("+" in t or "#" in t) for t in tokens)
    return round(tactical / len(tokens), 4)
```

### `daypart`

Bucket a UTC hour into night/morning/afternoon/evening — the time-of-day
dimension used by the whimsical stats.

```python
def daypart(hour):
    if 6 <= hour < 12:
        return "morning"
    if 12 <= hour < 18:
        return "afternoon"
    if 18 <= hour < 22:
        return "evening"
    return "night"
```

## Fetch profile, ratings and archives

`GET /player/{user}` + `/stats` give the profile card and current rating per
time control. The archives endpoint lists the monthly game archives to scan.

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
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

## Normalise each game

`fetch_archive` wraps one archive call with error tolerance. `normalize`
flattens a game JSON into an insight record: date, UTC hour (for daypart
splits), `wildness` from the PGN, opponent, colour, outcome, opening, time
class/control, rating snapshots for both sides, and accuracies where published.
Games not involving `USER` return `None`.

```python
user_lower = canonical.lower()
```

### `fetch_archive`

Fetch one monthly archive's game list, returning an empty list on failure so a
single bad archive can't abort the whole scan.

```python
def fetch_archive(url):
    try:
        return get_json(url).get("games", [])
    except Exception as e:
        print(f"  archive failed {url}: {e}")
        return []
```

### `normalize`

Flatten one game JSON into an insight record: date, UTC hour (for daypart
splits), `wildness` from the PGN, opponent, colour, outcome, opening name, time
class/control, rating snapshots for both sides, and accuracies where published.
Returns `None` for games that don't involve `USER` — the caller filters those
out.

```python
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
        "end_time": g.get("end_time"),
        "hour_utc": datetime.fromtimestamp(
            g.get("end_time") or 0, tz=timezone.utc).hour,
        "wildness": pgn_wildness(g.get("pgn", "")),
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
```

## Scan all archives

Fan the archive requests out over `MAX_WORKERS` threads, normalise every game,
drop non-matches, and sort by date — the ordering the streak and form analyses
rely on.

```python
games = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(fetch_archive, archives):
        games.extend(r for g in chunk if (r := normalize(g)))

games.sort(key=lambda g: g["date"])
print(f"Games analysed: {len(games)}")
```

```text
Games analysed: 40974
```

## Core W/D/L splits

`wdl` is the standard rollup; `mean` is its numeric cousin for accuracies. The
first aggregates are the bread-and-butter splits every insights dashboard leads
with: `totals`, `by_class` (time control) and `by_color`.

### `wdl`

The standard rollup used everywhere below: games / wins / draws / losses plus
`score` (wins + half draws, over games) — the chess.com scoring convention.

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

### `mean`

Numeric mean that skips `None` values — needed because accuracies exist for only
a small share of games.

```python
def mean(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 1) if xs else None
```

## Apply the core splits

Roll the classified games up three ways: `totals` overall, `by_class` per time
control, and `by_color` as White vs Black — the splits every insights dashboard
leads with.

```python
totals = wdl(games)
by_class = {c: wdl([g for g in games if g["time_class"] == c])
            for c in ("bullet", "blitz", "rapid", "daily")}
by_color = {c: wdl([g for g in games if g["color"] == c])
            for c in ("white", "black")}
```

## Opening performance

Aggregate W/D/L per ECO opening, sorted by volume — the "score by opening" table
lichess Insights is known for.

```python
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
```

## Accuracy profile

chess.com publishes per-game accuracies for only a small share of games. Where
present: overall mean, mean per outcome, and the count of sloppy games (<70) —
plus the ten worst for inspection.

```python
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
```

## Rating history

Each game's `rating` field is the player's rating _for that time class_ after
the game, so the per-game series is a genuine rating history — the analogue of
the lichess Insights graph. Series are kept per `time_class` and sorted by date.

```python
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
```

## Monthly form and streaks

`form` rolls W/D/L up per calendar month for the form table. `streaks` tracks
the longest unbeaten run, longest win streak and worst losing skid across the
whole chronology.

```python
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
```

## Write the payloads

`insights` assembles the full document (including the raw `games` array) into
`*_insights.json`; `summary` is the slim version — aggregates, the
monthly-thinned rating history and the 50 most recent games — that feeds the
static `/apps/insights/` page.

```python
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
(40974, {'games': 40974, 'wins': 37768, 'draws': 3125, 'losses': 81, 'score': 0.9599})
```

## Strengths, weaknesses and whimsical stats

The article-inspired layer on top of the raw splits. Constants at the top tune
the callouts: `MIN_GROUP_GAMES` is the minimum bucket size before it can be
named a strength/weakness, `OPENING_MIN_GAMES` gates the opening callouts, and
the `COUNTRY_*` knobs bound the extra API calls for opponent-country enrichment.

`best_row`/`worst_row` pick the extreme buckets; `by_time_of_day` and `by_style`
(wild vs solid, split at the median `wildness`) are computed purely from data
already fetched.

```python
# Article-inspired profile: strengths, weaknesses and whimsical stats.
# Everything below is derived from the public game JSON already fetched —
# except opponent country, which needs one profile call per frequent opponent.

DAYPARTS = ("night", "morning", "afternoon", "evening")
CLASS_LABELS = {"bullet": "Bullet", "blitz": "Blitz",
                "rapid": "Rapid", "daily": "Daily"}
CLASS_ORDER = ["bullet", "blitz", "rapid", "daily"]
MIN_GROUP_GAMES = 20          # min games before a bucket can be a callout
OPENING_MIN_GAMES = 20
COUNTRY_TOP_OPPONENTS = 200
COUNTRY_MIN_GAMES = 3
COUNTRY_MIN_SCORE_GAMES = 5
```

### `wdl_named`

Attach a display `name` to a WDL bucket so result tables can label each row
(e.g. `Bullet`, `White`).

```python
def wdl_named(name, s):
    return {"name": name, **s}
```

### `best_row`

Pick the highest-score bucket among rows with at least `min_games` games — the
"strength" callout. Ties break toward the larger sample.

```python
def best_row(rows, min_games=MIN_GROUP_GAMES):
    rows = [r for r in rows if r["games"] >= min_games]
    return max(rows, key=lambda r: (r["score"], r["games"]), default=None)
```

### `worst_row`

Pick the lowest-score bucket among rows with at least `min_games` games — the
"weakness" callout.

```python
def worst_row(rows, min_games=MIN_GROUP_GAMES):
    rows = [r for r in rows if r["games"] >= min_games]
    return min(rows, key=lambda r: (r["score"], -r["games"]), default=None)
```

## Time-of-day and style splits

Using the helpers above: `by_time_of_day` buckets games by UTC daypart, and
`by_style` splits at the median `wildness` into wild vs solid halves.

```python
by_time_of_day = {
    p: wdl([g for g in games if daypart(g["hour_utc"]) == p])
    for p in DAYPARTS
}

wild_scores = sorted(g["wildness"] for g in games)
wild_median = wild_scores[len(wild_scores) // 2] if wild_scores else 0.0
by_style = {
    "wild": wdl([g for g in games if g["wildness"] > wild_median]),
    "solid": wdl([g for g in games if g["wildness"] <= wild_median]),
}
```

## Opponent country enrichment

The one section needing extra API calls: for the `COUNTRY_TOP_OPPONENTS` most
frequent opponents (min `COUNTRY_MIN_GAMES` games each), fetch
`GET /player/{opp}` for the country URL and `GET /country/{code}` for its name,
then aggregate the user's record by opponent country. `country_coverage` records
how many games that represents, since coverage is partial by design.

```python
# Opponent country — only for the most frequent opponents, to keep the
# extra profile calls bounded. Coverage is reported alongside the stats.
opp_counts = {}
for g in games:
    key = g["opponent"].lower()
    opp_counts[key] = opp_counts.get(key, 0) + 1
eligible = [(u, c) for u, c in opp_counts.items() if c >= COUNTRY_MIN_GAMES]
top_opponents = sorted(eligible, key=lambda kv: (-kv[1], kv[0]))[
    :COUNTRY_TOP_OPPONENTS]
```

### `fetch_country_code`

One `GET /player/{opp}` call → the opponent's uppercase country code, or `None`
when the profile has no country set or the call fails.

```python
def fetch_country_code(username):
    try:
        p = get_json(f"{BASE}/player/{username}")
        url = p.get("country") or ""
        code = url.rstrip("/").rsplit("/", 1)[-1].upper()
        return username.lower(), code or None
    except Exception:
        return username.lower(), None
```

## Fetch country codes

For each eligible opponent, `fetch_country_code` makes one profile call; the
results are collected in parallel into `opp_country`.

```python
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    opp_country = dict(ex.map(
        lambda u: fetch_country_code(u), [u for u, _ in top_opponents]))

codes = sorted({c for c in opp_country.values() if c})
```

### `fetch_country_name`

One `GET /country/{code}` call → the country's display name, falling back to the
raw code.

```python
def fetch_country_name(code):
    try:
        return code, get_json(f"{BASE}/country/{code}").get("name") or code
    except Exception:
        return code, code
```

## Aggregate by opponent country

Games are folded into per-country W/D/L buckets (skipping opponents with no
country data), then `country_coverage` records how many games the enrichment
actually represents.

```python
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    country_names = dict(ex.map(fetch_country_name, codes))

by_country_map = {}
for g in games:
    code = opp_country.get(g["opponent"].lower())
    if not code:
        continue
    e = by_country_map.setdefault(code, {
        "country": country_names.get(code, code), "code": code,
        "games": 0, "wins": 0, "draws": 0, "losses": 0,
    })
    e["games"] += 1
    e[{"win": "wins", "draw": "draws", "loss": "losses"}[g["outcome"]]] += 1
by_country = sorted(
    ({"country": e["country"], "code": e["code"], "games": e["games"],
      "wins": e["wins"], "draws": e["draws"], "losses": e["losses"],
      "score": round((e["wins"] + 0.5 * e["draws"]) / e["games"], 4)}
     for e in by_country_map.values()),
    key=lambda x: (-x["games"], x["country"]),
)
country_coverage = {
    "opponents": sum(1 for c in opp_country.values() if c),
    "games": sum(e["games"] for e in by_country),
}
```

## Callouts and profile

Named rows are built for every dimension, then `insights_profile` selects the
single best/worst bucket per dimension for the strengths and weaknesses
callouts, plus the whimsical extras (best/worst/most-active time of day,
wild-vs-solid split, best/worst country, most-played opening, streaks). Both
payloads are updated and rewritten, and the strengths/weaknesses are printed for
a quick look.

```python
class_rows = [wdl_named(CLASS_LABELS.get(c, c), by_class[c])
              for c in CLASS_ORDER if by_class[c]["games"]]
color_rows = [wdl_named(c.capitalize(), by_color[c])
              for c in ("white", "black") if by_color[c]["games"]]
daypart_rows = [wdl_named(p.capitalize(), by_time_of_day[p])
                for p in DAYPARTS if by_time_of_day[p]["games"]]
style_rows = [wdl_named("Wild games" if k == "wild" else "Solid games", v)
              for k, v in by_style.items()]
country_rows = [{"name": e["country"], "code": e["code"],
                 "games": e["games"], "wins": e["wins"],
                 "draws": e["draws"], "losses": e["losses"],
                 "score": e["score"]} for e in by_country]

insights_profile = {
    "strengths": {
        "time_control": best_row(class_rows),
        "colour": best_row(color_rows),
        "opening": best_row(by_opening, OPENING_MIN_GAMES),
        "time_of_day_utc": best_row(daypart_rows),
        "style": best_row(style_rows),
        "country": best_row(country_rows, COUNTRY_MIN_SCORE_GAMES),
    },
    "weaknesses": {
        "time_control": worst_row(class_rows),
        "colour": worst_row(color_rows),
        "opening": worst_row(by_opening, OPENING_MIN_GAMES),
        "time_of_day_utc": worst_row(daypart_rows),
        "style": worst_row(style_rows),
        "country": worst_row(country_rows, COUNTRY_MIN_SCORE_GAMES),
    },
    "whimsical": {
        "best_time_of_day": best_row(daypart_rows),
        "worst_time_of_day": worst_row(daypart_rows),
        "most_active_time_of_day": max(
            daypart_rows, key=lambda r: r["games"], default=None),
        "wild_vs_solid": by_style,
        "wildness_median": wild_median,
        "best_country": best_row(country_rows, COUNTRY_MIN_SCORE_GAMES),
        "worst_country": worst_row(country_rows, COUNTRY_MIN_SCORE_GAMES),
        "most_played_opening": by_opening[0] if by_opening else None,
        "streaks": streaks,
    },
}

insights.update({
    "by_time_of_day": by_time_of_day,
    "by_style": by_style,
    "by_country": by_country,
    "country_coverage": country_coverage,
    "insights_profile": insights_profile,
})
summary.update({
    "by_time_of_day": by_time_of_day,
    "by_style": by_style,
    "by_country": by_country[:20],
    "country_coverage": country_coverage,
    "insights_profile": insights_profile,
})
(DATA_DIR / f"{canonical.lower()}_insights.json").write_text(
    json.dumps(insights, indent=2) + "\n")
(DATA_DIR / f"{slug}_insights_summary.json").write_text(
    json.dumps(summary, indent=2) + "\n")

print("Strengths:", json.dumps(insights_profile["strengths"], indent=2))
print("Weaknesses:", json.dumps(insights_profile["weaknesses"], indent=2))
country_coverage

# --- Markdown recap (rendered as tables in the exported post) ---
import pandas as pd

def _pct(x):
    return f"{x * 100:.1f}%" if x is not None else "-"

print(f"\n### {canonical} — Insights\n")

def _row(label, s):
    if not s or not s.get("games"):
        return None
    return {"Split": label, "Games": s["games"], "W": s["wins"],
            "D": s["draws"], "L": s["losses"], "Score": _pct(s["score"])}

split_rows = [r for r in (
    [_row(CLASS_LABELS.get(c, c), by_class[c]) for c in CLASS_ORDER]
    + [_row(c.capitalize(), by_color[c]) for c in ("white", "black")]
    + [_row(p.capitalize(), by_time_of_day[p]) for p in DAYPARTS]
    + [_row("Wild" if k == "wild" else "Solid", v)
       for k, v in by_style.items()]
) if r]
if split_rows:
    print(pd.DataFrame(split_rows).to_markdown(index=False))

def _fmt(r):
    if not r:
        return "-"
    nm = r.get("name") or r.get("country") or "?"
    bits = [str(nm)]
    if r.get("games"):
        bits.append(f"{r['games']}g")
    if r.get("score") is not None:
        bits.append(_pct(r["score"]))
    return " — ".join(bits)

prof = insights_profile
asp_rows = [{
    "Aspect": a.replace("_", " "),
    "Strength": _fmt(prof["strengths"].get(a)),
    "Weakness": _fmt(prof["weaknesses"].get(a)),
} for a in ["time_control", "colour", "opening",
            "time_of_day_utc", "style", "country"]]
print("\n### Strengths vs weaknesses\n")
print(pd.DataFrame(asp_rows).to_markdown(index=False))

if country_rows:
    cr = pd.DataFrame([
        {"Country": r["name"], "Code": r["code"], "Games": r["games"],
         "W": r["wins"], "D": r["draws"], "L": r["losses"],
         "Score": _pct(r["score"])}
        for r in country_rows[:15]])
    print("\n### Opponent countries\n")
    print(cr.to_markdown(index=False))
```

```text
Strengths: {
  "time_control": {
    "name": "Bullet",
    "games": 33427,
    "wins": 31030,
    "draws": 2362,
    "losses": 35,
    "score": 0.9636
  },
  "colour": {
    "name": "Black",
    "games": 20490,
    "wins": 18981,
    "draws": 1469,
    "losses": 40,
    "score": 0.9622
  },
  "opening": {
    "name": "Philidor Defense 3.bc4",
    "games": 79,
    "wins": 79,
    "draws": 0,
    "losses": 0,
    "score": 1.0
  },
  "time_of_day_utc": {
    "name": "Morning",
    "games": 18327,
    "wins": 16935,
    "draws": 1355,
    "losses": 37,
    "score": 0.961
  },
  "style": {
    "name": "Wild games",
    "games": 20479,
    "wins": 18879,
    "draws": 1584,
    "losses": 16,
    "score": 0.9605
  },
  "country": {
    "name": "South Africa",
    "code": "ZA",
    "games": 39,
    "wins": 39,
    "draws": 0,
    "losses": 0,
    "score": 1.0
  }
}
Weaknesses: {
  "time_control": {
    "name": "Rapid",
    "games": 825,
    "wins": 722,
    "draws": 95,
    "losses": 8,
    "score": 0.9327
  },
  "colour": {
    "name": "White",
    "games": 20484,
    "wins": 18787,
    "draws": 1656,
    "losses": 41,
    "score": 0.9576
  },
  "opening": {
    "name": "Kings Indian Attack Yugoslav Variation...5.b3 E6 6.bb2 Be7 7.d3",
    "games": 20,
    "wins": 13,
    "draws": 7,
    "losses": 0,
    "score": 0.825
  },
  "time_of_day_utc": {
    "name": "Evening",
    "games": 1612,
    "wins": 1448,
    "draws": 164,
    "losses": 0,
    "score": 0.9491
  },
  "style": {
    "name": "Solid games",
    "games": 20495,
    "wins": 18889,
    "draws": 1541,
    "losses": 65,
    "score": 0.9592
  },
  "country": {
    "name": "Nigeria",
    "code": "NG",
    "games": 21,
    "wins": 16,
    "draws": 5,
    "losses": 0,
    "score": 0.881
  }
}

### redeyesdarknessmetaldrago — Insights

| Split     |   Games |     W |    D |   L | Score   |
|:----------|--------:|------:|-----:|----:|:--------|
| Bullet    |   33427 | 31030 | 2362 |  35 | 96.4%   |
| Blitz     |    6652 |  5954 |  660 |  38 | 94.5%   |
| Rapid     |     825 |   722 |   95 |   8 | 93.3%   |
| Daily     |      70 |    62 |    8 |   0 | 94.3%   |
| White     |   20484 | 18787 | 1656 |  41 | 95.8%   |
| Black     |   20490 | 18981 | 1469 |  40 | 96.2%   |
| Night     |   10664 |  9852 |  785 |  27 | 96.1%   |
| Morning   |   18327 | 16935 | 1355 |  37 | 96.1%   |
| Afternoon |   10371 |  9533 |  821 |  17 | 95.9%   |
| Evening   |    1612 |  1448 |  164 |   0 | 94.9%   |
| Wild      |   20479 | 18879 | 1584 |  16 | 96.0%   |
| Solid     |   20495 | 18889 | 1541 |  65 | 95.9%   |

### Strengths vs weaknesses

| Aspect          | Strength                              | Weakness                                                                      |
|:----------------|:--------------------------------------|:------------------------------------------------------------------------------|
| time control    | Bullet — 33427g — 96.4%               | Rapid — 825g — 93.3%                                                          |
| colour          | Black — 20490g — 96.2%                | White — 20484g — 95.8%                                                        |
| opening         | Philidor Defense 3.bc4 — 79g — 100.0% | Kings Indian Attack Yugoslav Variation...5.b3 E6 6.bb2 Be7 7.d3 — 20g — 82.5% |
| time of day utc | Morning — 18327g — 96.1%              | Evening — 1612g — 94.9%                                                       |
| style           | Wild games — 20479g — 96.0%           | Solid games — 20495g — 95.9%                                                  |
| country         | South Africa — 39g — 100.0%           | Nigeria — 21g — 88.1%                                                         |

### Opponent countries

| Country       | Code   |   Games |   W |   D |   L | Score   |
|:--------------|:-------|--------:|----:|----:|----:|:--------|
| United States | US     |     413 | 391 |  22 |   0 | 97.3%   |
| India         | IN     |     201 | 185 |  16 |   0 | 96.0%   |
| Vietnam       | VN     |     176 | 167 |   9 |   0 | 97.4%   |
| Australia     | AU     |     171 | 156 |  14 |   1 | 95.3%   |
| Brazil        | BR     |     126 | 110 |  16 |   0 | 93.7%   |
| Greece        | GR     |     119 | 109 |  10 |   0 | 95.8%   |
| Italy         | IT     |     119 | 117 |   2 |   0 | 99.2%   |
| Philippines   | PH     |     118 | 110 |   8 |   0 | 96.6%   |
| Finland       | FI     |      82 |  67 |  15 |   0 | 90.8%   |
| Indonesia     | ID     |      77 |  74 |   3 |   0 | 98.0%   |
| Ukraine       | UA     |      77 |  75 |   2 |   0 | 98.7%   |
| Romania       | RO     |      74 |  68 |   6 |   0 | 96.0%   |
| France        | FR     |      71 |  66 |   5 |   0 | 96.5%   |
| Germany       | DE     |      70 |  67 |   3 |   0 | 97.9%   |
| Russia        | RU     |      62 |  59 |   3 |   0 | 97.6%   |
```

## How it works

- `GET /player/{user}` supplies the profile; `GET /player/{user}/stats` supplies
  the current rating per time control.
- `GET /player/{user}/games/archives` lists monthly archives; fetching an
  archive URL directly returns every game as JSON with per-side `result`,
  `rating` snapshots, `time_class`, `time_control`, an `eco` openings URL, an
  `end_time` epoch, a `pgn` movetext, and — for a minority of games — an
  `accuracies` object.
- W/D/L comes from the player's `result` field on their side of the game;
  opening names are recovered from the ECO URL slug.
- Time-of-day buckets use the game's UTC `end_time`. `wildness` is a
  capture/check density proxy parsed from the PGN movetext — not Chess.com's
  official sharp-vs-solid classification.
- Opponent country is enriched only for the `COUNTRY_TOP_OPPONENTS` most
  frequent opponents via `GET /player/{opponent}` + `GET /country/{code}`;
  `country_coverage` records how many games that represents.
- Two payloads are written: the full `*_insights.json` and a slim
  `*_insights_summary.json` (aggregates + monthly rating history + the insights
  profile) that feeds the interactive `/apps/insights/` page.

The same insights power the static pages on this site where they overlap — see
[/versus-masters/](/apps/versus-masters/) for the titled-opponent breakdown and
[/rivalries/](/apps/rivalries/) for the opponent-frequency view.
