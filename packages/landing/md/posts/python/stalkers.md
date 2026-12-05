---
title: 'chess.com Stalkers (Python Version)'
description:
  'An opponent scouting report for a Chess.com player — opening repertoire,
  nemesis detection, time trouble, psychological profile and a predictability
  score, computed from the public API.'
author: 'hieudoan'
date: '2026-11-30'
order: 4
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'chessstalker']
---

# chess.com Stalkers

What would an opponent's scouting report on a Chess.com player look like?
Inspired by [chessstalker.com](https://chessstalker.com/) — which analyses
openings, weaknesses, blunder patterns, psychological profile, nemeses and
predictability for any Lichess/Chess.com/FIDE player — this notebook rebuilds
the scoutable parts of that report from the public chess.com API alone:

- **Opening repertoire** — every ECO opening faced, with W/D/L and share.
- **Nemesis detection** — the opponents you lose to most often.
- **Time trouble** — results by time control and how your losses happen (flag,
  resignation, mate, abandonment).
- **Psychological profile** — performance after losses, win/loss streaks, rating
  collapses and record against higher-rated opponents.
- **Predictability score** — how concentrated the opening repertoire is.
- **Head-to-head context** — record by opponent rating band.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps vs chessstalker.com: the public API exposes no engine evaluations,
so true blunder/mistake counts and engine-backed "common blunders" are
impossible — per-game accuracies exist for only a minority of games and are used
where present. There is also no move list in the archive JSON beyond the PGN, so
no twin bot and no deep psychological modelling — the psychology section is
built from results, ratings and streaks only.

## Setup

Imports and shared configuration. `USER` is the Chess.com username to analyse;
`BASE` is the public API root. The constants tune the analysis: `MIN_OPP_GAMES`
is the minimum head-to-head length before an opponent can appear in the nemesis
ranking, `OPENING_MIN_GAMES` gates the best/worst opening tables, and `DATA_DIR`
is where payloads are written (relative to the notebook's working directory).

The helper functions wrap the repetitive parts: `get_json` does an
authenticated-style GET with a User-Agent (the API requires one), `fmt_date`
converts epoch seconds to `YYYY-MM-DD`, `speed_of` buckets a `base+increment`
time control into bullet/blitz/rapid/daily, and `opening_name` turns an ECO URL
slug into a readable opening title.

`outcome_for` classifies a game from the user's side using **both** players'
`result` fields — this matters because chess.com reports the _method_ on the
losing side (`timeout`, `resigned`, `checkmated`, `abandoned`) while the
winner's result is simply `"win"`. `wdl` is the standard
games/wins/draws/losses/score rollup used everywhere below. The
`WIN_RESULTS`/`DRAW_RESULTS`/`LOSS_METHODS` sets encode those semantics once.

```python
import csv
import json
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

USER = "RedEyesDarknessMetalDrago"
BASE = "https://api.chess.com/pub"
MAX_WORKERS = 8
MIN_OPP_GAMES = 5      # minimum games for nemesis / score rankings
OPENING_MIN_GAMES = 10 # minimum games for best/worst opening tables
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)

# chess.com per-side result semantics (verified against the archive JSON):
# the winner's result is "win"; the loser's result names the method
# ("timeout", "resigned", "checkmated", "abandoned"); both sides share the
# draw method on draws ("repetition", "agreed", "insufficient", ...).
WIN_RESULTS = {"win", "won", "variantwin"}
DRAW_RESULTS = {"agreed", "repetition", "insufficient", "startingposition",
                "stalemate", "timevsinsufficient"}
LOSS_METHODS = {"timeout", "resigned", "checkmated", "abandoned"}
SPEEDS = ["bullet", "blitz", "rapid", "daily", "-"]
```

### `get_json`

Thin GET wrapper — centralises the User-Agent header chess.com requires and the
JSON decoding.

```python
def get_json(url):
    req = Request(url, headers={"User-Agent": "chess-stalkers-notebook/0.1"})
    with urlopen(req, timeout=60) as r:
        return json.loads(r.read())
```

### `fmt_date`

Convert epoch seconds to `YYYY-MM-DD` — the date format used across every
record.

```python
def fmt_date(seconds):
    return datetime.fromtimestamp(
        int(seconds or 0), tz=timezone.utc).strftime("%Y-%m-%d")
```

### `speed_of`

Classify a `base+increment` time control as bullet/blitz/rapid/daily — the speed
buckets used for the time-trouble analysis.

```python
def speed_of(time_control):
    base = (time_control or "").split("+")[0].strip()
    if not base.isdigit():
        return "-"
    secs = int(base)
    if secs < 180:
        return "bullet"
    if secs < 600:
        return "blitz"
    if secs < 900:
        return "rapid"
    return "daily"
```

### `opening_name`

Decode an ECO URL slug into a readable opening title by splitting on dashes and
capitalising.

```python
def opening_name(eco_url):
    slug = (eco_url or "").rstrip("/").rsplit("/", 1)[-1]
    return " ".join(w.capitalize() for w in slug.split("-") if w) or "?"
```

### `outcome_for`

Classify a game from the user's perspective using **both** players' `result`
fields: the winner's result is `"win"`, the loser's names the method (`timeout`,
`resigned`, `checkmated`, `abandoned`), and draws share a draw-method string.
Verified against live archive data — this is what makes the loss-method
breakdown possible.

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

## Fetch the player profile and archive list

Two cheap calls establish the analysis target: `GET /player/{user}` gives the
canonical username and profile card, and `GET /player/{user}/stats` yields the
current rating per time control (bullet/blitz/rapid/daily are separate rating
pools on chess.com). The archives endpoint then lists every monthly game archive
the player has — for an active account this is 50+ archives covering tens of
thousands of games.

```python
profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username", USER)
player_info = {
    "name": profile.get("name", ""),
    "username": canonical,
    "country": profile.get("country", ""),
    "joined": profile.get("joined", 0),
    "last_online": profile.get("last_online", 0),
    "status": profile.get("status", ""),
    "url": profile.get("url", ""),
    "avatar": profile.get("avatar", ""),
}
stats = get_json(f"{BASE}/player/{canonical}/stats")
ratings = {}
for key, section in stats.items():
    last = (section or {}).get("last") or {}
    if key.startswith("chess_") and last.get("rating"):
        ratings[key.removeprefix("chess_")] = last["rating"]
print(f"Player: {canonical} ({player_info['name']})  ratings={ratings}")

archives = sorted(
    get_json(f"{BASE}/player/{canonical}/games/archives").get("archives", [])
)
print(f"Archives to scan: {len(archives)}")
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

## Scan archives into per-game records

Each archive URL returns a JSON blob of games. `scan_archive` keeps only games
involving `USER` and flattens each into a record: opponent, colour, outcome, the
game-ending method, opening name (from the `eco` URL), time control, rating
snapshots for both sides, and accuracy where chess.com publishes it.

All archives are fetched in parallel (`MAX_WORKERS = 8`) because the payloads
are large and independent. The records are then sorted by end time — the
ordering matters for the streak and rating-delta analysis that follows.

```python
user_lower = canonical.lower()
```

### `scan_archive`

Flatten one archive's games into scouting records: opponent, colour, outcome,
the game-ending method, opening name, time control, rating snapshots for both
sides, and accuracy where published. Only games involving `USER` are kept.

```python
def scan_archive(url):
    try:
        data = get_json(url)
    except Exception as e:
        print(f"  archive failed {url}: {e}")
        return []
    found = []
    for g in data.get("games", []):
        white, black = g.get("white", {}), g.get("black", {})
        wuser = white.get("username", "").lower() == user_lower
        buser = black.get("username", "").lower() == user_lower
        if not (wuser or buser):
            continue
        me, opp = (white, black) if wuser else (black, white)
        color = "white" if wuser else "black"
        ures, ores = me.get("result", ""), opp.get("result", "")
        outcome = outcome_for(ures, ores)
        # how the game ended, from the loser's perspective:
        # user loss -> user's own result names the method;
        # user win  -> opponent's result names the method.
        end_method = ures if outcome == "loss" else (
            ores if outcome == "win" else "draw")
        acc = g.get("accuracies") or {}
        found.append({
            "date": fmt_date(g.get("end_time", 0)),
            "ts": int(g.get("end_time") or 0),
            "opponent": opp.get("username", ""),
            "opp_result": ores,
            "color": color,
            "outcome": outcome,
            "result": ures,
            "end_method": end_method,
            "opening": opening_name(g.get("eco", "")),
            "time_class": g.get("time_class", "-"),
            "time_control": g.get("time_control", "-"),
            "speed": speed_of(g.get("time_control", "")),
            "rated": bool(g.get("rated", True)),
            "rating": me.get("rating"),
            "opp_rating": opp.get("rating"),
            "accuracy": acc.get(color),
            "url": g.get("url", ""),
        })
    return found
```

## Scan all archives

Run `scan_archive` over every monthly archive in parallel, sort the records by
end time, and report the total — the ordering matters for the streak and
rating-delta analyses that follow.

```python
games = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(scan_archive, archives):
        games.extend(chunk)
games.sort(key=lambda g: (g["ts"], g["url"]))
for g in games:
    g.pop("ts", None)
print(f"Games analysed: {len(games)}")
```

```text
Games analysed: 40974
```

## Rating deltas per time control

Each game's `rating` field is the player's rating _for that time class_ after
the game. Because chess.com keeps separate pools per time control, a delta is
only meaningful between consecutive games of the same class — so `last_rating`
is tracked per `time_class`. The resulting `rating_delta` feeds the "biggest
rating collapses" section of the psychology profile.

```python
# Rating deltas per time class — chess.com ratings are per-time-control
# pools, so only consecutive games of the same class are comparable.
last_rating = {}
for g in games:
    cls = g["time_class"] or "-"
    if g["rating"] is not None:
        prev = last_rating.get(cls)
        g["rating_delta"] = (g["rating"] - prev) if prev is not None else None
        last_rating[cls] = g["rating"]
    else:
        g["rating_delta"] = None
```

## Opening repertoire

Group every game by its ECO opening and compute W/D/L plus the share of all
games each opening represents. `repertoire` is the top 15 by volume — the
openings an opponent would actually need to prepare for — while
`best_openings`/`worst_openings` rank by score subject to `OPENING_MIN_GAMES` so
one-off flukes don't dominate.

```python
# ---------- openings: repertoire, best and worst ----------
opening_agg = {}
for g in games:
    e = opening_agg.setdefault(g["opening"], {
        "name": g["opening"], "games": 0, "wins": 0, "draws": 0,
        "losses": 0,
    })
    e["games"] += 1
    e[{"win": "wins", "draw": "draws", "loss": "losses"}[g["outcome"]]] += 1

total = len(games)
openings = []
for e in opening_agg.values():
    openings.append({
        "name": e["name"], "games": e["games"],
        "wins": e["wins"], "draws": e["draws"], "losses": e["losses"],
        "score": round((e["wins"] + 0.5 * e["draws"]) / e["games"], 4),
        "share": round(e["games"] / total, 4) if total else 0.0,
    })
openings.sort(key=lambda o: (-o["games"], o["name"]))
repertoire = openings[:15]
best_openings = sorted(
    (o for o in openings if o["games"] >= OPENING_MIN_GAMES),
    key=lambda o: (-o["score"], -o["games"]))[:10]
worst_openings = sorted(
    (o for o in openings if o["games"] >= OPENING_MIN_GAMES),
    key=lambda o: (o["score"], -o["games"]))[:10]
```

## Predictability score

How scoutable is the player's opening selection? The score is a weighted blend
of the top-1, top-3 and top-5 opening shares (`0.4·s1 + 0.3·s3 + 0.3·s5`, scaled
to 100): a player who nearly always plays the same two openings scores high,
while a wide repertoire scores low. `distinct_openings` and `most_played_share`
are reported alongside so the number is interpretable rather than magic.

```python
# ---------- predictability: how concentrated is the repertoire? ----------
s1 = sum(o["games"] for o in openings[:1]) / total if total else 0
s3 = sum(o["games"] for o in openings[:3]) / total if total else 0
s5 = sum(o["games"] for o in openings[:5]) / total if total else 0
predictability = round(100 * (0.4 * s1 + 0.3 * s3 + 0.3 * s5), 1)
predictability_info = {
    "score": predictability,
    "top1_share": round(s1, 4),
    "top3_share": round(s3, 4),
    "top5_share": round(s5, 4),
    "distinct_openings": len(openings),
    "most_played": openings[0]["name"] if openings else "",
    "most_played_share": round(s1, 4),
}
```

## Time trouble

Two cuts of the same data. `by_class` gives the W/D/L record per speed bucket —
bullet players live or die by time management, so score by speed is the first
place a scout looks. `loss_methods` counts _how_ losses end: chess.com stamps
the method on the losing side, so a high `timeout` count is a flagging problem,
`resigned` suggests positional collapse, and `checkmated` means getting mated.
`win_methods` is the mirror image — how often the player converts.

```python
# ---------- time trouble ----------
by_class = {c: wdl([g for g in games if g["speed"] == c])
            for c in SPEEDS if any(g["speed"] == c for g in games)}
loss_methods = defaultdict(int)
win_methods = defaultdict(int)
for g in games:
    if g["outcome"] == "loss":
        loss_methods[g["result"] if g["result"] in LOSS_METHODS else "other"] += 1
    elif g["outcome"] == "win":
        win_methods[g["end_method"] if g["end_method"] in LOSS_METHODS else "other"] += 1
time_trouble = {
    "by_class": by_class,
    "loss_methods": dict(sorted(loss_methods.items(),
                                key=lambda kv: -kv[1])),
    "win_methods": dict(sorted(win_methods.items(),
                               key=lambda kv: -kv[1])),
    "timeout_losses": loss_methods.get("timeout", 0),
    "total_losses": sum(1 for g in games if g["outcome"] == "loss"),
}
```

## Psychological profile

Proxies for tilt and resilience, all computable from results alone:

- `after_loss` / `after_2plus_losses` — score in the game immediately following
  a loss (or a loss streak). A big drop vs the overall score is a tilt signal.
- `best_win_streak` / `worst_loss_streak` — longest runs in either direction.
- `mean_rating_delta` — average rating change after a win/draw/loss, showing
  whether wins are dominant or grinders.
- `biggest_drops` — the five largest single-game rating falls with opponent and
  speed context.

```python
# ---------- psychology ----------
# performance in the game immediately after a loss / after 2+ losses
streak_cur = []
for i, g in enumerate(games):
    streak_cur.append(g["outcome"])
after_loss = [g["outcome"] for i, g in enumerate(games)
              if i > 0 and games[i - 1]["outcome"] == "loss"]
after_2loss = []
run = 0
for i, g in enumerate(games):
    run = run + 1 if g["outcome"] == "loss" else 0
    if i > 0 and run >= 2:
        after_2loss.append(g["outcome"])

# longest streaks
best_w = best_l = cur_w = cur_l = 0
for g in games:
    if g["outcome"] == "win":
        cur_w += 1; cur_l = 0; best_w = max(best_w, cur_w)
    elif g["outcome"] == "loss":
        cur_l += 1; cur_w = 0; best_l = max(best_l, cur_l)
    else:
        cur_w = cur_l = 0

# rating collapses (per time class)
drops = sorted(
    (g for g in games if g.get("rating_delta") is not None
     and g["rating_delta"] < 0),
    key=lambda g: g["rating_delta"])[:5]
mean_delta = {
    o: round(sum(g["rating_delta"] for g in games
                 if g["outcome"] == o and g.get("rating_delta") is not None)
             / max(1, sum(1 for g in games
                          if g["outcome"] == o
                          and g.get("rating_delta") is not None)), 1)
    for o in ("win", "draw", "loss")
}

psychology = {
    "after_loss": {
        "games": len(after_loss),
        "score": round(sum(o == "win" for o in after_loss)
                       / len(after_loss), 4) if after_loss else None,
        "wins": sum(o == "win" for o in after_loss),
        "draws": sum(o == "draw" for o in after_loss),
        "losses": sum(o == "loss" for o in after_loss),
    },
    "after_2plus_losses": {
        "games": len(after_2loss),
        "score": round(sum(o == "win" for o in after_2loss)
                       / len(after_2loss), 4) if after_2loss else None,
    },
    "best_win_streak": best_w,
    "worst_loss_streak": best_l,
    "mean_rating_delta": mean_delta,
    "biggest_drops": [
        {"date": g["date"], "opponent": g["opponent"],
         "speed": g["speed"], "delta": g["rating_delta"],
         "rating": g["rating"]}
        for g in drops
    ],
}
```

## Nemesis detection

Aggregate games per opponent and rank by score — the chessstalker.com "nemesis"
concept. `MIN_OPP_GAMES` filters out one-game flukes; the result is the ten
opponents the player scores worst against, with game counts, date span and the
opponent's average rating so a 0% score against a 2400 is read differently from
one against a 1200. `most_played` is kept separately: frequency and difficulty
are different axes.

```python
# ---------- nemesis: who beats you most ----------
opp_agg = {}
for g in games:
    key = g["opponent"].lower()
    o = opp_agg.setdefault(key, {
        "opponent": g["opponent"], "games": 0, "wins": 0, "draws": 0,
        "losses": 0, "first_date": "", "last_date": "",
        "opp_ratings": [],
    })
    o["games"] += 1
    o[{"win": "wins", "draw": "draws", "loss": "losses"}[g["outcome"]]] += 1
    if g["opp_rating"]:
        o["opp_ratings"].append(g["opp_rating"])
    if not o["first_date"] or g["date"] < o["first_date"]:
        o["first_date"] = g["date"]
    if g["date"] > o["last_date"]:
        o["last_date"] = g["date"]

nemesis_candidates = []
for o in opp_agg.values():
    if o["games"] < MIN_OPP_GAMES:
        continue
    nemesis_candidates.append({
        "opponent": o["opponent"], "games": o["games"],
        "wins": o["wins"], "draws": o["draws"], "losses": o["losses"],
        "score": round((o["wins"] + 0.5 * o["draws"]) / o["games"], 4),
        "first_date": o["first_date"], "last_date": o["last_date"],
        "avg_opp_rating": round(sum(o["opp_ratings"]) / len(o["opp_ratings"]))
        if o["opp_ratings"] else None,
    })
nemesis = sorted(nemesis_candidates,
                 key=lambda o: (o["score"], -o["games"]))[:10]
most_played = sorted(opp_agg.values(),
                     key=lambda o: (-o["games"], o["opponent"].lower()))[0] \
    if opp_agg else None
if most_played:
    most_played = dict(most_played)
    most_played["score"] = round(
        (most_played["wins"] + 0.5 * most_played["draws"])
        / most_played["games"], 4)
    most_played.pop("opp_ratings", None)
```

## Head-to-head context

`by_rating_band` buckets opponents by their rating at game time, showing whether
the player dominates lower-rated fields and where the score drops off.
`upset_record` isolates games where the opponent was rated _above_ the player —
the true measure of performance against stronger opposition, including the
average rating gap.

```python
# ---------- head-to-head context: record by opponent rating ----------
```

### `band`

Bucket an opponent's rating into `<1500` … `2200+` bands — the grouping used for
the head-to-head context table.

```python
def band(r):
    if r is None:
        return "unknown"
    if r < 1500: return "<1500"
    if r < 1700: return "1500-1700"
    if r < 1800: return "1700-1800"
    if r < 1900: return "1800-1900"
    if r < 2000: return "1900-2000"
    if r < 2100: return "2000-2100"
    if r < 2200: return "2100-2200"
    return "2200+"
```

## Rating bands and upsets

Apply `band` to every game's opponent rating, roll up W/D/L per band, then
isolate games where the opponent was rated _above_ the player — the
`upset_record` that measures performance against stronger opposition.

```python
band_order = ["<1500", "1500-1700", "1700-1800", "1800-1900",
              "1900-2000", "2000-2100", "2100-2200", "2200+", "unknown"]
band_agg = defaultdict(list)
for g in games:
    band_agg[band(g["opp_rating"])].append(g)
by_rating_band = [dict({"band": b}, **wdl(band_agg[b]))
                  for b in band_order if band_agg.get(b)]

# record against higher-rated opponents (using the user's rating at game time)
upsets = [g for g in games
          if g["opp_rating"] and g["rating"]
          and g["opp_rating"] > g["rating"]]
upset_record = wdl(upsets)
upset_record["avg_rating_gap"] = round(
    sum(g["opp_rating"] - g["rating"] for g in upsets) / len(upsets)) \
    if upsets else None
```

## Accuracy (sparse)

chess.com publishes per-game accuracies for only a minority of games — here
roughly 2%. Where present, `accuracy` summarises the mean, the mean per outcome,
and the count of "sloppy" games below 70. This is the closest the public API
gets to chessstalker.com's blunder analysis; true engine evaluations are not
exposed.

```python
# ---------- accuracy (sparse in the public API) ----------
acc_games = [g for g in games if g["accuracy"] is not None]
accuracy = {
    "games": len(acc_games),
    "mean": round(sum(g["accuracy"] for g in acc_games) / len(acc_games), 1)
    if acc_games else None,
    "by_outcome": {
        o: round(sum(g["accuracy"] for g in acc_games if g["outcome"] == o)
                 / max(1, sum(1 for g in acc_games if g["outcome"] == o)), 1)
        for o in ("win", "draw", "loss")
    },
    "sloppy": sum(1 for g in acc_games if g["accuracy"] < 70),
}

totals = wdl(games)
```

## Export payloads

Two artefacts per run. `*_games.csv`/`*.json` are the full per-game record set
for ad-hoc analysis; `*_stalkers.json` is the complete report and
`*_stalkers_summary.json` is the slim aggregate that feeds the static
`/apps/stalkers/` mini-app — the summary drops the per-game array but keeps
every table the dashboard renders.

```python
# ---------- exports ----------
slug = canonical.lower()
(DATA_DIR / f"{slug}_games.csv").write_text(
    "date,opponent,color,outcome,result,end_method,opening,"
    "time_class,time_control,rating,opp_rating,rating_delta,accuracy,rated,url\n"
    + "\n".join(
        ",".join(str(x).replace(",", ";") for x in (
            g["date"], g["opponent"], g["color"], g["outcome"], g["result"],
            g["end_method"], g["opening"], g["time_class"], g["time_control"],
            g["rating"], g["opp_rating"], g["rating_delta"],
            g["accuracy"], g["rated"], g["url"]))
        for g in games) + "\n")
(DATA_DIR / f"{slug}_games.json").write_text(json.dumps(games, indent=2) + "\n")

payload = {
    "username": canonical,
    "player": player_info,
    "ratings": ratings,
    "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    "totals": totals,
    "openings": {
        "count": len(openings),
        "repertoire": repertoire,
        "best": best_openings,
        "worst": worst_openings,
    },
    "predictability": predictability_info,
    "time_trouble": time_trouble,
    "psychology": psychology,
    "nemesis": nemesis,
    "most_played": most_played,
    "by_rating_band": by_rating_band,
    "upset_record": upset_record,
    "accuracy": accuracy,
    "games_count": len(games),
}
out = DATA_DIR / f"{slug}_stalkers.json"
out.write_text(json.dumps(payload, indent=2) + "\n")

summary = {
    "username": canonical,
    "player": player_info,
    "ratings": ratings,
    "generated_at": payload["generated_at"],
    "totals": totals,
    "predictability": predictability_info,
    "repertoire": repertoire,
    "best_openings": best_openings,
    "worst_openings": worst_openings,
    "nemesis": nemesis,
    "most_played": most_played,
    "by_class": by_class,
    "loss_methods": time_trouble["loss_methods"],
    "psychology": {
        "after_loss": psychology["after_loss"],
        "after_2plus_losses": psychology["after_2plus_losses"],
        "best_win_streak": psychology["best_win_streak"],
        "worst_loss_streak": psychology["worst_loss_streak"],
        "mean_rating_delta": psychology["mean_rating_delta"],
        "biggest_drops": psychology["biggest_drops"],
    },
    "by_rating_band": by_rating_band,
    "upset_record": upset_record,
    "accuracy": accuracy,
    "games_count": len(games),
}
out2 = DATA_DIR / f"{slug}_stalkers_summary.json"
out2.write_text(json.dumps(summary, indent=2) + "\n")
out
```

```text
PosixPath('/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_stalkers.json')
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown tables (via `pandas` `to_markdown`, which
needs `tabulate`), so the exported post shows the numbers as real tables.

```python
print(f"{canonical}: {totals['games']:,} games, "
      f"score {totals['score']:.1%} "
      f"({totals['wins']}W {totals['draws']}D {totals['losses']}L)")
print(f"Ratings: {ratings}")
print(f"\nPredictability: {predictability_info['score']}/100 — "
      f"top-1/3/5 opening share "
      f"{predictability_info['top1_share']:.1%}/"
      f"{predictability_info['top3_share']:.1%}/"
      f"{predictability_info['top5_share']:.1%} "
      f"({predictability_info['distinct_openings']} distinct openings)")
print("\nTop openings by volume:")
for o in repertoire[:5]:
    print(f"  {o['share'] * 100:5.1f}%  score {o['score'] * 100:5.1f}%  "
          f"{o['name']}")
print("\nWorst openings (min 10 games):")
for o in worst_openings[:5]:
    print(f"  {o['score'] * 100:5.1f}%  ({o['games']}g)  {o['name']}")
print("\nNemesis (worst score, min 5 games):")
for n in nemesis[:5]:
    print(f"  {n['score'] * 100:5.1f}%  ({n['games']}g)  {n['opponent']}")
print(f"\nAfter a loss: score "
      f"{psychology['after_loss']['score']:.1%} over "
      f"{psychology['after_loss']['games']:,} games")
print(f"Time trouble: {time_trouble['timeout_losses']:,} timeout losses "
      f"of {time_trouble['total_losses']:,} total")

# --- Markdown recap (rendered as tables in the exported post) ---
import pandas as pd

def _pct(x):
    return f"{x * 100:.1f}%" if x is not None else "-"

print(f"\n### {canonical} — Stalkers\n")
tot = totals
print(pd.DataFrame({
    "Metric": ["Games", "W / D / L", "Score", "Predictability",
               "Timeout losses"],
    "Value": [
        f"{tot['games']:,}",
        f"{tot['wins']:,} / {tot['draws']:,} / {tot['losses']:,}",
        _pct(tot["score"]),
        f"{predictability_info['score']}/100",
        f"{time_trouble['timeout_losses']:,} of {time_trouble['total_losses']:,}",
    ],
}).to_markdown(index=False))

if repertoire:
    rep = pd.DataFrame([
        {"Opening": o["name"], "Share": _pct(o["share"]), "Games": o["games"],
         "Score": _pct(o["score"])}
        for o in repertoire[:10]])
    print("\n### Repertoire (top 10)\n")
    print(rep.to_markdown(index=False))

if worst_openings:
    wo = pd.DataFrame([
        {"Opening": o["name"], "Games": o["games"], "Score": _pct(o["score"])}
        for o in worst_openings[:10]])
    print("\n### Worst openings (min 10 games)\n")
    print(wo.to_markdown(index=False))

if nemesis:
    ne = pd.DataFrame([
        {"Nemesis": n["opponent"], "Games": n["games"], "W": n["wins"],
         "D": n["draws"], "L": n["losses"], "Score": _pct(n["score"]),
         "Avg opp rating": n.get("avg_opp_rating") or "-"}
        for n in nemesis[:10]])
    print("\n### Nemeses (worst score, min 5 games)\n")
    print(ne.to_markdown(index=False))
```

```text
redeyesdarknessmetaldrago: 40,974 games, score 52.5% (19952W 3125D 17897L)
Ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}

Predictability: 12.8/100 — top-1/3/5 opening share 5.8%/14.2%/20.7% (1836 distinct openings)

Top openings by volume:
    5.8%  score  50.1%  Modern Defense With 1 E4 2.d4 Bg7 3.nf3
    5.0%  score  52.7%  Nimzowitsch Larsen Attack Modern Variation 2.bb2 Nc6
    3.4%  score  47.0%  Modern Defense Standard Line
    3.4%  score  57.2%  Nimzowitsch Larsen Attack Classical Variation 2.bb2 C5
    3.1%  score  50.1%  Modern Defense With 1 D4 2.c4 Bg7 3.nc3

Worst openings (min 10 games):
   21.4%  (14g)  Ruy Lopez Opening Morphy Defense Exchange Lutikov Variation
   23.1%  (13g)  Modern Defense With 1 E4 2.bc4 Bg7 3.qf3
   27.3%  (11g)  Reti Opening Nimzo Larsen Variation 2...b6 3.bb2 Bb7 4.e3
   28.9%  (19g)  Modern Defense With 1 D4...3.bf4 D6 4.e3 Nf6
   29.2%  (12g)  Indian Game Knights Variation...4.bg2 G6 5.o O Bg7

Nemesis (worst score, min 5 games):
    0.0%  (8g)  ashwinikumar1081
    0.0%  (7g)  davidammi
    0.0%  (7g)  bekim009
    0.0%  (6g)  studenteyasmin
    0.0%  (6g)  Alex_kot

After a loss: score 48.5% over 17,896 games
Time trouble: 4,710 timeout losses of 17,897 total

### redeyesdarknessmetaldrago — Stalkers

| Metric         | Value                   |
|:---------------|:------------------------|
| Games          | 40,974                  |
| W / D / L      | 19,952 / 3,125 / 17,897 |
| Score          | 52.5%                   |
| Predictability | 12.8/100                |
| Timeout losses | 4,710 of 17,897         |

### Repertoire (top 10)

| Opening                                                 | Share   |   Games | Score   |
|:--------------------------------------------------------|:--------|--------:|:--------|
| Modern Defense With 1 E4 2.d4 Bg7 3.nf3                 | 5.8%    |    2373 | 50.1%   |
| Nimzowitsch Larsen Attack Modern Variation 2.bb2 Nc6    | 5.0%    |    2042 | 52.7%   |
| Modern Defense Standard Line                            | 3.4%    |    1404 | 47.0%   |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2 C5  | 3.4%    |    1377 | 57.2%   |
| Modern Defense With 1 D4 2.c4 Bg7 3.nc3                 | 3.1%    |    1272 | 50.1%   |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2 E6  | 2.8%    |    1154 | 55.6%   |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2 Nf6 | 2.8%    |    1147 | 54.6%   |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2     | 2.7%    |    1091 | 53.3%   |
| Nimzowitsch Larsen Attack Classical Variation 2.bb2 C6  | 2.6%    |    1048 | 55.0%   |
| Reti Opening Kingside Fianchetto Variation 2.e4 Bg7     | 2.4%    |     993 | 50.0%   |

### Worst openings (min 10 games)

| Opening                                                          |   Games | Score   |
|:-----------------------------------------------------------------|--------:|:--------|
| Ruy Lopez Opening Morphy Defense Exchange Lutikov Variation      |      14 | 21.4%   |
| Modern Defense With 1 E4 2.bc4 Bg7 3.qf3                         |      13 | 23.1%   |
| Reti Opening Nimzo Larsen Variation 2...b6 3.bb2 Bb7 4.e3        |      11 | 27.3%   |
| Modern Defense With 1 D4...3.bf4 D6 4.e3 Nf6                     |      19 | 28.9%   |
| Indian Game Knights Variation...4.bg2 G6 5.o O Bg7               |      12 | 29.2%   |
| Caro Kann Defense Exchange Variation 3...cxd5 4.nf3 Nc6          |      10 | 30.0%   |
| Scotch Game Scotch Gambit London Defense 5.c3 Dxc3 6.bxc3        |      10 | 30.0%   |
| Kings Indian Attack Yugoslav Variation...6.d3 H6 7.nbd2 E6 8.o O |      13 | 30.8%   |
| Birds Opening 1...g6 2.nf3 Bg7 3.g3                              |      16 | 31.2%   |
| Ponziani Opening                                                 |      14 | 32.1%   |

### Nemeses (worst score, min 5 games)

| Nemesis          |   Games |   W |   D |   L | Score   |   Avg opp rating |
|:-----------------|--------:|----:|----:|----:|:--------|-----------------:|
| ashwinikumar1081 |       8 |   0 |   0 |   8 | 0.0%    |             1699 |
| davidammi        |       7 |   0 |   0 |   7 | 0.0%    |             2098 |
| bekim009         |       7 |   0 |   0 |   7 | 0.0%    |             2108 |
| studenteyasmin   |       6 |   0 |   0 |   6 | 0.0%    |             1696 |
| Alex_kot         |       6 |   0 |   0 |   6 | 0.0%    |             2138 |
| dritjonhoxha     |       5 |   0 |   0 |   5 | 0.0%    |             1993 |
| woodstret2       |       5 |   0 |   0 |   5 | 0.0%    |             1727 |
| anandpaxon       |       5 |   0 |   0 |   5 | 0.0%    |             2044 |
| Dexo_Chess       |       5 |   0 |   0 |   5 | 0.0%    |             2098 |
| Amnay86          |       5 |   0 |   0 |   5 | 0.0%    |             2038 |
```

## How it works

- `GET /player/{user}` and `/player/{user}/stats` supply the profile and current
  rating per time control.
- `GET /player/{user}/games/archives` lists monthly archives; each archive's
  JSON games are scanned in parallel and normalised into per-game records:
  opponent, colour, outcome (from both players' `result` fields — the winner is
  `"win"`, the loser names the method), opening (from the `eco` URL slug), time
  control, rating snapshots and accuracy where published.
- **Openings** group games by ECO slug; **nemesis** ranks opponents by score
  over a minimum game count; **predictability** is a weighted share of the
  top-1/3/5 openings; **psychology** uses post-loss performance, streaks,
  per-time-control rating deltas and the record against higher-rated opponents;
  **time trouble** splits results by speed and counts how losses end (timeout /
  resignation / mate / abandonment).
- Payloads: `data/<user>_games.{csv,json}`, `data/<user>_stalkers.json` (full
  report) and `data/<user>_stalkers_summary.json` (aggregates only) — the
  summary feeds the static `/apps/stalkers/` page.

Honest gaps vs chessstalker.com: no engine evaluations exist in the public API,
so "common blunders" cannot be counted — per-game accuracies are used where
chess.com publishes them (a small minority of games). There is no move-level
data in the aggregate, so no Twin Bot and no deep psychological modelling; the
FIDE/OTB database and Lichess sources are out of scope. The original mini-app
scripts this notebook mirrors live in the profile repo under
`page/mini-apps/chess/`.
