---
title: 'chess.com Wrapped 2023 (Python Version)'
description:
  'Spotify-Wrapped-style recap of 2023: 7,350 games, 52.8% score, rating
  1708→2001, streaks, nemesis/rival cards and favourite openings — rebuilt from
  the public chess.com archives by Python Mars notebook `wrapped-2023`.'
author: 'hieudoan'
date: '2026-12-02'
order: 14
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'wrapped']
---

# chess.com Wrapped 2023

Spotify Wrapped, but for chess.com: one notebook per year that rebuilds a
player's whole 2023 from the public game archives and packages it as a recap
payload — the same stats a "Wrapped" story would show:

- **Totals** — games, wins/draws/losses, score %, rated games, unique opponents,
  games as White.
- **Rating journey** — min, max, and start→end rating across the year.
- **Streaks** — longest consecutive win and loss runs.
- **Opponents** — most-played opponent, nemesis (most losses), rival (losing
  record, 5+ games), best record (10+ games), top-10 list.
- **Openings & speeds** — favourite ECO opening and time control, plus the full
  speed mix.
- **Calendar** — busiest day, top weekday, top month, and a per-month W/D/L
  timeline.

Set `USER` and `YEAR` in the setup cell, then run top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: archives only contain rated and casual games played on chess.com —
puzzles, lessons and games elsewhere do not appear. Draws are counted from the
player's own result string (`draw`, `agreed`, `repetition`, `insufficient`,
`stalemate`, `timevsinsufficient`, `50move`); everything else non-`win` is a
loss.

## Setup

Imports and shared configuration. `USER` is the Chess.com username, `YEAR`
selects the archive year, `BASE` is the public API root, `MAX_WORKERS` bounds
parallel archive fetches, `DATA_DIR` is where payloads land.

Helpers: `get_json_opt`/`get_json` wrap GETs (chess.com requires a User-Agent
header); `speed_of` buckets a time control into bullet/blitz/rapid/daily;
`outcome_for` maps the player's own result string to win/draw/loss;
`opening_name` decodes ECO URL slugs; `month_key`/`fmt_date` format timestamps.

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
YEAR = 2023
MAX_WORKERS = 8
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)

SPEEDS = ["bullet", "blitz", "rapid", "daily", "-"]
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
DRAW_RESULTS = {"draw", "agreed", "repetition", "insufficient", "stalemate",
                "timevsinsufficient", "50move"}
```

### `outcome_for` semantics

Chess.com stores the _method_ in each side's `result` field: the winner's is
literally `"win"`, the loser's names how the game ended (`"checkmated"`,
`"resigned"`, `"timeout"`, `"abandoned"`, ...), and draws use `"draw"`,
`"agreed"`, `"repetition"`, `"insufficient"`, `"stalemate"`,
`"timevsinsufficient"` or `"50move"`. `DRAW_RESULTS` holds that draw set —
everything else that isn't `"win"` counts as a loss.

```python
def get_json_opt(url):
    try:
        req = Request(url, headers={"User-Agent": "chess-wrapped-notebook/0.1"})
        with urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    except Exception:
        return None

def get_json(url):
    data = get_json_opt(url)
    if data is None:
        raise RuntimeError(f"get_json failed: {url}")
    return data

def fmt_date(seconds):
    if not seconds:
        return ""
    return datetime.fromtimestamp(int(seconds), tz=timezone.utc).strftime("%Y-%m-%d")

def speed_of(time_control):
    base = (time_control or "").split("+")[0].strip()
    if not base or not base.isdigit():
        return "-"
    secs = int(base)
    if secs < 180:
        return "bullet"
    if secs < 600:
        return "blitz"
    if secs < 900:
        return "rapid"
    return "daily"

