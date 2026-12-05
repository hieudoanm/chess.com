---
title: 'chess.com Journey (Python Version)'
description:
  'A rating journey — peaks, drawdowns, volatility and milestones per time
  control — reconstructed from rating snapshots in the public game archives.'
author: 'hieudoan'
date: '2026-12-01'
order: 9
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'journey']
---

# chess.com Journey

Every game on chess.com records the player's rating _after_ the game — a free
time series hiding in the public archives. This notebook reconstructs the rating
journey per time control:

- **Peaks and troughs** — best-ever rating, current rating, and the largest
  drawdown (peak → subsequent trough) per time class.
- **Volatility** — average absolute rating swing per game, biggest single-game
  gain and loss.
- **Milestones** — the first date each time class crossed fixed rating
  thresholds (1200/1500/1800/2000/2200).
- **Trajectory** — start vs end rating, games played, and the span over which
  the climb happened.
- **Cross-class view** — which time control peaked highest and when.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: rating snapshots exist only for _rated_ games and only at game
granularity — there is no intra-day path, and unrated/casual games leave gaps in
the series. The `rating` field is per-time-control, so a rapid game's rating
says nothing about the bullet pool; the analysis never mixes classes.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `MAX_WORKERS` bounds the parallel archive fetches;
`MAX_POINTS` caps the decimated chart series; `MILESTONES` lists the rating
thresholds for first-crossing detection; `DATA_DIR` is where payloads are
written.

Helpers match the other chess.com notebooks: `get_json_opt`/`get_json` are the
GET wrappers, `fmt_date` renders epoch seconds as `YYYY-MM-DD`, `speed_of`
buckets `base+increment`, and `split_class` decodes stats keys like
`chess_bullet` into `(variant, speed)`.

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
MAX_POINTS = 200       # decimated chart points per class
MILESTONES = [1200, 1500, 1800, 2000, 2200]
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)

CLASSES = ["bullet", "blitz", "rapid", "daily", "-"]

def r1(x):
    return round(x, 1)
```

### `get_json`, `fmt_date` and `speed_of`

The GET wrappers centralise the User-Agent chess.com requires; `fmt_date`
renders epoch seconds; `speed_of` buckets `base+increment` — though the
archive's own `time_class` field is preferred where present, with `speed_of` as
the fallback.

```python
def get_json_opt(url):
    try:
        req = Request(url, headers={"User-Agent": "chess-journey-notebook/0.1"})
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

### `split_class`

Stats keys look like `chess_bullet` or `chess960_daily` — variant prefix + speed
suffix. `split_class` returns `(variant, speed)` so the current-ratings map only
keeps standard `chess_*` sections.

```python
def split_class(key):
    for suffix in ["_daily", "_rapid", "_blitz", "_bullet", "_standard"]:
        if key.endswith(suffix):
            return key[: -len(suffix)], suffix[1:]
    return key, "-"
```

## Fetch the profile and archive list

`GET /player/{user}` resolves the canonical username; `GET /player/{user}/stats`
supplies the _current_ per-class ratings to anchor the journey's end point;
`GET /player/{user}/games/archives` lists the monthly archives.

```python
profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username") or USER
print(f"Player: {canonical} ({profile.get('name', '')})")

stats = get_json(f"{BASE}/player/{canonical}/stats")
current_ratings = {}
for k, sec in stats.items():
    rating = ((sec.get("last") or {}).get("rating")) or 0
    if not rating:
        continue
    variant, speed = split_class(k)
    if variant == "chess":
        current_ratings[speed] = rating
print(f"Current ratings: {current_ratings}")

arch_resp = get_json(f"{BASE}/player/{canonical}/games/archives")
archives = sorted(arch_resp.get("archives") or [])
print(f"Archives to scan: {len(archives)}")
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Current ratings: {'daily': 1273, 'rapid': 2006, 'bullet': 2126, 'blitz': 2046}
Archives to scan: 55
```

## Scan archives into rating points

`scan_archive` keeps `(end_time, time_class, rating)` for games involving `USER`
where `rating` is present — unrated games contribute nothing to a rating series.
The class comes from the game's own `time_class` field, falling back to
`speed_of(time_control)`. `ThreadPoolExecutor` fetches archives in parallel;
points are sorted by time and grouped per class.

