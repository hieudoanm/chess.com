---
title: 'chess.com Arenas (Python Version)'
description:
  'A Chess.com Arena history — placements, points, formats and time controls
  across every finished tournament, computed from the public API.'
author: 'hieudoan'
date: '2026-12-01'
order: 5
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'arenas']
---

# chess.com Arenas

Chess.com's Arena is its flagship tournament format — daily, weekly and custom
Swiss-style events that run for days and eliminate players round by round. This
notebook rebuilds a player's complete Arena history from the public chess.com
API:

- **Tourney log** — every finished, in-progress and registered Arena with wins,
  draws, losses, points and final placement.
- **Placement analysis** — podium finishes, top-10% rate, median placement and
  placement percentiles against the field size.
- **Format breakdown** — performance by tournament type (round robin, swiss,
  arena) and time control pulled from each tournament's settings.
- **Timeline** — Arena activity per year and the biggest fields played.
- **Elimination profile** — how far players typically get before being knocked
  out (`status` on the finished list).

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: the public API exposes no per-round game list inside a tournament —
`players` only carries `username` and `status` — so this notebook analyses
results and metadata, not the games themselves. Ratings inside Arenas are not
published per round either; `points_awarded` is the only performance signal
besides placement.

## Setup

Imports and shared configuration. `USER` is the Chess.com username to analyse;
`BASE` is the public API root; `MAX_WORKERS` bounds the parallel detail fetches;
`TOP_PCT` tunes the "top 10%" placement bucket; `DATA_DIR` is where payloads are
written.

The helpers mirror the other chess.com notebooks: `get_json_opt`/ `get_json` are
the GET wrappers, `fmt_date` renders epoch seconds as `YYYY-MM-DD`, `r1`/`r4`
round via Python's banker's `round`, and `slug_of` extracts the last URL path
segment.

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
TOP_PCT = 0.10   # placement percentile counted as "top 10%"
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)
```

### `get_json`

Thin GET wrapper — centralises the User-Agent header chess.com requires and the
JSON decoding. `get_json_opt` returns `None` on HTTP or decode failure so
per-tournament detail fetches can skip gracefully instead of aborting the
notebook.

```python
def get_json_opt(url):
    try:
        req = Request(url, headers={"User-Agent": "chess-arenas-notebook/0.1"})
        with urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    except Exception:
        return None

def get_json(url):
    data = get_json_opt(url)
    if data is None:
        raise RuntimeError(f"get_json failed: {url}")
    return data
```

### `fmt_date` and `slug_of`

`fmt_date` renders epoch seconds as `YYYY-MM-DD` — used for tournament
`finish_time` values pulled from the detail endpoint. `slug_of` extracts the
tournament slug (the last path segment) from either the `@id` or `url` field.

```python
def fmt_date(seconds):
    if not seconds:
        return ""
    return datetime.fromtimestamp(int(seconds), tz=timezone.utc).strftime("%Y-%m-%d")

def slug_of(url):
    return (url or "").rstrip("/").rsplit("/", 1)[-1]

def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+00:00")
```

## Fetch the tournament lists

`GET /player/{user}/tournaments` returns three arrays — `finished`,
`in_progress` and `registered` — each entry carrying the player's own
`wins`/`losses`/`draws`, `points_awarded`, `placement` and `total_players` for
finished events. The canonical username comes from `GET /player/{user}` first,
since the API redirects mixed-case names.

```python
profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username") or USER
print(f"Player: {canonical} ({profile.get('name', '')})")

resp = get_json(f"{BASE}/player/{canonical}/tournaments")

def parse_list(arr, section):
    out = []
    for t in arr or []:
        api_id = t.get("@id") or ""
        page_url = t.get("url") or ""
        src = api_id if "/tournament/" in api_id else page_url
        status = t.get("status") or section
        out.append({
            "slug": slug_of(src),
            "section": section,
            "status": status,
            "wins": t.get("wins") or 0,
            "draws": t.get("draws") or 0,
            "losses": t.get("losses") or 0,
            "points": t.get("points_awarded") or 0,
            "placement": t.get("placement"),
            "total_players": t.get("total_players"),
            "url": page_url,
        })
    return out

