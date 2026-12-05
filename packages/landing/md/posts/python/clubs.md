---
title: 'chess.com Clubs (Python Version)'
description: 'A Chess.com club portfolio — membership history, club sizes, activity and how each club's average rating compares to yours, from the public API.'
author: 'hieudoan'
date: '2026-12-01'
order: 6
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'clubs']
---

# chess.com Clubs

Chess.com Clubs are persistent communities — country groups, city clubs, themed
societies — with their own member counts, average ratings and activity feeds.
This notebook rebuilds a player's club portfolio from the public chess.com API:

- **Membership log** — every club joined, with join date and the club's current
  size, average daily rating and last-activity timestamp.
- **Club profiles** — `GET /club/{slug}` detail for each membership: member
  count, average daily rating, country, creation date, admins and visibility.
- **Size ranking** — the biggest clubs by `members_count`, and where the
  player's memberships sit in that distribution.
- **Activity check** — which clubs are alive (`last_activity`) versus dormant,
  and how recently each was joined.
- **Rating context** — each club's `average_daily_rating` compared to the
  player's own daily rating.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: the public API does not expose a club's member list or per-member
stats, so this notebook analyses club-level metadata only — no club standings,
no club games, no member overlap between clubs.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `MAX_WORKERS` bounds the parallel club detail fetches;
`RECENT_DAYS` defines "active" for the last-activity check; `DATA_DIR` is where
payloads are written.

Helpers match the other chess.com notebooks: `get_json_opt`/`get_json` are the
GET wrappers, `fmt_date` renders epoch seconds as `YYYY-MM-DD`, `slug_of`
extracts the last URL path segment, `now_ts`/`iso_now` handle the current time,
and `days_since` measures dormancy.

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
RECENT_DAYS = 90   # club last_activity within this = "active"
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)

def now_ts():
    return int(datetime.now(timezone.utc).timestamp())

def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+00:00")
```

### `get_json`

Thin GET wrapper — centralises the User-Agent header chess.com requires and the
JSON decoding. `get_json_opt` returns `None` on failure so a single dead club
link cannot abort the notebook.

```python
def get_json_opt(url):
    try:
        req = Request(url, headers={"User-Agent": "chess-clubs-notebook/0.1"})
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

### `fmt_date`, `slug_of` and `days_since`

`fmt_date` renders epoch seconds as `YYYY-MM-DD` for join/activity timestamps.
`slug_of` extracts the club slug — the last path segment — from either the `url`
or `@id` field, since the list endpoint returns chess.com page URLs while the
detail endpoint lives under `/pub/club/{slug}`. `days_since` measures club
dormancy in whole days.

```python
def fmt_date(seconds):
    if not seconds:
        return ""
    return datetime.fromtimestamp(int(seconds), tz=timezone.utc).strftime("%Y-%m-%d")

def slug_of(url):
    return (url or "").rstrip("/").rsplit("/", 1)[-1]

def days_since(ts, now):
    return -1 if not ts else (now - int(ts)) // 86400
```

## Fetch the membership list

`GET /player/{user}` resolves the canonical username, then
`GET /player/{user}/clubs` returns the `clubs` array — each entry has `name`,
`url`, `icon`, `joined` (epoch seconds) and `last_activity` as seen by the
player. The player's current daily rating is pulled from `/player/{user}/stats`
for the rating-context comparison later.

```python
profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username") or USER
print(f"Player: {canonical} ({profile.get('name', '')})")

stats = get_json(f"{BASE}/player/{canonical}/stats")
daily_rating = ((stats.get("chess_daily") or {}).get("last") or {}).get("rating") or 0
print(f"Daily rating: {daily_rating}")

resp = get_json(f"{BASE}/player/{canonical}/clubs")

memberships = []
for c in resp.get("clubs") or []:
    url = c.get("url") or ""
    joined = c.get("joined") or 0
    memberships.append({
        "slug": slug_of(url),
        "name": c.get("name") or "",
        "url": url,
        "icon": c.get("icon") or "",
        "joined": joined,
        "joined_date": fmt_date(joined),
    })
memberships.sort(key=lambda m: m["joined"], reverse=True)
print(f"Clubs: {len(memberships)}")
for m in memberships:
    print(f"  {m['name']} (joined {m['joined_date']})")
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Daily rating: 1273
Clubs: 5
  Chess.com Community (joined 2025-05-06)
  Chess.com Developer Community (joined 2023-01-19)
  RMIT Chess Club Vietnam (joined 2022-10-20)
  Rapid chess club (joined 2022-09-13)
  Vietnam Group (joined 2022-08-22)
```

## Fetch club details