```python
def class_of(g):
    tc = g.get("time_class") or ""
    if tc in ("bullet", "blitz", "rapid", "daily"):
        return tc
    return speed_of(g.get("time_control") or "")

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
        me = white if wuser else black
        rating = me.get("rating") or 0
        if rating > 0:
            found.append({
                "ts": g.get("end_time") or 0,
                "class": class_of(g),
                "rating": rating,
            })
    return found
```

## Group points per time class

Collect all points, sort by time (stable on `(ts, rating)` so same-second games
keep deterministic order), and split into per-class series. The full
`(ts, rating)` sequence is retained for peak/trough analysis — collapsing to
changes only would lose the drawdown path.

```python
user_lower = canonical.lower()
points = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(lambda u: scan_archive(u, user_lower), archives):
        points.extend(chunk)
points.sort(key=lambda p: (p["ts"], p["rating"]))
print(f"Rating points: {len(points):,}")

series = defaultdict(list)
for p in points:
    series[p["class"]].append(p)
for cls in CLASSES:
    print(f"  {cls}: {len(series.get(cls, []))} points")
```

```text
Rating points: 40,974
  bullet: 33427 points
  blitz: 6652 points
  rapid: 825 points
  daily: 70 points
  -: 0 points
```

## Per-class journey stats

For each time class compute: games with ratings, first/last rating and dates,
peak rating and its date, the maximum drawdown (highest peak before the lowest
subsequent trough), average absolute per-game swing, biggest single-game
gain/loss, and milestone first-crossings.

```python
def class_stats(cls, pts, current):
    if not pts:
        return None
    first, last = pts[0], pts[-1]

    # peak + running drawdown: track highest rating seen; whenever the
    # series dips below it, the drawdown is peak - current low.
    peak = first["rating"]
    peak_ts = first["ts"]
    max_dd = 0
    dd_from = dd_to = first["rating"]
    dd_peak_ts = dd_trough_ts = first["ts"]
    for p in pts:
        if p["rating"] > peak:
            peak = p["rating"]
            peak_ts = p["ts"]
        dd = peak - p["rating"]
        if dd > max_dd:
            max_dd = dd
            dd_from, dd_to = peak, p["rating"]
            dd_peak_ts, dd_trough_ts = peak_ts, p["ts"]

    overall_peak = max(p["rating"] for p in pts)
    peak_date = min(p["ts"] for p in pts if p["rating"] == overall_peak)

    # deltas between consecutive points
    deltas = []
    best_gain = (0, 0)
    worst_loss = (0, 0)
    for a, b in zip(pts, pts[1:]):
        d = b["rating"] - a["rating"]
        deltas.append(abs(d))
        if d > best_gain[0]:
            best_gain = (d, b["ts"])
        if -d > worst_loss[0]:
            worst_loss = (-d, b["ts"])
    avg_abs = sum(deltas) / len(deltas) if deltas else 0.0

    # milestones: first ts where rating >= threshold
    milestones = []
    for m in MILESTONES:
        hit = next((p for p in pts if p["rating"] >= m), None)
        if hit:
            milestones.append((m, fmt_date(hit["ts"])))

    return {
        "class": cls,
        "points": len(pts),
        "first_rating": first["rating"],
        "first_date": fmt_date(first["ts"]),
        "last_rating": last["rating"],
        "last_date": fmt_date(last["ts"]),
        "peak_rating": overall_peak,
        "peak_date": fmt_date(peak_date),
        "max_drawdown": max_dd,
        "drawdown_from": dd_from,
        "drawdown_to": dd_to,
        "drawdown_peak_date": fmt_date(dd_peak_ts),
        "drawdown_trough_date": fmt_date(dd_trough_ts),
        "avg_abs_delta": r1(avg_abs),
        "best_gain": best_gain[0],
        "best_gain_date": fmt_date(best_gain[1]),
        "worst_loss": worst_loss[0],
        "worst_loss_date": fmt_date(worst_loss[1]),
        "milestones": milestones,
        "current_rating": current,
        "current_vs_peak": current - overall_peak,
    }

all_stats = [s for cls in CLASSES
             if (s := class_stats(cls, series.get(cls, []),
                                  current_ratings.get(cls, 0)))]
all_stats.sort(key=lambda s: s["points"], reverse=True)
print(f"Classes with data: {len(all_stats)}")
for s in all_stats:
    print(f"  {s['class']}: {s['points']} pts, peak {s['peak_rating']}, last {s['last_rating']}")
```

```text
Classes with data: 4
  bullet: 33427 pts, peak 2336, last 2126
  blitz: 6652 pts, peak 2201, last 2046
  rapid: 825 pts, peak 2071, last 2006
  daily: 70 pts, peak 1309, last 1273
```