tourneys = []
for section in ["finished", "in_progress", "registered"]:
    lst = parse_list(resp.get(section), section)
    print(f"{section}: {len(lst)}")
    tourneys.extend(lst)
print(f"Total tournaments: {len(tourneys)}")
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
finished: 21
in_progress: 0
registered: 0
Total tournaments: 21
```

## Fetch tournament details

The list endpoint is metadata-only. `GET /tournament/{slug}` adds the settings
that make the analysis interesting: tournament `type` (`round_robin`, `swiss`,
`arena`, ...), `time_class` and `time_control`, `registered_user_count`,
`total_rounds`, `creator` and `finish_time`.

All finished tournaments are fetched in parallel — for an active player this is
a few dozen requests, well inside the API's tolerance. Failed detail fetches
degrade gracefully: the record keeps its list data with `detail: None`.

```python
def fetch_detail(slug):
    d = get_json_opt(f"{BASE}/tournament/{slug}")
    if d is None:
        return None
    settings = d.get("settings") or {}
    ft = d.get("finish_time") or 0
    return {
        "name": d.get("name") or slug,
        "creator": d.get("creator") or "",
        "type": settings.get("type") or "",
        "time_class": settings.get("time_class") or "",
        "time_control": settings.get("time_control") or "",
        "registered": settings.get("registered_user_count") or 0,
        "total_rounds": settings.get("total_rounds") or 0,
        "finish_date": fmt_date(ft),
        "year": int(datetime.fromtimestamp(int(ft), tz=timezone.utc).year) if ft else 0,
    }

finished_slugs = [t["slug"] for t in tourneys if t["section"] == "finished"]
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    details = list(ex.map(fetch_detail, finished_slugs))
print(f"Details fetched: {sum(1 for d in details if d)}")

# Pair each tournament with its detail (finished only, list order kept).
rows = []
di = 0
for t in tourneys:
    if t["section"] == "finished":
        rows.append({"t": t, "d": details[di]})
        di += 1
    else:
        rows.append({"t": t, "d": None})

def score_pct(t):
    decisive = t["wins"] + t["draws"] + t["losses"]
    return (t["wins"] + 0.5 * t["draws"]) / decisive if decisive else 0.0

def placement_pct(t):
    p, n = t["placement"], t["total_players"]
    return p / n if p and n else None

finished = [r for r in rows if r["t"]["section"] == "finished"]
print(f"Finished with details: {sum(1 for r in finished if r['d'])}")
print(f"Finished without details: {sum(1 for r in finished if not r['d'])}")
```

```text
Details fetched: 20
Finished with details: 20
Finished without details: 1
```

## Headline stats

`summary` is the small payload a mini-app would render first: counts by section,
total points, W/D/L across all finished Arenas, podium finishes, top-10% rate,
median placement percentile, best placement ever, and the record split by time
class.

```python
totals = {
    "games": 0, "wins": 0, "draws": 0, "losses": 0, "points": 0,
    "podium": 0, "top_pct": 0, "pct_sum": 0.0, "pct_n": 0,
    "best_placement": None, "best_name": "",
}
for r in finished:
    t = r["t"]
    totals["games"] += 1
    totals["wins"] += t["wins"]
    totals["draws"] += t["draws"]
    totals["losses"] += t["losses"]
    totals["points"] += t["points"]
    p = t["placement"]
    if p:
        if p <= 3:
            totals["podium"] += 1
        if totals["best_placement"] is None or p < totals["best_placement"]:
            totals["best_placement"] = p
            totals["best_name"] = (r["d"] or {}).get("name") or t["slug"]
    pp = placement_pct(t)
    if pp is not None:
        totals["pct_sum"] += pp
        totals["pct_n"] += 1
        if pp <= TOP_PCT:
            totals["top_pct"] += 1