`GET /club/{slug}` returns the public club profile: `club_id`, `members_count`,
`average_daily_rating`, `country` (a country API URL — the two-letter code is
its last segment), `created`, `last_activity`, `admin` usernames, `visibility`
and `description`. All memberships are fetched in parallel; failures degrade to
`None` and the row keeps only its list data.

```python
def fetch_club(slug):
    d = get_json_opt(f"{BASE}/club/{slug}")
    if d is None:
        return None
    created = d.get("created") or 0
    last_act = d.get("last_activity") or 0
    return {
        "club_id": d.get("club_id") or 0,
        "members_count": d.get("members_count") or 0,
        "avg_daily_rating": d.get("average_daily_rating") or 0,
        "country": slug_of(d.get("country") or "").upper(),
        "created_date": fmt_date(created),
        "last_activity": last_act,
        "last_activity_date": fmt_date(last_act),
        "admins": len(d.get("admin") or []),
        "visibility": d.get("visibility") or "",
        "description": d.get("description") or "",
    }

slugs = [m["slug"] for m in memberships]
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    details = list(ex.map(fetch_club, slugs))
print(f"Details fetched: {sum(1 for d in details if d)}")
```

```text
Details fetched: 5
```

## Join memberships with details

Each membership is paired with its club detail. `size_rank` is the club's
position when all memberships are sorted by `members_count` descending — rank 1
is the biggest club the player belongs to (clubs without detail sort last).
`days_since_activity` measures club dormancy against `now`.

```python
# Rank by member count (clubs without detail sort last).
order = sorted(range(len(memberships)),
               key=lambda i: (details[i] or {}).get("members_count") or 0,
               reverse=True)
rank_of = [0] * len(memberships)
for pos, idx in enumerate(order):
    rank_of[idx] = pos + 1

rows = [{"m": m, "d": details[i], "size_rank": rank_of[i]}
        for i, m in enumerate(memberships)]

now = now_ts()
print(f"Rows: {len(rows)}")
```

```text
Rows: 5
```

## Headline summary