## Journey table

`journey_table` serialises each class's stats — the payload a mini-app would
chart: peak/trough/drawdown fields, volatility, gains and losses, milestones,
and the current-vs-peak gap.

```python
journey_table = []
for s in all_stats:
    journey_table.append({
        "class": s["class"],
        "points": s["points"],
        "first_rating": s["first_rating"],
        "first_date": s["first_date"],
        "last_rating": s["last_rating"],
        "last_date": s["last_date"],
        "peak_rating": s["peak_rating"],
        "peak_date": s["peak_date"],
        "max_drawdown": s["max_drawdown"],
        "drawdown": {
            "from": s["drawdown_from"],
            "to": s["drawdown_to"],
            "peak_date": s["drawdown_peak_date"],
            "trough_date": s["drawdown_trough_date"],
        },
        "avg_abs_delta": s["avg_abs_delta"],
        "best_gain": s["best_gain"],
        "best_gain_date": s["best_gain_date"],
        "worst_loss": s["worst_loss"],
        "worst_loss_date": s["worst_loss_date"],
        "milestones": [{"rating": m, "date": d} for m, d in s["milestones"]],
        "current_rating": s["current_rating"],
        "current_vs_peak": s["current_vs_peak"],
    })
print(json.dumps(journey_table, indent=2))
```

```text
[
  {
    "class": "bullet",
    "points": 33427,
    "first_rating": 524,
    "first_date": "2021-10-13",
    "last_rating": 2126,
    "last_date": "2026-12-02",
    "peak_rating": 2336,
    "peak_date": "2026-10-03",
    "max_drawdown": 375,
    "drawdown": {
      "from": 2336,
      "to": 1961,
      "peak_date": "2026-10-03",
      "trough_date": "2026-10-22"
    },
    "avg_abs_delta": 7.4,
    "best_gain": 312,
    "best_gain_date": "2022-08-25",
    "worst_loss": 303,
    "worst_loss_date": "2022-08-24",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-13"
      },
      {
        "rating": 1500,
        "date": "2021-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-04"
      },
      {
        "rating": 2000,
        "date": "2024-01-23"
      },
      {
        "rating": 2200,
        "date": "2026-02-12"
      }
    ],
    "current_rating": 2126,
    "current_vs_peak": -210
  },
  {
    "class": "blitz",
    "points": 6652,
    "first_rating": 553,
    "first_date": "2021-10-14",
    "last_rating": 2046,
    "last_date": "2026-10-12",
    "peak_rating": 2201,
    "peak_date": "2025-12-31",
    "max_drawdown": 557,
    "drawdown": {
      "from": 2116,
      "to": 1559,
      "peak_date": "2025-02-26",
      "trough_date": "2025-03-19"
    },
    "avg_abs_delta": 8.2,
    "best_gain": 547,
    "best_gain_date": "2025-03-19",
    "worst_loss": 538,
    "worst_loss_date": "2025-03-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2021-10-14"
      },
      {
        "rating": 1500,
        "date": "2021-10-14"
      },
      {
        "rating": 1800,
        "date": "2022-09-12"
      },
      {
        "rating": 2000,
        "date": "2023-04-14"
      },
      {
        "rating": 2200,
        "date": "2025-12-31"
      }
    ],
    "current_rating": 2046,
    "current_vs_peak": -155
  },
  {
    "class": "rapid",
    "points": 825,
    "first_rating": 577,
    "first_date": "2021-10-18",
    "last_rating": 2006,
    "last_date": "2026-11-01",
    "peak_rating": 2071,
    "peak_date": "2025-05-19",
    "max_drawdown": 125,
    "drawdown": {
      "from": 1909,
      "to": 1784,
      "peak_date": "2023-03-20",
      "trough_date": "2023-03-26"
    },
    "avg_abs_delta": 8.6,
    "best_gain": 112,
    "best_gain_date": "2021-10-18",
    "worst_loss": 75,
    "worst_loss_date": "2021-10-18",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-06"
      },
      {
        "rating": 1500,
        "date": "2022-10-21"
      },
      {
        "rating": 1800,
        "date": "2023-03-18"
      },
      {
        "rating": 2000,
        "date": "2025-02-07"
      }
    ],
    "current_rating": 2006,
    "current_vs_peak": -65
  },
  {
    "class": "daily",
    "points": 70,
    "first_rating": 400,
    "first_date": "2022-01-02",
    "last_rating": 1273,
    "last_date": "2023-07-31",
    "peak_rating": 1309,
    "peak_date": "2023-03-10",
    "max_drawdown": 636,
    "drawdown": {
      "from": 1309,
      "to": 673,
      "peak_date": "2023-03-10",
      "trough_date": "2023-05-06"
    },
    "avg_abs_delta": 61.7,
    "best_gain": 599,
    "best_gain_date": "2023-04-05",
    "worst_loss": 599,
    "worst_loss_date": "2023-04-03",
    "milestones": [
      {
        "rating": 1200,
        "date": "2022-01-20"
      }
    ],
    "current_rating": 1273,
    "current_vs_peak": -36
  }
]
```

