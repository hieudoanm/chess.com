---
title: 'chess.com Streaks (Python Version)'
description:
  'Daily chess activity — streaks, busiest days, weekday and hour patterns, and
  monthly volume — reconstructed from the public game archives.'
author: 'hieudoan'
date: '2026-12-01'
order: 8
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'streaks']
---

# chess.com Streaks

How consistently does a Chess.com player actually play? This notebook rebuilds
the daily-activity picture from the public game archives:

- **Streaks** — current and longest consecutive-day playing streaks.
- **Volume** — total games, active days, games per active day, and the busiest
  single day.
- **Rhythm** — games by weekday and by hour (UTC), plus a per-month volume
  timeline.
- **Gaps** — the longest stretches without a game and the most recent one.
- **Speed mix** — which time controls dominate each day-of-week.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: archives only contain _rated and casual games played on chess.com_
— puzzles, lessons and games played elsewhere do not appear, so a "streak" here
means days with at least one recorded game, not days the player sat down to play
anything at all.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `MAX_WORKERS` bounds the parallel archive fetches;
`MAX_DAYS_DETAIL` caps the per-day payload rows; `DATA_DIR` is where payloads
are written.

Helpers match the other chess.com notebooks: `get_json_opt`/`get_json` are the
GET wrappers, `fmt_date` renders epoch seconds as `YYYY-MM-DD`, and `speed_of`
buckets `base+increment` into bullet/blitz/rapid/daily. Python's `round` already
uses banker's rounding, so `r1` is a one-liner.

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
MAX_DAYS_DETAIL = 400   # per-day rows shipped in the payload
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)

SPEEDS = ["bullet", "blitz", "rapid", "daily", "-"]

def r1(x):
    return round(x, 1)
```

### `get_json`, `fmt_date` and `speed_of`

`get_json_opt`/`get_json` are the GET wrappers; `fmt_date` renders epoch
seconds; `speed_of` buckets `base+increment` into bullet/blitz/rapid/ daily —
the same bucketing the other notebooks use.

```python
def get_json_opt(url):
    try:
        req = Request(url, headers={"User-Agent": "chess-streaks-notebook/0.1"})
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

def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+00:00")
```

## Fetch the profile and archive list

`GET /player/{user}` resolves the canonical username and
`GET /player/{user}/games/archives` lists every monthly archive. Each archive
URL returns a JSON blob whose `games` array carries `end_time`, `time_control`,
`rated` and the players — everything the activity analysis needs without
touching PGNs.

```python
profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username") or USER
print(f"Player: {canonical} ({profile.get('name', '')})")

arch_resp = get_json(f"{BASE}/player/{canonical}/games/archives")
archives = sorted(arch_resp.get("archives") or [])
print(f"Archives to scan: {len(archives)}")
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Archives to scan: 55
```

## Scan archives into day buckets

`scan_archive` flattens each archive's games into `(end_time, speed, rated)`
triples — only games involving `USER` are kept. `ThreadPoolExecutor` fetches all
archives in parallel; the triples are then bucketed by UTC calendar day
(`ts // 86400`) into `days: {day_num: agg}` where the key is days-since-epoch.
Sorting by day number makes streak detection a simple walk.

```python
def scan_archive(url, user_lower):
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
        rated = g.get("rated")
        rated = True if rated is None else bool(rated)
        found.append({
            "ts": g.get("end_time") or 0,
            "speed": speed_of(g.get("time_control") or ""),
            "rated": rated,
        })
    return found
```

## Bucket games by day

Run the scan, then aggregate per UTC day: total games, rated games, and a
per-speed count. `days` maps `day_num → {games, rated, speeds}`; `sorted_days`
is the ordered key list driving every streak and gap calculation.

```python
user_lower = canonical.lower()
plays = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(lambda u: scan_archive(u, user_lower), archives):
        plays.extend(chunk)
plays.sort(key=lambda p: p["ts"])
print(f"Games analysed: {len(plays):,}")

days = {}
for p in plays:
    day = p["ts"] // 86400
    agg = days.setdefault(day, {"games": 0, "rated": 0, "speeds": defaultdict(int)})
    agg["games"] += 1
    if p["rated"]:
        agg["rated"] += 1
    agg["speeds"][p["speed"]] += 1
sorted_days = sorted(days)
print(f"Active days: {len(sorted_days):,}")
```