def outcome_for(player_result):
    """Map a player's own chess.com result string to win/draw/loss.

    The winner's result is literally "win"; the loser's names the method
    ("checkmated", "resigned", "timeout", ...); draws use "draw"/"agreed"/
    "repetition"/"insufficient"/"stalemate"/"timevsinsufficient"/"50move".
    """
    if player_result == "win":
        return "win"
    if player_result in DRAW_RESULTS:
        return "draw"
    return "loss"

def opening_name(eco_url):
    """Decode an ECO URL slug (e.g. /opening/modern-defense-...) to a name."""
    if not eco_url:
        return None
    slug = eco_url.rstrip("/").rsplit("/", 1)[-1]
    name = unquote(slug).replace("-", " ").strip()
    return name.title() if name else None

def month_key(seconds):
    return datetime.fromtimestamp(int(seconds), tz=timezone.utc).strftime("%Y-%m")

def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+00:00")
```

## Fetch the profile and the year's archives

`GET /player/{user}` resolves the canonical username;
`GET /player/{user}/games/archives` lists monthly archive URLs. Only archives
whose URL contains `/2023/` are kept — one notebook per year.

```python
profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username") or USER
print(f"Player: {canonical} ({profile.get('name', '')})")

arch_resp = get_json(f"{BASE}/player/{canonical}/games/archives")
all_archives = sorted(arch_resp.get("archives") or [])
archives = [u for u in all_archives if f"/{YEAR}/" in u]
print(f"Archives in {YEAR}: {len(archives)} of {len(all_archives)}")
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives in 2023: 12 of 55
```

## Scan archives into play records

`scan_archive` flattens each monthly archive into wrapped records: timestamp,
rated flag, speed bucket, outcome (from the user's own result), opponent
username/title/ratings, colour, and decoded opening name. Archives are fetched
in parallel with `ThreadPoolExecutor`.

```python
def scan_archive(url, user_lower):
    """Flatten one monthly archive into wrapped records for the user."""
    data = get_json_opt(url)
    if data is None:
        print(f"  archive failed {url}")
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

## Keep only this year's games

Monthly archives line up with calendar months, but `end_time` can spill a few
hours across a boundary, so plays are filtered again on the UTC year of `ts` and
sorted chronologically — streaks and rating deltas depend on order.

```python
user_lower = canonical.lower()
plays = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(lambda u: scan_archive(u, user_lower), archives):
        plays.extend(chunk)

# Archives are monthly, but guard the year boundary anyway.
plays = [p for p in plays
         if datetime.fromtimestamp(p["ts"], tz=timezone.utc).year == YEAR]
plays.sort(key=lambda p: p["ts"])
print(f"Games in {YEAR}: {len(plays):,}")
```

```text
Games in 2023: 7,350
```

## Headline totals and rating journey

`wdl` counts wins/draws/losses and the score (`(W + ½D) / N`). `totals` adds
rated-game count, unique opponents, White-game count, and the first/ last game
dates. `rating` tracks min/max plus the start→end delta — the player's rating
_after_ each of their games, in chronological order.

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

totals = wdl(plays)
totals["rated_games"] = sum(1 for p in plays if p["rated"])
totals["unique_opponents"] = len({p["opponent"] for p in plays})
totals["white_games"] = sum(1 for p in plays if p["color"] == "white")
totals["first_game"] = fmt_date(plays[0]["ts"]) if plays else None
totals["last_game"] = fmt_date(plays[-1]["ts"]) if plays else None