## Cross-class summary

`summary` picks the headline numbers: highest peak across classes, the deepest
drawdown, the most volatile class, total rated games, and the milestone board
(first crossing per threshold across all classes).

```python
highest_peak = max(all_stats, key=lambda s: s["peak_rating"], default=None)
deepest_dd = max(all_stats, key=lambda s: s["max_drawdown"], default=None)
most_volatile = max(all_stats, key=lambda s: s["avg_abs_delta"], default=None)
total_points = sum(s["points"] for s in all_stats)

milestone_board = []
for m in MILESTONES:
    first = None
    for s in all_stats:
        for mr, d in s["milestones"]:
            if mr == m and (first is None or d < first[1]):
                first = (s["class"], d)
    milestone_board.append({
        "rating": m,
        "first_class": first[0] if first else None,
        "first_date": first[1] if first else None,
    })

summary = {
    "player": canonical,
    "classes": len(all_stats),
    "rated_points": total_points,
    "highest_peak": ({"class": highest_peak["class"],
                      "rating": highest_peak["peak_rating"],
                      "date": highest_peak["peak_date"]}
                     if highest_peak else None),
    "deepest_drawdown": ({"class": deepest_dd["class"],
                          "points": deepest_dd["max_drawdown"],
                          "from": deepest_dd["drawdown_from"],
                          "to": deepest_dd["drawdown_to"]}
                         if deepest_dd else None),
    "most_volatile": ({"class": most_volatile["class"],
                       "avg_abs_delta": most_volatile["avg_abs_delta"]}
                      if most_volatile else None),
    "milestones": milestone_board,
    "generated": iso_now(),
}
print(json.dumps(summary, indent=2))
```

```text
{
  "player": "redeyesdarknessmetaldrago",
  "classes": 4,
  "rated_points": 40974,
  "highest_peak": {
    "class": "bullet",
    "rating": 2336,
    "date": "2026-10-03"
  },
  "deepest_drawdown": {
    "class": "daily",
    "points": 636,
    "from": 1309,
    "to": 673
  },
  "most_volatile": {
    "class": "daily",
    "avg_abs_delta": 61.7
  },
  "milestones": [
    {
      "rating": 1200,
      "first_class": "bullet",
      "first_date": "2021-10-13"
    },
    {
      "rating": 1500,
      "first_class": "blitz",
      "first_date": "2021-10-14"
    },
    {
      "rating": 1800,
      "first_class": "blitz",
      "first_date": "2022-09-12"
    },
    {
      "rating": 2000,
      "first_class": "blitz",
      "first_date": "2023-04-14"
    },
    {
      "rating": 2200,
      "first_class": "blitz",
      "first_date": "2025-12-31"
    }
  ],
  "generated": "2026-12-03T01:05:37+00:00"
}
```

## Rating series for charting

`series_out` downsamples each class's `(ts, rating)` series to at most
`MAX_POINTS` evenly-spaced points — enough to draw a sparkline without shipping
hundreds of thousands of rows. Full series stay in memory for the stats above;
only the decimated version hits the payload.

```python
series_out = {}
for cls in CLASSES:
    pts = series.get(cls, [])
    if not pts:
        continue
    step = max(1, len(pts) // MAX_POINTS)
    rows = [{"t": p["ts"], "rating": p["rating"]}
            for i, p in enumerate(pts) if i % step == 0 or i == len(pts) - 1]
    series_out[cls] = rows
print(f"Series classes: {len(series_out)}")
```

```text
Series classes: 4
```

## Write the payloads

Two JSON files under `data/`: `{user}_journey.json` is the full report —
per-class stats table, cross-class summary, decimated rating series and the
milestone board — while `{user}_journey_summary.json` is the slim aggregate a
static mini-app would consume.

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
    "summary": summary,
    "journey": journey_table,
    "series": series_out,
    "current_ratings": current_ratings,
    "archives_scanned": len(archives),
}