summary = {
    "player": canonical,
    "counts": {
        "finished": len(finished),
        "in_progress": sum(1 for r in rows if r["t"]["section"] == "in_progress"),
        "registered": sum(1 for r in rows if r["t"]["section"] == "registered"),
    },
    "totals": {
        "wins": totals["wins"],
        "draws": totals["draws"],
        "losses": totals["losses"],
        "points": totals["points"],
        "podium": totals["podium"],
        "top_pct": totals["top_pct"],
        "pct_games": totals["pct_n"],
        "avg_placement_pct": round(totals["pct_sum"] / totals["pct_n"], 4) if totals["pct_n"] else 0.0,
        "best_placement": totals["best_placement"],
        "best_name": totals["best_name"],
    },
    "generated": iso_now(),
}
print(json.dumps(summary, indent=2))
```

```text
{
  "player": "redeyesdarknessmetaldrago",
  "counts": {
    "finished": 21,
    "in_progress": 0,
    "registered": 0
  },
  "totals": {
    "wins": 69,
    "draws": 9,
    "losses": 57,
    "points": 98,
    "podium": 4,
    "top_pct": 7,
    "pct_games": 21,
    "avg_placement_pct": 0.2348,
    "best_placement": 1,
    "best_name": "GI\u1ea2I GIAO L\u01afU CLUB"
  },
  "generated": "2026-12-03T01:03:16+00:00"
}
```

## Placement distribution

Bucket finished Arenas by placement band — champion, podium, top-10%,
top-quartile, and the rest — plus the median placement percentile. The
percentile view matters because Arena fields range from ~20 players in a club
event to 30,000+ in a Daily Chess Championship.

```python
bands = defaultdict(int)
pcts = []
for r in finished:
    t = r["t"]
    p = t["placement"]
    if p == 1:
        band = "champion"
    elif p is not None and p <= 3:
        band = "podium"
    elif p is not None:
        pp = placement_pct(t)
        band = "top_10pct" if pp is not None and pp <= TOP_PCT else                "top_quarter" if pp is not None and pp <= 0.25 else "rest"
    else:
        band = "no_placement"
    bands[band] += 1
    pp = placement_pct(t)
    if pp is not None:
        pcts.append(pp)