```text
Games analysed: 40,974
Active days: 1,266
```

## Streaks and gaps

Walk the sorted day keys once: a _run_ is a maximal sequence of consecutive day
numbers. `current_streak` is the run containing the most recent active day (it
still counts back from the last active day even if today has no game yet);
`longest_streak` is the longest run anywhere; `longest_gap` is the biggest jump
between consecutive active days.

```python
# Build runs of consecutive day numbers.
runs = []
for d in sorted_days:
    if runs and d == runs[-1]["end"] + 1:
        runs[-1]["end"] = d
        runs[-1]["days"] += 1
    else:
        runs.append({"start": d, "end": d, "days": 1})

now_day = int(datetime.now(timezone.utc).timestamp()) // 86400
longest = max(runs, key=lambda r: r["days"]) if runs else None
if runs:
    last = runs[-1]["end"]
    alive = now_day - last <= 1
    current = {"days": runs[-1]["days"], "alive": alive,
               "last_active": fmt_date(last * 86400)}
else:
    current = None

longest_gap = 0
longest_gap_after = None
for a, b in zip(sorted_days, sorted_days[1:]):
    gap = b - a - 1
    if gap > longest_gap:
        longest_gap = gap
        longest_gap_after = a

def run_json(r):
    return {"start": fmt_date(r["start"] * 86400),
            "end": fmt_date(r["end"] * 86400),
            "days": r["days"]}

streaks = {
    "current": current,
    "longest": run_json(longest) if longest else None,
    "longest_gap_days": longest_gap,
    "longest_gap_after": fmt_date(longest_gap_after * 86400) if longest_gap_after is not None else None,
    "total_runs": len(runs),
}
print(json.dumps(streaks, indent=2))
```

```text
{
  "current": {
    "days": 24,
    "alive": true,
    "last_active": "2026-12-02"
  },
  "longest": {
    "start": "2026-03-27",
    "end": "2026-08-21",
    "days": 148
  },
  "longest_gap_days": 172,
  "longest_gap_after": "2024-01-25",
  "total_runs": 120
}
```

## Volume stats

`volume` summarises the raw numbers: games, rated games, active days, span in
days, games per active day, and the busiest day (with its date). Rates use
`round(..., 1)` for stable JSON output.

```python
total_games = sum(a["games"] for a in days.values())
total_rated = sum(a["rated"] for a in days.values())
active_days = len(sorted_days)
span_days = (sorted_days[-1] - sorted_days[0] + 1) if len(sorted_days) >= 2 else active_days
busiest_day, busiest_games = max(((d, days[d]["games"]) for d in sorted_days),
                                 key=lambda x: x[1]) if sorted_days else (None, 0)

volume = {
    "games": total_games,
    "rated": total_rated,
    "casual": total_games - total_rated,
    "active_days": active_days,
    "span_days": span_days,
    "games_per_active_day": round(total_games / active_days, 1) if active_days else 0.0,
    "active_day_pct": round(active_days / span_days * 100.0, 1) if span_days else 0.0,
    "busiest_day": {"date": fmt_date(busiest_day * 86400), "games": busiest_games}
                   if busiest_day is not None else None,
}
print(json.dumps(volume, indent=2))
```

```text
{
  "games": 40974,
  "rated": 40964,
  "casual": 10,
  "active_days": 1266,
  "span_days": 1877,
  "games_per_active_day": 32.4,
  "active_day_pct": 67.4,
  "busiest_day": {
    "date": "2023-12-25",
    "games": 218
  }
}
```

## Rhythm: weekday, hour and month

`by_weekday` counts games per ISO weekday (1=Mon..7=Sun, UTC) —
`datetime.weekday()` gives Mon=0..Sun=6 directly. `by_hour` buckets games by UTC
hour. `by_month` counts games per `YYYY-MM` for the volume timeline.

```python
by_weekday = defaultdict(int)
by_hour = defaultdict(int)
by_month = defaultdict(int)
for p in plays:
    dt = datetime.fromtimestamp(p["ts"], tz=timezone.utc)
    by_weekday[dt.isoweekday()] += 1          # 1=Mon .. 7=Sun
    by_hour[dt.hour] += 1
    by_month[dt.strftime("%Y-%m")] += 1

weekday_names = {1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 7: "Sun"}
rhythm = {
    "by_weekday": {weekday_names[i]: by_weekday.get(i, 0) for i in range(1, 8)},
    "by_hour_utc": {f"{h:02}": by_hour.get(h, 0) for h in range(24)},
    "by_month": {m: by_month[m] for m in sorted(by_month)},
}
print(json.dumps(rhythm, indent=2))
```