out = DATA_DIR / f"{slug}_journey.json"
out.write_text(json.dumps(payload, indent=2) + "\n")
print(out)

slim = {
    "player": canonical,
    "summary": payload["summary"],
    "journey": payload["journey"],
}
out2 = DATA_DIR / f"{slug}_journey_summary.json"
out2.write_text(json.dumps(slim, indent=2) + "\n")
print(out2)
```

```text
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_journey.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_journey_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown tables (via `pandas` `to_markdown`, which
needs `tabulate`), so the exported post shows the numbers as real tables.

```python
print(f"{canonical}: {total_points:,} rated points across {len(all_stats)} classes")
for s in all_stats:
    print(f"  {s['class']}: peak {s['peak_rating']} ({s['peak_date']}), "
          f"now {s['current_rating']}, {s['current_vs_peak']} below peak, "
          f"max DD {s['max_drawdown']}")


# --- Markdown recap (rendered as tables in the exported post) ---
import pandas as pd

def _pct(x):
    return f"{x * 100:.1f}%" if x is not None else "-"

print(f"\n### {canonical} — Journey\n")
if journey_table:
    jt = pd.DataFrame([
        {"Class": r["class"], "Points": r["points"],
         "First": f"{r['first_rating']} ({r['first_date']})",
         "Last": f"{r['last_rating']} ({r['last_date']})",
         "Peak": f"{r['peak_rating']} ({r['peak_date']})",
         "Max DD": r["max_drawdown"],
         "Current": r["current_rating"],
         "vs peak": f"{r['current_vs_peak']:+d}"}
        for r in journey_table])
    print(jt.to_markdown(index=False))

if milestone_board:
    mb = pd.DataFrame(milestone_board).rename(columns={
        "rating": "Rating", "first_class": "First class",
        "first_date": "Reached"})
    print("\n### Milestones\n")
    print(mb.to_markdown(index=False))
```

```text
redeyesdarknessmetaldrago: 40,974 rated points across 4 classes
  bullet: peak 2336 (2026-10-03), now 2126, -210 below peak, max DD 375
  blitz: peak 2201 (2025-12-31), now 2046, -155 below peak, max DD 557
  rapid: peak 2071 (2025-05-19), now 2006, -65 below peak, max DD 125
  daily: peak 1309 (2023-03-10), now 1273, -36 below peak, max DD 636

### redeyesdarknessmetaldrago — Journey

| Class   |   Points | First            | Last              | Peak              |   Max DD |   Current |   vs peak |
|:--------|---------:|:-----------------|:------------------|:------------------|---------:|----------:|----------:|
| bullet  |    33427 | 524 (2021-10-13) | 2126 (2026-12-02) | 2336 (2026-10-03) |      375 |      2126 |      -210 |
| blitz   |     6652 | 553 (2021-10-14) | 2046 (2026-10-12) | 2201 (2025-12-31) |      557 |      2046 |      -155 |
| rapid   |      825 | 577 (2021-10-18) | 2006 (2026-11-01) | 2071 (2025-05-19) |      125 |      2006 |       -65 |
| daily   |       70 | 400 (2022-01-02) | 1273 (2023-07-31) | 1309 (2023-03-10) |      636 |      1273 |       -36 |

### Milestones

|   Rating | First class   | Reached    |
|---------:|:--------------|:-----------|
|     1200 | bullet        | 2021-10-13 |
|     1500 | blitz         | 2021-10-14 |
|     1800 | blitz         | 2022-09-12 |
|     2000 | blitz         | 2023-04-14 |
|     2200 | blitz         | 2025-12-31 |
```

## How it works

- `GET /player/{user}/stats` gives current per-class ratings;
  `GET /player/{user}/games/archives` + parallel JSON scans yield every game's
  post-game `rating` snapshot.
- Points are grouped by `time_class` (fallback `speed_of`), sorted by
  `end_time`, and per-class stats computed: peak, running-peak drawdown, deltas,
  milestones.
- Series are decimated to ≤200 points per class for the payload.
- Payloads: `data/<user>_journey.json` (full report) and
  `data/<user>_journey_summary.json` (aggregates only).

Honest gaps: only rated games carry rating snapshots — casual games leave gaps;
same-day ordering uses `(ts, rating)` sort, so intra-day path is approximate;
the drawdown metric measures peak→trough across the _whole_ series, not
consecutive-game swings.