`summary` is the small payload a mini-app would render: club count, active vs
dormant split (`RECENT_DAYS` window on the club's own `last_activity`), total
members across memberships, the largest club, and the player's daily rating for
context.

```python
total_members = 0
active = 0
biggest = None
for r in rows:
    d = r["d"]
    if d:
        total_members += d["members_count"]
        days = days_since(d["last_activity"], now)
        if 0 <= days <= RECENT_DAYS:
            active += 1
        if biggest is None or d["members_count"] > (biggest["d"] or {}).get("members_count", 0):
            biggest = r

summary = {
    "player": canonical,
    "daily_rating": daily_rating,
    "clubs": len(rows),
    "with_details": sum(1 for r in rows if r["d"]),
    "active": active,
    "dormant": sum(1 for r in rows if r["d"]) - active,
    "total_members": total_members,
    "largest": ({"name": biggest["m"]["name"],
                 "members": (biggest["d"] or {}).get("members_count", 0)}
                if biggest else None),
    "generated": iso_now(),
}
print(json.dumps(summary, indent=2))
```

```text
{
  "player": "redeyesdarknessmetaldrago",
  "daily_rating": 1273,
  "clubs": 5,
  "with_details": 5,
  "active": 2,
  "dormant": 3,
  "total_members": 254365,
  "largest": {
    "name": "Chess.com Community",
    "members": 207579
  },
  "generated": "2026-12-03T01:03:40+00:00"
}
```

## Club table

`clubs_table` is the per-club breakdown sorted by size rank: name, slug, member
count, size rank, club country, average daily rating (with the delta vs the
player's own daily rating), creation date, last activity and days since active,
admin count, visibility and join date.

```python
clubs_table = []
for r in rows:
    m, d = r["m"], r["d"] or {}
    members = d.get("members_count") or 0
    avg = d.get("avg_daily_rating") or 0
    clubs_table.append({
        "name": m["name"],
        "slug": m["slug"],
        "url": m["url"],
        "members": members,
        "size_rank": r["size_rank"],
        "country": d.get("country") or "",
        "avg_daily_rating": avg,
        "rating_delta": (daily_rating - avg) if avg and daily_rating else None,
        "created": d.get("created_date") or "",
        "last_activity": d.get("last_activity_date") or "",
        "days_since_activity": days_since(d.get("last_activity"), now) if r["d"] else -1,
        "admins": d.get("admins") or 0,
        "visibility": d.get("visibility") or "",
        "joined": m["joined_date"],
    })
print(json.dumps(clubs_table, indent=2))
```

```text
[
  {
    "name": "Chess.com Community",
    "slug": "chess-com-community",
    "url": "https://www.chess.com/club/chess-com-community",
    "members": 207579,
    "size_rank": 1,
    "country": "XX",
    "avg_daily_rating": 0,
    "rating_delta": null,
    "created": "2023-05-18",
    "last_activity": "2026-12-02",
    "days_since_activity": 0,
    "admins": 17,
    "visibility": "public",
    "joined": "2025-05-06"
  },
  {
    "name": "Chess.com Developer Community",
    "slug": "chess-com-developer-community",
    "url": "https://www.chess.com/club/chess-com-developer-community",
    "members": 23551,
    "size_rank": 2,
    "country": "XX",
    "avg_daily_rating": 867,
    "rating_delta": 406,
    "created": "2017-07-17",
    "last_activity": "2024-12-16",
    "days_since_activity": 716,
    "admins": 6,
    "visibility": "public",
    "joined": "2023-01-19"
  },
  {
    "name": "RMIT Chess Club Vietnam",
    "slug": "rmit-chess-club-vietnam",
    "url": "https://www.chess.com/club/rmit-chess-club-vietnam",
    "members": 23,
    "size_rank": 5,
    "country": "VN",
    "avg_daily_rating": 1044,
    "rating_delta": 229,
    "created": "2022-10-20",
    "last_activity": "2022-10-20",
    "days_since_activity": 1504,
    "admins": 1,
    "visibility": "private",
    "joined": "2022-10-20"
  },
  {
    "name": "Rapid chess club",
    "slug": "rapid-chess-club-1",
    "url": "https://www.chess.com/club/rapid-chess-club-1",
    "members": 167,
    "size_rank": 4,
    "country": "VN",
    "avg_daily_rating": 941,
    "rating_delta": 332,
    "created": "2022-03-28",
    "last_activity": "2023-09-25",
    "days_since_activity": 1164,
    "admins": 2,
    "visibility": "public",
    "joined": "2022-09-13"
  },
  {
    "name": "Vietnam Group",
    "slug": "vietnam-group",
    "url": "https://www.chess.com/club/vietnam-group",
    "members": 23045,
    "size_rank": 3,
    "country": "VN",
    "avg_daily_rating": 739,
    "rating_delta": 534,
    "created": "2009-01-06",
    "last_activity": "2026-10-22",
    "days_since_activity": 41,
    "admins": 5,
    "visibility": "public",
    "joined": "2022-08-22"
  }
]
```

## By country and activity

`by_country` counts memberships per club country (from the detail endpoint's
country URL). `activity_buckets` groups clubs by recency of `last_activity`:
active within `RECENT_DAYS`, quiet within a year, or dormant beyond that.

```python
by_country = defaultdict(int)
buckets = defaultdict(int)
for r in rows:
    d = r["d"]
    if d:
        by_country[d["country"] or "unknown"] += 1
        days = days_since(d["last_activity"], now)
        b = "active" if days <= RECENT_DAYS else "quiet" if days <= 365 else "dormant"
        buckets[b] += 1

breakdowns = {
    "by_country": {k: by_country[k] for k in sorted(by_country)},
    "activity": dict(buckets),
}
print(json.dumps(breakdowns, indent=2))
```

```text
{
  "by_country": {
    "VN": 3,
    "XX": 2
  },
  "activity": {
    "active": 2,
    "dormant": 3
  }
}
```

## Join timeline

`join_timeline` counts memberships per join year — when the player accumulated
clubs.

```python
by_join_year = defaultdict(int)
for r in rows:
    if r["m"]["joined"] > 0:
        by_join_year[datetime.fromtimestamp(r["m"]["joined"], tz=timezone.utc).year] += 1

join_timeline = {str(y): by_join_year[y] for y in sorted(by_join_year)}
print(json.dumps(join_timeline, indent=2))
```

```text
{
  "2022": 3,
  "2023": 1,
  "2025": 1
}
```

## Write the payloads

Two JSON files under `data/`: `{user}_clubs.json` is the full report — every
membership joined with its club detail, headline summary, table, breakdowns and
join timeline — while `{user}_clubs_summary.json` is the slim aggregate a static
mini-app would consume.

```python
slug = "".join(c for c in canonical.lower() if c.isalnum())

clubs_json = []
for r in rows:
    m, d = r["m"], r["d"] or {}
    clubs_json.append({
        "name": m["name"],
        "slug": m["slug"],
        "url": m["url"],
        "icon": m["icon"],
        "joined": m["joined_date"],
        "members": d.get("members_count") or 0,
        "size_rank": r["size_rank"],
        "club_id": d.get("club_id") or 0,
        "country": d.get("country") or "",
        "avg_daily_rating": d.get("avg_daily_rating") or 0,
        "created": d.get("created_date") or "",
        "last_activity": d.get("last_activity_date") or "",
        "admins": d.get("admins") or 0,
        "visibility": d.get("visibility") or "",
        "description": d.get("description") or "",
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
    "clubs": clubs_json,
    "table": clubs_table,
    "breakdowns": breakdowns,
    "join_timeline": join_timeline,
}

out = DATA_DIR / f"{slug}_clubs.json"
out.write_text(json.dumps(payload, indent=2) + "\n")
print(out)

slim = {
    "player": canonical,
    "summary": payload["summary"],
    "breakdowns": payload["breakdowns"],
}
out2 = DATA_DIR / f"{slug}_clubs_summary.json"
out2.write_text(json.dumps(slim, indent=2) + "\n")
print(out2)
```

```text
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_clubs.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_clubs_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown tables (via `pandas` `to_markdown`, which
needs `tabulate`), so the exported post shows the numbers as real tables.

```python
print(f"{canonical}: {len(rows)} clubs, {total_members:,} members total, {active} active")
if biggest:
    print(f"Largest: {biggest['m']['name']} "
          f"({(biggest['d'] or {}).get('members_count', 0):,} members, "
          f"avg daily {(biggest['d'] or {}).get('avg_daily_rating', 0)})")


# --- Markdown recap (rendered as tables in the exported post) ---
import pandas as pd

def _pct(x):
    return f"{x * 100:.1f}%" if x is not None else "-"

print(f"\n### {canonical} — Clubs\n")
headline = pd.DataFrame({
    "Metric": ["Clubs", "With details", "Active (90d)", "Dormant",
               "Total members", "Daily rating", "Largest club"],
    "Value": [
        f"{len(rows):,}",
        f"{summary['with_details']:,}",
        f"{active:,}",
        f"{summary['dormant']:,}",
        f"{total_members:,}",
        daily_rating or "-",
        f"{summary['largest']['name']} ({summary['largest']['members']:,} members)"
        if summary["largest"] else "-",
    ],
})
print(headline.to_markdown(index=False))

if clubs_table:
    ct = pd.DataFrame([
        {"Club": c["name"], "Members": c["members"], "Rank": c["size_rank"],
         "Country": c["country"] or "-",
         "Avg daily": c["avg_daily_rating"] or "-",
         "Δ vs you": (f"{c['rating_delta']:+d}"
                      if c["rating_delta"] is not None else "-"),
         "Last activity": c["last_activity"] or "-"}
        for c in sorted(clubs_table, key=lambda c: c["size_rank"])[:15]])
    print("\n### Top clubs by size\n")
    print(ct.to_markdown(index=False))
```

```text
redeyesdarknessmetaldrago: 5 clubs, 254,365 members total, 2 active
Largest: Chess.com Community (207,579 members, avg daily 0)

### redeyesdarknessmetaldrago — Clubs

| Metric        | Value                                 |
|:--------------|:--------------------------------------|
| Clubs         | 5                                     |
| With details  | 5                                     |
| Active (90d)  | 2                                     |
| Dormant       | 3                                     |
| Total members | 254,365                               |
| Daily rating  | 1273                                  |
| Largest club  | Chess.com Community (207,579 members) |

### Top clubs by size

| Club                          |   Members |   Rank | Country   | Avg daily   | Δ vs you   | Last activity   |
|:------------------------------|----------:|-------:|:----------|:------------|:-----------|:----------------|
| Chess.com Community           |    207579 |      1 | XX        | -           | -          | 2026-12-02      |
| Chess.com Developer Community |     23551 |      2 | XX        | 867         | +406       | 2024-12-16      |
| Vietnam Group                 |     23045 |      3 | VN        | 739         | +534       | 2026-10-22      |
| Rapid chess club              |       167 |      4 | VN        | 941         | +332       | 2023-09-25      |
| RMIT Chess Club Vietnam       |        23 |      5 | VN        | 1044        | +229       | 2022-10-20      |
```

## How it works

- `GET /player/{user}` resolves the canonical username;
  `GET /player/{user}/stats` supplies the daily rating used for the
  rating-context delta; `GET /player/{user}/clubs` lists memberships with join
  and last-activity timestamps.
- `GET /club/{slug}` (slug = last segment of the club `url`) adds
  `members_count`, `average_daily_rating`, `country`, `created`,
  `last_activity`, `admin`, `visibility` and `description`; fetched in parallel
  with graceful degradation.
- Aggregates: size rank among memberships, active/dormant buckets on the club's
  own `last_activity`, country and join-year breakdowns.
- Payloads: `data/<user>_clubs.json` (full report) and
  `data/<user>_clubs_summary.json` (aggregates only).

Honest gaps: the API exposes no member list, standings or club games — this is
club-level metadata only, so no club Elo, no member overlap and no club-vs-club
comparison beyond the public counters.