```text
{
  "by_weekday": {
    "Mon": 6905,
    "Tue": 5834,
    "Wed": 5672,
    "Thu": 6804,
    "Fri": 5981,
    "Sat": 5467,
    "Sun": 4311
  },
  "by_hour_utc": {
    "00": 409,
    "01": 1649,
    "02": 2017,
    "03": 2298,
    "04": 2334,
    "05": 1671,
    "06": 2159,
    "07": 2773,
    "08": 3334,
    "09": 3629,
    "10": 3642,
    "11": 2790,
    "12": 2626,
    "13": 2408,
    "14": 2006,
    "15": 1379,
    "16": 1228,
    "17": 724,
    "18": 611,
    "19": 535,
    "20": 272,
    "21": 194,
    "22": 166,
    "23": 120
  },
  "by_month": {
    "2021-10": 503,
    "2021-11": 381,
    "2021-12": 1004,
    "2022-01": 1058,
    "2022-02": 443,
    "2022-03": 377,
    "2022-04": 760,
    "2022-05": 781,
    "2022-06": 1580,
    "2022-07": 487,
    "2022-08": 882,
    "2022-09": 1017,
    "2022-10": 861,
    "2022-11": 242,
    "2022-12": 457,
    "2023-01": 1115,
    "2023-02": 614,
    "2023-03": 383,
    "2023-04": 579,
    "2023-05": 493,
    "2023-06": 350,
    "2023-07": 743,
    "2023-08": 1038,
    "2023-09": 515,
    "2023-10": 1,
    "2023-11": 77,
    "2023-12": 1444,
    "2024-01": 1216,
    "2024-07": 11,
    "2024-08": 33,
    "2024-09": 110,
    "2024-10": 25,
    "2025-02": 347,
    "2025-03": 849,
    "2025-04": 835,
    "2025-05": 404,
    "2025-06": 121,
    "2025-07": 250,
    "2025-08": 791,
    "2025-09": 1370,
    "2025-10": 703,
    "2025-11": 800,
    "2025-12": 1210,
    "2026-01": 609,
    "2026-02": 1270,
    "2026-03": 421,
    "2026-04": 1058,
    "2026-05": 829,
    "2026-06": 2578,
    "2026-07": 1789,
    "2026-08": 1273,
    "2026-09": 984,
    "2026-10": 1722,
    "2026-11": 1131,
    "2026-12": 50
  }
}
```

## Speed mix per weekday

`speed_by_weekday` cross-tabulates the speed buckets: for each ISO weekday, how
many bullet/blitz/rapid/daily games were played. This shows whether weekends
skew bullet or daily chess.

```python
speed_wd = defaultdict(lambda: defaultdict(int))
for p in plays:
    day = p["ts"] // 86400
    wd = (datetime.fromtimestamp(day * 86400, tz=timezone.utc).isoweekday())
    speed_wd[wd][p["speed"]] += 1

speed_by_weekday = {
    weekday_names[i]: {sp: speed_wd[i].get(sp, 0) for sp in SPEEDS}
    for i in range(1, 8)
}
print(json.dumps(speed_by_weekday, indent=2))
```

```text
{
  "Mon": {
    "bullet": 5831,
    "blitz": 893,
    "rapid": 166,
    "daily": 0,
    "-": 15
  },
  "Tue": {
    "bullet": 5026,
    "blitz": 694,
    "rapid": 104,
    "daily": 0,
    "-": 10
  },
  "Wed": {
    "bullet": 4801,
    "blitz": 827,
    "rapid": 35,
    "daily": 0,
    "-": 9
  },
  "Thu": {
    "bullet": 5603,
    "blitz": 1074,
    "rapid": 113,
    "daily": 0,
    "-": 14
  },
  "Fri": {
    "bullet": 4596,
    "blitz": 1206,
    "rapid": 174,
    "daily": 0,
    "-": 5
  },
  "Sat": {
    "bullet": 4069,
    "blitz": 1244,
    "rapid": 144,
    "daily": 0,
    "-": 10
  },
  "Sun": {
    "bullet": 3501,
    "blitz": 714,
    "rapid": 86,
    "daily": 3,
    "-": 7
  }
}
```