ratings = [p["my_rating"] for p in plays if p.get("my_rating")]
rating = {
    "min": min(ratings) if ratings else None,
    "max": max(ratings) if ratings else None,
    "start": ratings[0] if ratings else None,
    "end": ratings[-1] if ratings else None,
}
print(json.dumps({"totals": totals, "rating": rating}, indent=2))
```

```text
{
  "totals": {
    "games": 7350,
    "wins": 3592,
    "draws": 576,
    "losses": 3182,
    "score": 0.5279,
    "rated_games": 7347,
    "unique_opponents": 5386,
    "white_games": 3675,
    "first_game": "2023-01-01",
    "last_game": "2023-12-30"
  },
  "rating": {
    "min": 673,
    "max": 2028,
    "start": 1708,
    "end": 2001
  }
}
```

## Longest streaks

One pass over the sorted plays builds consecutive win/loss runs; draws break
both. `streaks` keeps the two maxima — the Wrapped "hot streak" and "cold
streak" numbers.

```python
# Consecutive-game win/loss runs across the whole year.
longest_win = cur_win = longest_loss = cur_loss = 0
for p in plays:
    if p["outcome"] == "win":
        cur_win += 1
        cur_loss = 0
    elif p["outcome"] == "loss":
        cur_loss += 1
        cur_win = 0
    else:
        cur_win = cur_loss = 0
    longest_win = max(longest_win, cur_win)
    longest_loss = max(longest_loss, cur_loss)

streaks = {"longest_win": longest_win, "longest_loss": longest_loss}
print(streaks)
```

```text
{'longest_win': 11, 'longest_loss': 10}
```

## Opponent cards

`opp_agg` aggregates a W/D/L record per opponent. Four headline cards are
derived:

- **top_opponent** — most games played against.
- **nemesis** — opponent with the most wins _against_ you.
- **rival** — losing record (score < 50%) over 5+ games.
- **best_opponent** — highest score over 10+ games.

`top_opponents` ships the ten most-played opponents for tables/charts.

```python
# Head-to-head records against every opponent.
opp_agg = {}
for p in plays:
    e = opp_agg.setdefault(p["opponent"], {
        "username": p["opponent"], "games": 0, "wins": 0,
        "draws": 0, "losses": 0, "opponent_title": p["opponent_title"],
    })
    e["games"] += 1
    e[{"win": "wins", "draw": "draws", "loss": "losses"}[p["outcome"]]] += 1

for e in opp_agg.values():
    e["score"] = round((e["wins"] + 0.5 * e["draws"]) / e["games"], 4)
    if not e["opponent_title"]:
        del e["opponent_title"]

by_games = sorted(opp_agg.values(), key=lambda e: (-e["games"], e["username"]))

def card(e):
    if not e:
        return None
    return {
        "username": e["username"], "games": e["games"], "wins": e["wins"],
        "draws": e["draws"], "losses": e["losses"], "score": e["score"],
    }

top_opponent = card(by_games[0] if by_games else None)
nemesis = card(max(opp_agg.values(),
                   key=lambda e: (e["losses"], e["games"]), default=None))
rival = card(max((e for e in opp_agg.values()
                  if e["games"] >= 5 and e["score"] < 0.5),
                 key=lambda e: e["losses"], default=None))
regulars = [e for e in by_games if e["games"] >= 10]
best_opponent = card(max(regulars, key=lambda e: e["score"], default=None))