pcts.sort()
median_pct = pcts[len(pcts) // 2] if pcts else 0.0
band_order = ["champion", "podium", "top_10pct", "top_quarter", "rest", "no_placement"]
placement = {
    "bands": {k: bands.get(k, 0) for k in band_order},
    "median_pct": round(median_pct, 4),
    "with_placement": len(pcts),
}
print(json.dumps(placement, indent=2))
```

```text
{
  "bands": {
    "champion": 1,
    "podium": 3,
    "top_10pct": 3,
    "top_quarter": 8,
    "rest": 6,
    "no_placement": 0
  },
  "median_pct": 0.1522,
  "with_placement": 21
}
```

## By time class and format

Two breakdowns: `by_time_class` groups finished Arenas by the settings
`time_class` (daily/rapid/blitz/bullet) and `by_type` groups by the settings
`type` (`round_robin`, `swiss`, `arena`, ...). Each bucket carries count, W/D/L,
points and average placement percentile so formats can be compared
like-for-like. `by_status` counts the finished entries' elimination statuses.

```python
def new_bucket():
    return {"arenas": 0, "wins": 0, "draws": 0, "losses": 0, "points": 0,
            "pct_sum": 0.0, "pct_n": 0}

def bucket_add(b, r):
    t = r["t"]
    b["arenas"] += 1
    b["wins"] += t["wins"]
    b["draws"] += t["draws"]
    b["losses"] += t["losses"]
    b["points"] += t["points"]
    pp = placement_pct(t)
    if pp is not None:
        b["pct_sum"] += pp
        b["pct_n"] += 1

def bucket_json(b):
    return {
        "arenas": b["arenas"],
        "wins": b["wins"], "draws": b["draws"], "losses": b["losses"],
        "points": b["points"],
        "avg_placement_pct": round(b["pct_sum"] / b["pct_n"], 4) if b["pct_n"] else 0.0,
    }

by_tc, by_type, by_status = {}, {}, defaultdict(int)
for r in finished:
    d = r["d"] or {}
    tc = d.get("time_class") or "unknown"
    ty = d.get("type") or "unknown"
    by_tc.setdefault(tc, new_bucket())
    bucket_add(by_tc[tc], r)
    by_type.setdefault(ty, new_bucket())
    bucket_add(by_type[ty], r)
    by_status[r["t"]["status"]] += 1

breakdowns = {
    "by_time_class": {k: bucket_json(by_tc[k]) for k in sorted(by_tc)},
    "by_type": {k: bucket_json(by_type[k]) for k in sorted(by_type)},
    "by_status": dict(by_status),
}
print(json.dumps(breakdowns, indent=2))
```

```text
{
  "by_time_class": {
    "blitz": {
      "arenas": 9,
      "wins": 26,
      "draws": 4,
      "losses": 18,
      "points": 0,
      "avg_placement_pct": 0.2412
    },
    "bullet": {
      "arenas": 10,
      "wins": 27,
      "draws": 2,
      "losses": 32,
      "points": 0,
      "avg_placement_pct": 0.2709
    },
    "daily": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_type": {
    "round_robin": {
      "arenas": 1,
      "wins": 1,
      "draws": 0,
      "losses": 3,
      "points": 19,
      "avg_placement_pct": 0.048
    },
    "swiss": {
      "arenas": 19,
      "wins": 53,
      "draws": 6,
      "losses": 50,
      "points": 0,
      "avg_placement_pct": 0.2569
    },
    "unknown": {
      "arenas": 1,
      "wins": 15,
      "draws": 3,
      "losses": 4,
      "points": 79,
      "avg_placement_pct": 0.0033
    }
  },
  "by_status": {
    "eliminated": 2,
    "registered": 14,
    "withdrew": 4,
    "winner": 1
  }
}
```

## Timeline and biggest fields

`by_year` counts finished Arenas per calendar year (from each tournament's
`finish_time`). `biggest` ranks the ten largest fields by `total_players` — the
Daily Chess Championships and major community events — with the player's
placement in each.

```python
by_year = defaultdict(int)
for r in finished:
    by_year[(r["d"] or {}).get("year") or 0] += 1

biggest = sorted(
    finished,
    key=lambda r: r["t"]["total_players"] or (r["d"] or {}).get("registered") or 0,
    reverse=True,
)[:10]

timeline = {
    "by_year": {str(y): by_year[y] for y in sorted(by_year)},
    "biggest": [{
        "name": (r["d"] or {}).get("name") or r["t"]["slug"],
        "slug": r["t"]["slug"],
        "total_players": r["t"]["total_players"],
        "registered": (r["d"] or {}).get("registered") or 0,
        "placement": r["t"]["placement"],
        "points": r["t"]["points"],
        "finish_date": (r["d"] or {}).get("finish_date") or "",
    } for r in biggest],
}
print(json.dumps(timeline, indent=2))
```

```text
{
  "by_year": {
    "0": 1,
    "2021": 10,
    "2022": 8,
    "2023": 1,
    "2025": 1
  },
  "biggest": [
    {
      "name": "2022-chess-com-daily-chess-championship",
      "slug": "2022-chess-com-daily-chess-championship",
      "total_players": 33633,
      "registered": 0,
      "placement": 110,
      "points": 79,
      "finish_date": ""
    },
    {
      "name": "Discord Vi\u1ec7t Nam :)",
      "slug": "discord-viet-nam",
      "total_players": 250,
      "registered": 250,
      "placement": 12,
      "points": 19,
      "finish_date": "2023-08-16"
    },
    {
      "name": "3|0 Blitz",
      "slug": "30-blitz-5969941",
      "total_players": 144,
      "registered": 144,
      "placement": 2,
      "points": 0,
      "finish_date": "2025-10-03"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2840959",
      "total_players": 98,
      "registered": 98,
      "placement": 31,
      "points": 0,
      "finish_date": "2021-12-28"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865699",
      "total_players": 98,
      "registered": 98,
      "placement": 65,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2869249",
      "total_players": 92,
      "registered": 92,
      "placement": 14,
      "points": 0,
      "finish_date": "2022-01-12"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2865743",
      "total_players": 90,
      "registered": 90,
      "placement": 11,
      "points": 0,
      "finish_date": "2022-01-05"
    },
    {
      "name": "5|0 Blitz",
      "slug": "50-blitz-2839600",
      "total_players": 72,
      "registered": 72,
      "placement": 3,
      "points": 0,
      "finish_date": "2021-12-25"
    },
    {
      "name": "1|0 Bullet",
      "slug": "10-bullet-2840435",
      "total_players": 64,
      "registered": 64,
      "placement": 40,
      "points": 0,
      "finish_date": "2021-12-27"
    },
    {
      "name": "2|1 Bullet",
      "slug": "21-bullet-2839585",
      "total_players": 54,
      "registered": 54,
      "placement": 10,
      "points": 0,
      "finish_date": "2021-12-25"
    }
  ]
}
```

## In-progress and registered Arenas

`live` lists anything not yet finished — tournaments the player is currently in
or has signed up for — with whatever partial record the API publishes. These are
excluded from every aggregate above.

```python
live = [{
    "slug": r["t"]["slug"],
    "section": r["t"]["section"],
    "status": r["t"]["status"],
    "wins": r["t"]["wins"],
    "draws": r["t"]["draws"],
    "losses": r["t"]["losses"],
    "points": r["t"]["points"],
    "url": r["t"]["url"],
} for r in rows if r["t"]["section"] != "finished"]
print(f"Live/registered: {len(live)}")
```

```text
Live/registered: 0
```

## Write the payloads

Two JSON files under `data/`: `{user}_arenas.json` is the full report — every
tournament row joined with its detail settings, the headline summary, placement
bands, breakdowns and timeline — while `{user}_arenas_summary.json` is the slim
aggregate a static mini-app would consume.

```python
tournaments_json = []
for r in finished:
    t, d = r["t"], r["d"] or {}
    tournaments_json.append({
        "slug": t["slug"],
        "name": d.get("name") or t["slug"],
        "url": t["url"],
        "status": t["status"],
        "wins": t["wins"],
        "draws": t["draws"],
        "losses": t["losses"],
        "points": t["points"],
        "score_pct": round(score_pct(t) * 100.0, 1),
        "placement": t["placement"],
        "total_players": t["total_players"],
        "placement_pct": round(placement_pct(t), 4) if placement_pct(t) is not None else None,
        "type": d.get("type") or "",
        "time_class": d.get("time_class") or "",
        "time_control": d.get("time_control") or "",
        "registered": d.get("registered") or 0,
        "total_rounds": d.get("total_rounds") or 0,
        "creator": d.get("creator") or "",
        "finish_date": d.get("finish_date") or "",
        "year": d.get("year") or 0,
    })

player_json = {
    "username": canonical,
    "name": profile.get("name") or "",
    "country": profile.get("country") or "",
    "url": profile.get("url") or "",
}

payload = {
    "player": player_json,
    "summary": summary,
    "placement": placement,
    "breakdowns": breakdowns,
    "timeline": timeline,
    "tournaments": tournaments_json,
    "live": live,
}

slug = "".join(c for c in canonical.lower() if c.isalnum())
out = DATA_DIR / f"{slug}_arenas.json"
out.write_text(json.dumps(payload, indent=2) + "\n")
print(out)

slim = {
    "player": canonical,
    "summary": payload["summary"],
    "placement": payload["placement"],
    "breakdowns": payload["breakdowns"],
}
out2 = DATA_DIR / f"{slug}_arenas_summary.json"
out2.write_text(json.dumps(slim, indent=2) + "\n")
print(out2)
```

```text
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_arenas.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_arenas_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown tables (via `pandas` `to_markdown`, which
needs `tabulate`), so the exported post shows the numbers as real tables.

```python
print(f"{canonical}: {len(finished)} finished arenas, "
      f"{totals['points']:,} points, record "
      f"{totals['wins']:,}W-{totals['draws']:,}D-{totals['losses']:,}L")
print(f"Podium: {totals['podium']}, top-10%: {totals['top_pct']}, "
      f"median placement pct: {median_pct * 100:.1f}%")


# --- Markdown recap (rendered as tables in the exported post) ---
import pandas as pd

def _pct(x):
    return f"{x * 100:.1f}%" if x is not None else "-"

print(f"\n### {canonical} — Arenas\n")
headline = pd.DataFrame({
    "Metric": ["Finished arenas", "In progress", "Registered",
               "Points", "W / D / L", "Podium finishes",
               "Top-10% finishes", "Median placement", "Best placement"],
    "Value": [
        f"{len(finished):,}",
        f"{summary['counts']['in_progress']:,}",
        f"{summary['counts']['registered']:,}",
        f"{totals['points']:,}",
        f"{totals['wins']:,} / {totals['draws']:,} / {totals['losses']:,}",
        f"{totals['podium']:,}",
        f"{totals['top_pct']:,} of {totals['pct_n']:,}",
        f"{median_pct * 100:.1f}%",
        f"{totals['best_placement']} — {totals['best_name']}"
        if totals["best_placement"] else "-",
    ],
})
print(headline.to_markdown(index=False))

if breakdowns["by_time_class"]:
    tc = pd.DataFrame([
        {"Time class": k, "Arenas": v["arenas"], "W": v["wins"],
         "D": v["draws"], "L": v["losses"], "Points": v["points"],
         "Avg placement %": f"{v['avg_placement_pct'] * 100:.1f}%"}
        for k, v in breakdowns["by_time_class"].items()])
    print("\n### By time class\n")
    print(tc.to_markdown(index=False))

if timeline["biggest"]:
    big = pd.DataFrame([
        {"Arena": b["name"], "Players": b["total_players"],
         "Placement": b["placement"] or "-",
         "Points": b["points"], "Finished": b["finish_date"]}
        for b in timeline["biggest"]])
    print("\n### Biggest fields\n")
    print(big.to_markdown(index=False))
```

```text
redeyesdarknessmetaldrago: 21 finished arenas, 98 points, record 69W-9D-57L
Podium: 4, top-10%: 7, median placement pct: 15.2%

### redeyesdarknessmetaldrago — Arenas

| Metric           | Value                  |
|:-----------------|:-----------------------|
| Finished arenas  | 21                     |
| In progress      | 0                      |
| Registered       | 0                      |
| Points           | 98                     |
| W / D / L        | 69 / 9 / 57            |
| Podium finishes  | 4                      |
| Top-10% finishes | 7 of 21                |
| Median placement | 15.2%                  |
| Best placement   | 1 — GIẢI GIAO LƯU CLUB |

### By time class

| Time class   |   Arenas |   W |   D |   L |   Points | Avg placement %   |
|:-------------|---------:|----:|----:|----:|---------:|:------------------|
| blitz        |        9 |  26 |   4 |  18 |        0 | 24.1%             |
| bullet       |       10 |  27 |   2 |  32 |        0 | 27.1%             |
| daily        |        1 |   1 |   0 |   3 |       19 | 4.8%              |
| unknown      |        1 |  15 |   3 |   4 |       79 | 0.3%              |

### Biggest fields

| Arena                                   |   Players |   Placement |   Points | Finished   |
|:----------------------------------------|----------:|------------:|---------:|:-----------|
| 2022-chess-com-daily-chess-championship |     33633 |         110 |       79 |            |
| Discord Việt Nam :)                     |       250 |          12 |       19 | 2023-08-16 |
| 3|0 Blitz                               |       144 |           2 |        0 | 2025-10-03 |
| 5|0 Blitz                               |        98 |          31 |        0 | 2021-12-28 |
| 5|0 Blitz                               |        98 |          65 |        0 | 2022-01-05 |
| 2|1 Bullet                              |        92 |          14 |        0 | 2022-01-12 |
| 5|0 Blitz                               |        90 |          11 |        0 | 2022-01-05 |
| 5|0 Blitz                               |        72 |           3 |        0 | 2021-12-25 |
| 1|0 Bullet                              |        64 |          40 |        0 | 2021-12-27 |
| 2|1 Bullet                              |        54 |          10 |        0 | 2021-12-25 |
```

## How it works

- `GET /player/{user}` resolves the canonical lowercase username;
  `GET /player/{user}/tournaments` returns `finished`, `in_progress` and
  `registered` lists with the player's W/D/L, points, placement and field size
  per Arena.
- `GET /tournament/{slug}` (slug taken from each entry's `@id`) adds the
  settings: tournament `type`, `time_class`, `time_control`,
  `registered_user_count`, `total_rounds`, `creator` and `finish_time`.
- Placement percentiles (`placement / total_players`) normalise across field
  sizes; bands, breakdowns and the year timeline are pure aggregation over the
  joined rows.
- Payloads: `data/<user>_arenas.json` (full report) and
  `data/<user>_arenas_summary.json` (aggregates only).

Honest gaps: the API exposes no per-round games or per-round ratings inside an
Arena — `players` carries only `username` and `status` — so this notebook
analyses results and metadata, not the games. In-progress and registered Arenas
are listed but excluded from aggregates.