## Daily detail for the payload

`daily` emits the per-day rows a heatmap would render: date, games, rated, and
per-speed counts — capped to the most recent `MAX_DAYS_DETAIL` days so the
payload stays small while the full aggregation still covers all history.

```python
detail_start = max(0, len(sorted_days) - MAX_DAYS_DETAIL)
daily = []
for d in sorted_days[detail_start:]:
    agg = days[d]
    daily.append({
        "date": fmt_date(d * 86400),
        "day": d,
        "games": agg["games"],
        "rated": agg["rated"],
        "speeds": {sp: agg["speeds"].get(sp, 0) for sp in SPEEDS},
    })
print(f"Daily rows: {len(daily)}")
```

```text
Daily rows: 400
```

## Write the payloads

Two JSON files under `data/`: `{user}_streaks.json` is the full report —
streaks, volume, rhythm, speed-by-weekday and the daily detail — while
`{user}_streaks_summary.json` is the slim aggregate a static mini-app would
consume.

```python
slug = "".join(c for c in canonical.lower() if c.isalnum())

player_json = {
    "username": canonical,
    "name": profile.get("name") or "",
    "country": profile.get("country") or "",
    "url": profile.get("url") or "",
}

payload = {
    "player": player_json,
    "summary": {
        "games": total_games,
        "active_days": active_days,
        "current_streak": current["days"] if current else 0,
        "longest_streak": longest["days"] if longest else 0,
        "span_days": span_days,
    },
    "streaks": streaks,
    "volume": volume,
    "rhythm": rhythm,
    "speed_by_weekday": speed_by_weekday,
    "daily": daily,
    "archives_scanned": len(archives),
}

out = DATA_DIR / f"{slug}_streaks.json"
out.write_text(json.dumps(payload, indent=2) + "\n")
print(out)

slim = {
    "player": canonical,
    "summary": payload["summary"],
    "streaks": payload["streaks"],
    "volume": payload["volume"],
    "rhythm": payload["rhythm"],
}
out2 = DATA_DIR / f"{slug}_streaks_summary.json"
out2.write_text(json.dumps(slim, indent=2) + "\n")
print(out2)
```

```text
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_streaks.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_streaks_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown tables (via `pandas` `to_markdown`, which
needs `tabulate`), so the exported post shows the numbers as real tables.

```python
print(f"{canonical}: {total_games:,} games over {active_days:,} active days "
      f"({active_days / span_days * 100:.1f}% of {span_days:,}-day span)"
      if span_days else f"{canonical}: {total_games:,} games")
if current:
    print(f"Current streak: {current['days']} days"
          f"{' (alive)' if current['alive'] else ' (broken)'}")
if longest:
    lj = run_json(longest)
    print(f"Longest streak: {longest['days']} days ({lj['start']} → {lj['end']})")
if busiest_day is not None:
    print(f"Busiest day: {fmt_date(busiest_day * 86400)} ({busiest_games:,} games)")


# --- Markdown recap (rendered as tables in the exported post) ---
import pandas as pd

def _pct(x):
    return f"{x * 100:.1f}%" if x is not None else "-"

print(f"\n### {canonical} — Streaks\n")
print(pd.DataFrame({
    "Metric": ["Games", "Active days", "Day-span coverage",
               "Games / active day", "Current streak", "Longest streak",
               "Longest gap", "Busiest day"],
    "Value": [
        f"{total_games:,}", f"{active_days:,}",
        f"{volume['active_day_pct']:.1f}%", volume["games_per_active_day"],
        (f"{current['days']}d"
         f"{' (alive)' if current['alive'] else ' (broken)'}")
        if current else "-",
        (f"{longest['days']}d ({run_json(longest)['start']} → "
         f"{run_json(longest)['end']})") if longest else "-",
        f"{streaks['longest_gap_days']:,}d",
        (f"{fmt_date(busiest_day * 86400)} ({busiest_games:,} games)"
         if busiest_day is not None else "-"),
    ],
}).to_markdown(index=False))

wd = pd.DataFrame([{"Weekday": d, "Games": rhythm["by_weekday"][d]}
                   for d in rhythm["by_weekday"]])