opponents = {
    "top_opponent": top_opponent,
    "nemesis": nemesis,
    "rival": rival,
    "best_opponent": best_opponent,
    "top_opponents": by_games[:10],
}
print(json.dumps(opponents["top_opponent"], indent=2))
```

```text
{
  "username": "BeansSquared115",
  "games": 26,
  "wins": 9,
  "draws": 4,
  "losses": 13,
  "score": 0.4231
}
```

## Openings, speeds and calendar

Counters produce the remaining Wrapped panels: favourite opening (by ECO slug
frequency), speed mix, busiest day, top weekday, top month, and a per-month
W/D/L timeline for the activity chart.

```python
# Openings, time controls and the calendar.
opening_agg = Counter(p["opening"] for p in plays if p["opening"])
speed_agg = Counter(p["speed"] for p in plays)
day_agg = Counter(p["ts"] // 86400 for p in plays)
weekday_agg = Counter(
    datetime.fromtimestamp(p["ts"], tz=timezone.utc).weekday() for p in plays)
month_agg = Counter(month_key(p["ts"]) for p in plays)

openings = {
    "favorite": {"name": opening_agg.most_common(1)[0][0],
                 "games": opening_agg.most_common(1)[0][1]}
                if opening_agg else None,
    "top": [{"name": k, "games": v} for k, v in opening_agg.most_common(5)],
}
speeds = {
    "favorite": {"name": speed_agg.most_common(1)[0][0],
                 "games": speed_agg.most_common(1)[0][1]}
              if speed_agg else None,
    "mix": {k: speed_agg.get(k, 0) for k in SPEEDS},
}
busiest_day, busiest_n = day_agg.most_common(1)[0] if day_agg else (0, 0)
calendar = {
    "busiest_day": datetime.fromtimestamp(
        busiest_day * 86400, tz=timezone.utc).strftime("%Y-%m-%d")
        if busiest_day else None,
    "busiest_day_games": busiest_n,
    "top_weekday": WEEKDAYS[weekday_agg.most_common(1)[0][0]]
        if weekday_agg else None,
    "top_month": month_agg.most_common(1)[0][0] if month_agg else None,
}
months = [{"month": m,
           **wdl([p for p in plays if month_key(p["ts"]) == m])}
          for m in sorted(month_agg)]
print(json.dumps({"openings": openings, "speeds": speeds,
                  "calendar": calendar}, indent=2)[:1200])
```

```text
{
  "openings": {
    "favorite": {
      "name": "Modern Defense With 1 E4 2.D4 Bg7 3.Nf3",
      "games": 486
    },
    "top": [
      {
        "name": "Modern Defense With 1 E4 2.D4 Bg7 3.Nf3",
        "games": 486
      },
      {
        "name": "Nimzowitsch Larsen Attack Modern Variation 2.Bb2 Nc6",
        "games": 456
      },
      {
        "name": "Nimzowitsch Larsen Attack Classical Variation 2.Bb2 C5",
        "games": 287
      },
      {
        "name": "Nimzowitsch Larsen Attack Classical Variation 2.Bb2",
        "games": 283
      },
      {
        "name": "Modern Defense With 1 D4 2.C4 Bg7 3.Nc3",
        "games": 283
      }
    ]
  },
  "speeds": {
    "favorite": {
      "name": "bullet",
      "games": 5799
    },
    "mix": {
      "bullet": 5799,
      "blitz": 1023,
      "rapid": 491,
      "daily": 0,
      "-": 37
    }
  },
  "calendar": {
    "busiest_day": "2023-12-25",
    "busiest_day_games": 218,
    "top_weekday": "Monday",
    "top_month": "2023-12"
  }
}
```

## Write the payloads

Two JSON files under `data/`:

- `{user}_wrapped_{year}.json` — the full recap (totals, rating, streaks,
  opponent cards + top-10, openings, speeds, calendar, monthly timeline).
- `{user}_wrapped_{year}_summary.json` — the compact card stats the static site
  embeds.

```python
slug = "".join(c for c in canonical.lower() if c.isalnum())

player_json = {
    "format_version": 1,
    "player": canonical,
    "user": USER,
    "year": YEAR,
    "generated_at": iso_now(),
    "totals": totals,
    "rating": rating,
    "streaks": streaks,
    "opponents": opponents,
    "openings": openings,
    "speeds": speeds,
    "calendar": calendar,
    "months": months,
}
(DATA_DIR / f"{slug}_wrapped_{YEAR}.json").write_text(
    json.dumps(player_json, indent=2) + "\n")

summary_json = {
    "format_version": 1,
    "player": canonical,
    "year": YEAR,
    "generated_at": iso_now(),
    "totals": totals,
    "rating": rating,
    "streaks": streaks,
    "favorite_opening": openings["favorite"],
    "favorite_speed": speeds["favorite"],
    "top_opponent": opponents["top_opponent"],
    "nemesis": opponents["nemesis"],
    "best_opponent": opponents["best_opponent"],
    "calendar": calendar,
}
(DATA_DIR / f"{slug}_wrapped_{YEAR}_summary.json").write_text(
    json.dumps(summary_json, indent=2) + "\n")
print(f"Wrote {slug}_wrapped_{YEAR}.json and "
      f"{slug}_wrapped_{YEAR}_summary.json")
```

```text
Wrote redeyesdarknessmetaldrago_wrapped_2023.json and redeyesdarknessmetaldrago_wrapped_2023_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown tables (via `pandas` `to_markdown`, which
needs `tabulate`), so the exported post shows the numbers as real tables.

```python
score_pct = totals["score"] * 100
fav_opening = openings["favorite"]["name"] if openings["favorite"] else "-"
fav_speed = speeds["favorite"]["name"] if speeds["favorite"] else "-"
print(f"""
================ chess.com Wrapped {YEAR} ================
{canonical} played {totals['games']:,} games
  {totals['wins']:,} wins / {totals['draws']:,} draws / {totals['losses']:,} losses
  score {score_pct:.1f}%  |  rating {rating['start']} -> {rating['end']}
  longest win streak {streaks['longest_win']}, longest loss streak {streaks['longest_loss']}
  favorite opening: {fav_opening}
  favorite speed:   {fav_speed}
  busiest day:      {calendar['busiest_day']} ({calendar['busiest_day_games']} games)
============================================================""")


# --- Markdown recap (rendered as tables in the exported post) ---
import pandas as pd

def _pct(x):
    return f"{x * 100:.1f}%" if x is not None else "-"

score_pct = totals["score"] * 100
fav_opening = openings["favorite"]["name"] if openings["favorite"] else "-"
fav_speed = speeds["favorite"]["name"] if speeds["favorite"] else "-"

headline = pd.DataFrame({
    "Metric": [
        "Games", "W / D / L", "Score", "Rating (start → end)", "Rating range",
        "Longest win streak", "Longest loss streak", "Unique opponents",
        "Games as White", "First → last game", "Favourite opening",
        "Favourite speed", "Busiest day", "Top weekday", "Top month",
    ],
    "Value": [
        f"{totals['games']:,}",
        f"{totals['wins']:,} / {totals['draws']:,} / {totals['losses']:,}",
        f"{score_pct:.1f}%",
        f"{rating['start'] or '-'} → {rating['end'] or '-'}",
        f"{rating['min'] or '-'}–{rating['max'] or '-'}",
        streaks["longest_win"], streaks["longest_loss"],
        f"{totals['unique_opponents']:,}", f"{totals['white_games']:,}",
        f"{totals['first_game'] or '-'} → {totals['last_game'] or '-'}",
        fav_opening, fav_speed,
        (f"{calendar['busiest_day']} ({calendar['busiest_day_games']:,} games)"
         if calendar["busiest_day"] else "-"),
        calendar["top_weekday"] or "-",
        calendar["top_month"] or "-",
    ],
})
print(f"\n### chess.com Wrapped {YEAR} — {canonical}\n")
print(headline.to_markdown(index=False))

opp = pd.DataFrame([
    {"#": i + 1, "Opponent": e["username"], "Games": e["games"],
     "W": e["wins"], "D": e["draws"], "L": e["losses"],
     "Score": _pct(e["score"])}
    for i, e in enumerate(opponents["top_opponents"])
])
if len(opp):
    print("\n### Top opponents\n")
    print(opp.to_markdown(index=False))

if months:
    mt = pd.DataFrame(months).rename(columns={
        "month": "Month", "games": "Games", "wins": "W",
        "draws": "D", "losses": "L", "score": "Score"})
    mt["Score"] = (mt["Score"] * 100).map(lambda v: f"{v:.1f}%")
    print("\n### Monthly timeline\n")
    print(mt[["Month", "Games", "W", "D", "L", "Score"]].to_markdown(index=False))
```

```text

================ chess.com Wrapped 2023 ================
redeyesdarknessmetaldrago played 7,350 games
  3,592 wins / 576 draws / 3,182 losses
  score 52.8%  |  rating 1708 -> 2001
  longest win streak 11, longest loss streak 10
  favorite opening: Modern Defense With 1 E4 2.D4 Bg7 3.Nf3
  favorite speed:   bullet
  busiest day:      2023-12-25 (218 games)
============================================================

### chess.com Wrapped 2023 — redeyesdarknessmetaldrago

| Metric               | Value                                   |
|:---------------------|:----------------------------------------|
| Games                | 7,350                                   |
| W / D / L            | 3,592 / 576 / 3,182                     |
| Score                | 52.8%                                   |
| Rating (start → end) | 1708 → 2001                             |
| Rating range         | 673–2028                                |
| Longest win streak   | 11                                      |
| Longest loss streak  | 10                                      |
| Unique opponents     | 5,386                                   |
| Games as White       | 3,675                                   |
| First → last game    | 2023-01-01 → 2023-12-30                 |
| Favourite opening    | Modern Defense With 1 E4 2.D4 Bg7 3.Nf3 |
| Favourite speed      | bullet                                  |
| Busiest day          | 2023-12-25 (218 games)                  |
| Top weekday          | Monday                                  |
| Top month            | 2023-12                                 |

### Top opponents

|   # | Opponent        |   Games |   W |   D |   L | Score   |
|----:|:----------------|--------:|----:|----:|----:|:--------|
|   1 | BeansSquared115 |      26 |   9 |   4 |  13 | 42.3%   |
|   2 | jemrov          |      25 |  10 |   5 |  10 | 50.0%   |
|   3 | vemadv          |      18 |  11 |   3 |   4 | 69.4%   |
|   4 | Mariojrob3      |      16 |   8 |   3 |   5 | 59.4%   |
|   5 | twoshotsnobird  |      15 |  12 |   0 |   3 | 80.0%   |
|   6 | philirtus       |      14 |   5 |   1 |   8 | 39.3%   |
|   7 | Fpjoubert       |      13 |  10 |   0 |   3 | 76.9%   |
|   8 | backtrackpilot  |      13 |   7 |   0 |   6 | 53.8%   |
|   9 | ChessDrumm7     |      12 |   9 |   0 |   3 | 75.0%   |
|  10 | Giorgi_Gege     |      12 |   8 |   1 |   3 | 70.8%   |

### Monthly timeline

| Month   |   Games |   W |   D |   L | Score   |
|:--------|--------:|----:|----:|----:|:--------|
| 2023-01 |    1113 | 555 |  70 | 488 | 53.0%   |
| 2023-02 |     614 | 306 |  40 | 268 | 53.1%   |
| 2023-03 |     383 | 201 |  43 | 139 | 58.1%   |
| 2023-04 |     579 | 289 |  51 | 239 | 54.3%   |
| 2023-05 |     493 | 244 |  30 | 219 | 52.5%   |
| 2023-06 |     350 | 171 |  33 | 146 | 53.6%   |
| 2023-07 |     743 | 353 |  59 | 331 | 51.5%   |
| 2023-08 |    1038 | 493 |  80 | 465 | 51.3%   |
| 2023-09 |     515 | 250 |  38 | 227 | 52.2%   |
| 2023-10 |       1 |   0 |   0 |   1 | 0.0%    |
| 2023-11 |      77 |  35 |   4 |  38 | 48.0%   |
| 2023-12 |    1444 | 695 | 128 | 621 | 52.6%   |
```

## How it works

- `GET /player/{user}/games/archives` lists monthly archives; only `/2023/` URLs
  are fetched.
- Each archive JSON contains full game objects; the user's side is found by
  username match and the opponent's side supplies rating/title.
- Outcome comes from the user's own `result` string — see the `outcome_for` cell
  for the exact draw set.
- Payload filenames embed the canonical username and year, so running the
  notebook for a different `USER`/`YEAR` never clobbers another recap.
- Rust version: `mars/posts/rust/wrapped-2023.mars` — identical stats, `ureq` +
  `serde_json`, no external crates beyond those two.