print("\n### Games by weekday (UTC)\n")
print(wd.to_markdown(index=False))

if rhythm["by_month"]:
    mo = pd.DataFrame([{"Month": m, "Games": rhythm["by_month"][m]}
                       for m in rhythm["by_month"]])
    print("\n### Games by month (UTC)\n")
    print(mo.to_markdown(index=False))
```

```text
redeyesdarknessmetaldrago: 40,974 games over 1,266 active days (67.4% of 1,877-day span)
Current streak: 24 days (alive)
Longest streak: 148 days (2026-03-27 → 2026-08-21)
Busiest day: 2023-12-25 (218 games)

### redeyesdarknessmetaldrago — Streaks

| Metric             | Value                          |
|:-------------------|:-------------------------------|
| Games              | 40,974                         |
| Active days        | 1,266                          |
| Day-span coverage  | 67.4%                          |
| Games / active day | 32.4                           |
| Current streak     | 24d (alive)                    |
| Longest streak     | 148d (2026-03-27 → 2026-08-21) |
| Longest gap        | 172d                           |
| Busiest day        | 2023-12-25 (218 games)         |

### Games by weekday (UTC)

| Weekday   |   Games |
|:----------|--------:|
| Mon       |    6905 |
| Tue       |    5834 |
| Wed       |    5672 |
| Thu       |    6804 |
| Fri       |    5981 |
| Sat       |    5467 |
| Sun       |    4311 |

### Games by month (UTC)

| Month   |   Games |
|:--------|--------:|
| 2021-10 |     503 |
| 2021-11 |     381 |
| 2021-12 |    1004 |
| 2022-01 |    1058 |
| 2022-02 |     443 |
| 2022-03 |     377 |
| 2022-04 |     760 |
| 2022-05 |     781 |
| 2022-06 |    1580 |
| 2022-07 |     487 |
| 2022-08 |     882 |
| 2022-09 |    1017 |
| 2022-10 |     861 |
| 2022-11 |     242 |
| 2022-12 |     457 |
| 2023-01 |    1115 |
| 2023-02 |     614 |
| 2023-03 |     383 |
| 2023-04 |     579 |
| 2023-05 |     493 |
| 2023-06 |     350 |
| 2023-07 |     743 |
| 2023-08 |    1038 |
| 2023-09 |     515 |
| 2023-10 |       1 |
| 2023-11 |      77 |
| 2023-12 |    1444 |
| 2024-01 |    1216 |
| 2024-07 |      11 |
| 2024-08 |      33 |
| 2024-09 |     110 |
| 2024-10 |      25 |
| 2025-02 |     347 |
| 2025-03 |     849 |
| 2025-04 |     835 |
| 2025-05 |     404 |
| 2025-06 |     121 |
| 2025-07 |     250 |
| 2025-08 |     791 |
| 2025-09 |    1370 |
| 2025-10 |     703 |
| 2025-11 |     800 |
| 2025-12 |    1210 |
| 2026-01 |     609 |
| 2026-02 |    1270 |
| 2026-03 |     421 |
| 2026-04 |    1058 |
| 2026-05 |     829 |
| 2026-06 |    2578 |
| 2026-07 |    1789 |
| 2026-08 |    1273 |
| 2026-09 |     984 |
| 2026-10 |    1722 |
| 2026-11 |    1131 |
| 2026-12 |      50 |
```

## How it works

- `GET /player/{user}/games/archives` lists monthly archives; each archive's
  `games` JSON is scanned in parallel (`MAX_WORKERS = 8`) keeping only
  `end_time`, `time_control` and `rated` per game.
- Games are bucketed by UTC day (`ts // 86400`); sorted day keys drive run
  detection for streaks and gap analysis.
- Weekday uses `datetime.isoweekday()` (1=Mon..7=Sun); hour buckets are UTC;
  month keys are `YYYY-MM`.
- Payloads: `data/<user>_streaks.json` (full report incl. per-day rows for the
  most recent 400 active days) and `data/<user>_streaks_summary.json`
  (aggregates only).

Honest gaps: only games played on chess.com appear — puzzles, lessons and games
elsewhere are invisible, so streaks measure recorded-game days, not real-world
playing days. All times are UTC; a player's local evening may split across two
UTC days.
