---
title: 'chess.com Variants (Python Version)'
description:
  'Performance across Chess.com variants — standard, Chess960, and whatever else
  the stats endpoint reports — plus tactics and Puzzle Rush, from the public
  API.'
author: 'hieudoan'
date: '2026-12-01'
order: 7
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'variants']
---

# chess.com Variants

Chess.com tracks ratings separately for every variant and time control —
standard chess in four speeds, Chess960, and (for players who try them)
Crazyhouse, Horde, King of the Hill and more, plus the Puzzle Rush and Tactics
trainers. This notebook reads `GET /player/{user}/stats` and rebuilds the full
variant picture:

- **Section map** — every stats section decoded into `variant` + `speed`
  (`chess960_daily` → Chess960 / daily).
- **Variant rollup** — W/D/L and best/last rating aggregated per variant across
  its time controls.
- **Speed matrix** — last rating per variant × speed, so a player's
  bullet-vs-rapid gap is visible per ruleset.
- **Tactics & Puzzle Rush** — the trainer sections the stats endpoint publishes
  separately (`highest`/`lowest` tactics rating, best Puzzle Rush score).
- **Rating deltas** — best-ever rating minus current rating per section, i.e.
  how far below peak each pool sits.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: the stats endpoint publishes only aggregates — last/best rating and
W/D/L per section — so there is no per-game variant history here. Variant
_games_ do appear in the monthly archives, but the archive JSON does not tag
them; this notebook stays stats-only.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `DATA_DIR` is where payloads are written. `SPEED_SUFFIXES`
lists the recognised speed tails used to split a stats section name into variant
and speed; `TRAINER_SECTIONS` names the non-chess sections handled separately.

Helpers match the other chess.com notebooks: `get_json_opt`/`get_json` are the
GET wrappers, `fmt_date` renders epoch seconds as `YYYY-MM-DD`, and `iso_now`
stamps the payload.

```python
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

USER = "RedEyesDarknessMetalDrago"
BASE = "https://api.chess.com/pub"
DATA_DIR = Path.cwd() / "data"
DATA_DIR.mkdir(exist_ok=True)

# Speed tails recognised in stats section names.
SPEED_SUFFIXES = ["_daily", "_rapid", "_blitz", "_bullet", "_standard"]
TRAINER_SECTIONS = ["tactics", "puzzle_rush"]

def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+00:00")
```

### `get_json` and `fmt_date`

The GET wrapper centralises the User-Agent chess.com requires; `fmt_date`
renders epoch seconds as `YYYY-MM-DD` for the `last`/`best` timestamps each
section carries.

```python
def get_json_opt(url):
    try:
        req = Request(url, headers={"User-Agent": "chess-variants-notebook/0.1"})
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
```

### `split_section` and `variant_label`

`split_section` decodes a stats key into `(variant, speed)`: it strips a
recognised speed suffix (`_daily`, `_rapid`, `_blitz`, `_bullet`, `_standard`)
and treats whatever remains as the variant name. Sections with no speed tail —
`tactics`, `puzzle_rush` — return speed `"-"`. `variant_label` prettifies the
slug (`chess960` → `Chess960`, `king_of_the_hill` → `King of the Hill`).

```python
def split_section(key):
    for suffix in SPEED_SUFFIXES:
        if key.endswith(suffix):
            return key[: -len(suffix)], suffix[1:]
    return key, "-"

def variant_label(variant):
    return " ".join(w.capitalize() for w in variant.split("_") if w)
```

## Fetch profile and stats

`GET /player/{user}` gives the canonical username; `GET /player/{user}/stats`
returns an object keyed by section. Each chess section carries `last` (current
rating, RD, last-played date), `best` (peak rating and the game URL) and
`record` (W/D/L, plus `time_per_move`/`timeout_percent` on daily sections).
Trainer sections have their own shapes handled later.

```python
profile = get_json(f"{BASE}/player/{USER}")
canonical = profile.get("username") or USER
print(f"Player: {canonical} ({profile.get('name', '')})")

stats = get_json(f"{BASE}/player/{canonical}/stats")
section_names = sorted(stats.keys())
print(f"Stats sections: {len(section_names)}")
for s in section_names:
    print(f"  {s}")
```

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)
Stats sections: 7
  chess960_daily
  chess_blitz
  chess_bullet
  chess_daily
  chess_rapid
  puzzle_rush
  tactics
```

## Normalise sections into records

Each chess section is flattened into a dict: variant, speed, last/best rating
with dates, W/D/L record, and the trainer-only fields left as optional. Chess
sections are separated from `TRAINER_SECTIONS` so tactics and Puzzle Rush can be
analysed on their own terms.

```python
chess_sections = []
trainer_sections = []

for key, sec in stats.items():
    if key in TRAINER_SECTIONS:
        trainer_sections.append((key, sec))
        continue
    variant, speed = split_section(key)
    last = sec.get("last") or {}
    best = sec.get("best") or {}
    record = sec.get("record") or {}
    last_date = last.get("date") or 0
    chess_sections.append({
        "key": key,
        "variant": variant,
        "speed": speed,
        "last_rating": last.get("rating") or 0,
        "last_rd": last.get("rd") or 0,
        "last_date": last_date,
        "last_date_str": fmt_date(last_date),
        "best_rating": best.get("rating") or 0,
        "best_date": best.get("date") or 0,
        "wins": record.get("win") or 0,
        "draws": record.get("draw") or 0,
        "losses": record.get("loss") or 0,
        "time_per_move": record.get("time_per_move") or 0,
        "timeout_percent": record.get("timeout_percent") or 0,
    })
chess_sections.sort(key=lambda s: s["key"])
print(f"Chess sections: {len(chess_sections)}, trainers: {len(trainer_sections)}")
```

```text
Chess sections: 5, trainers: 2
```

## Section table

`sections_table` is the per-section view sorted by variant then speed: key,
variant label, speed, last rating + RD, best rating, W/D/L, score, games played,
and `peak_delta` = best − last rating (how far below peak the pool currently
sits).

```python
def score_pct(s):
    games = s["wins"] + s["draws"] + s["losses"]
    return (s["wins"] + 0.5 * s["draws"]) / games if games else 0.0

table_secs = sorted(chess_sections,
                    key=lambda s: (s["variant"], s["speed"]))

sections_table = []
for s in table_secs:
    sections_table.append({
        "key": s["key"],
        "variant": variant_label(s["variant"]),
        "variant_slug": s["variant"],
        "speed": s["speed"],
        "last_rating": s["last_rating"],
        "rd": s["last_rd"],
        "last_played": s["last_date_str"],
        "best_rating": s["best_rating"],
        "best_date": fmt_date(s["best_date"]),
        "wins": s["wins"],
        "draws": s["draws"],
        "losses": s["losses"],
        "games": s["wins"] + s["draws"] + s["losses"],
        "score_pct": round(score_pct(s) * 100.0, 1),
        "peak_delta": s["best_rating"] - s["last_rating"],
        "time_per_move": s["time_per_move"],
        "timeout_percent": s["timeout_percent"],
    })
print(json.dumps(sections_table, indent=2))
```

```text
[
  {
    "key": "chess_blitz",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "blitz",
    "last_rating": 2046,
    "rd": 69,
    "last_played": "2026-10-12",
    "best_rating": 2201,
    "best_date": "2025-12-31",
    "wins": 3161,
    "draws": 661,
    "losses": 2759,
    "games": 6581,
    "score_pct": 53.1,
    "peak_delta": 155,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_bullet",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "bullet",
    "last_rating": 2061,
    "rd": 16,
    "last_played": "2026-11-30",
    "best_rating": 2336,
    "best_date": "2026-10-03",
    "wins": 16255,
    "draws": 2363,
    "losses": 14756,
    "games": 33374,
    "score_pct": 52.2,
    "peak_delta": 275,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess_daily",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "daily",
    "last_rating": 1273,
    "rd": 61,
    "last_played": "2024-07-31",
    "best_rating": 1309,
    "best_date": "2023-03-10",
    "wins": 37,
    "draws": 7,
    "losses": 18,
    "games": 62,
    "score_pct": 65.3,
    "peak_delta": 36,
    "time_per_move": 13341,
    "timeout_percent": 0
  },
  {
    "key": "chess_rapid",
    "variant": "Chess",
    "variant_slug": "chess",
    "speed": "rapid",
    "last_rating": 2006,
    "rd": 41,
    "last_played": "2026-11-01",
    "best_rating": 2071,
    "best_date": "2025-05-19",
    "wins": 423,
    "draws": 96,
    "losses": 305,
    "games": 824,
    "score_pct": 57.2,
    "peak_delta": 65,
    "time_per_move": 0,
    "timeout_percent": 0
  },
  {
    "key": "chess960_daily",
    "variant": "Chess960",
    "variant_slug": "chess960",
    "speed": "daily",
    "last_rating": 747,
    "rd": 199,
    "last_played": "2023-05-11",
    "best_rating": 747,
    "best_date": "2023-05-11",
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "games": 5,
    "score_pct": 90.0,
    "peak_delta": 0,
    "time_per_move": 13341,
    "timeout_percent": 0
  }
]
```

## Variant rollup

`by_variant` aggregates sections sharing a variant slug: total games, W/D/L,
score, the best rating seen in any speed, the most recent `last_played`, and
per-speed last ratings kept as a nested map so the mini-app can render a matrix
without re-parsing.

```python
by_variant = {}
for s in chess_sections:
    agg = by_variant.setdefault(s["variant"], {
        "games": 0, "wins": 0, "draws": 0, "losses": 0,
        "best_rating": 0, "last_played": 0,
        "speeds": {}, "sections": [],
    })
    agg["games"] += s["wins"] + s["draws"] + s["losses"]
    agg["wins"] += s["wins"]
    agg["draws"] += s["draws"]
    agg["losses"] += s["losses"]
    agg["best_rating"] = max(agg["best_rating"], s["best_rating"])
    agg["last_played"] = max(agg["last_played"], s["last_date"])
    agg["speeds"][s["speed"]] = s["last_rating"]
    agg["sections"].append(s["key"])

SPEED_ORDER = ["bullet", "blitz", "rapid", "daily", "standard", "-"]
variant_names = sorted(by_variant,
                       key=lambda v: (0 if v == "chess" else 1, v))

by_variant_json = {}
for v in variant_names:
    agg = by_variant[v]
    speeds = {}
    for sp in SPEED_ORDER:
        if sp in agg["speeds"]:
            speeds[sp] = agg["speeds"][sp]
    for sp in sorted(k for k in agg["speeds"] if k not in SPEED_ORDER):
        speeds[sp] = agg["speeds"][sp]
    by_variant_json[variant_label(v)] = {
        "slug": v,
        "games": agg["games"],
        "wins": agg["wins"],
        "draws": agg["draws"],
        "losses": agg["losses"],
        "score_pct": round((agg["wins"] + 0.5 * agg["draws"]) / agg["games"] * 100.0, 1)
                       if agg["games"] else 0.0,
        "best_rating": agg["best_rating"],
        "last_played": fmt_date(agg["last_played"]),
        "speeds": speeds,
        "sections": agg["sections"],
    }
print(json.dumps(by_variant_json, indent=2))
```

```text
{
  "Chess": {
    "slug": "chess",
    "games": 40841,
    "wins": 19876,
    "draws": 3127,
    "losses": 17838,
    "score_pct": 52.5,
    "best_rating": 2336,
    "last_played": "2026-11-30",
    "speeds": {
      "bullet": 2061,
      "blitz": 2046,
      "rapid": 2006,
      "daily": 1273
    },
    "sections": [
      "chess_blitz",
      "chess_bullet",
      "chess_daily",
      "chess_rapid"
    ]
  },
  "Chess960": {
    "slug": "chess960",
    "games": 5,
    "wins": 4,
    "draws": 1,
    "losses": 0,
    "score_pct": 90.0,
    "best_rating": 747,
    "last_played": "2023-05-11",
    "speeds": {
      "daily": 747
    },
    "sections": [
      "chess960_daily"
    ]
  }
}
```

## Trainer sections

`tactics` and `puzzle_rush` are not variant×speed sections — the stats endpoint
publishes their own shapes. `trainers` normalises whatever is present: for
tactics, `highest`/`lowest` rating with dates; for Puzzle Rush, `best` attempts
and score. Unknown trainer sections pass through verbatim so the payload stays
future-proof.

```python
trainers_json = {}
for key, sec in trainer_sections:
    if key == "tactics":
        entry = {}
        for sub in ["highest", "lowest"]:
            s = sec.get(sub) or {}
            entry[sub] = {
                "rating": s.get("rating") or 0,
                "date": fmt_date(s.get("date") or 0),
            }
        trainers_json[key] = entry
    elif key == "puzzle_rush":
        best = sec.get("best") or {}
        entry = {"best": {
            "score": best.get("score") or 0,
            "total_attempts": best.get("total_attempts") or 0,
        }}
        for k, v in sec.items():
            if k != "best":
                entry[k] = v
        trainers_json[key] = entry
    else:
        trainers_json[key] = sec
print(json.dumps(trainers_json, indent=2))
```

```text
{
  "tactics": {
    "highest": {
      "rating": 2165,
      "date": "2026-11-27"
    },
    "lowest": {
      "rating": 1910,
      "date": "2026-05-25"
    }
  },
  "puzzle_rush": {
    "best": {
      "score": 47,
      "total_attempts": 50
    }
  }
}
```

## Summary

`summary` is the compact payload: variant count, section count, the
standard-chess speed ratings (bullet/blitz/rapid/daily last ratings), the
non-standard variants present, and trainer highlights.

```python
def chess_last(speed):
    for s in chess_sections:
        if s["variant"] == "chess" and s["speed"] == speed:
            return s["last_rating"]
    return 0

summary = {
    "player": canonical,
    "variants": len(by_variant),
    "sections": len(chess_sections),
    "chess": {
        "bullet": chess_last("bullet"),
        "blitz": chess_last("blitz"),
        "rapid": chess_last("rapid"),
        "daily": chess_last("daily"),
    },
    "nonstandard_variants": [variant_label(v) for v in variant_names if v != "chess"],
    "trainers": [k for k, _ in trainer_sections],
    "generated": iso_now(),
}
print(json.dumps(summary, indent=2))
```

```text
{
  "player": "redeyesdarknessmetaldrago",
  "variants": 2,
  "sections": 5,
  "chess": {
    "bullet": 2061,
    "blitz": 2046,
    "rapid": 2006,
    "daily": 1273
  },
  "nonstandard_variants": [
    "Chess960"
  ],
  "trainers": [
    "tactics",
    "puzzle_rush"
  ],
  "generated": "2026-12-01T11:19:14+00:00"
}
```

## Write the payloads

Two JSON files under `data/`: `{user}_variants.json` is the full report — every
section row, the variant rollup, trainer details and the summary — while
`{user}_variants_summary.json` is the slim aggregate a static mini-app would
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
    "summary": summary,
    "sections": sections_table,
    "by_variant": by_variant_json,
    "trainers": trainers_json,
}

out = DATA_DIR / f"{slug}_variants.json"
out.write_text(json.dumps(payload, indent=2) + "\n")
print(out)

slim = {
    "player": canonical,
    "summary": payload["summary"],
    "by_variant": payload["by_variant"],
}
out2 = DATA_DIR / f"{slug}_variants_summary.json"
out2.write_text(json.dumps(slim, indent=2) + "\n")
print(out2)
```

```text
/Users/hieudoan/git/github.com/hieudoanm/chess.com/packages/landing/mars/posts/python/data/redeyesdarknessmetaldrago_variants.json
/Users/hieudoan/git/github.com/hieudoanm/chess.com/packages/landing/mars/posts/python/data/redeyesdarknessmetaldrago_variants_summary.json
```

## Results summary

A compact text recap — variants covered, standard-chess ratings per speed, and
trainer highlights — for scanning notebook output without opening the JSON
payloads.

```python
print(f"{canonical}: {len(by_variant)} variants, {len(chess_sections)} sections")
for sp in ["bullet", "blitz", "rapid", "daily"]:
    print(f"  chess {sp}: {chess_last(sp)}")
for k, sec in trainer_sections:
    print(f"  trainer {k}: {json.dumps(sec)}")
```

```text
redeyesdarknessmetaldrago: 2 variants, 5 sections
  chess bullet: 2061
  chess blitz: 2046
  chess rapid: 2006
  chess daily: 1273
  trainer tactics: {"highest": {"rating": 2165, "date": 1795818026}, "lowest": {"rating": 1910, "date": 1779678452}}
  trainer puzzle_rush: {"best": {"total_attempts": 50, "score": 47}}
```

## How it works

- `GET /player/{user}` resolves the canonical username;
  `GET /player/{user}/stats` returns one object per variant×speed section plus
  the `tactics` and `puzzle_rush` trainers.
- `split_section` decodes keys like `chess960_daily` into variant `chess960` +
  speed `daily`; unknown suffixes fall back to speed `-`.
- Chess sections roll up per variant (games, W/D/L, best rating, per-speed last
  ratings); trainer sections pass through with light normalisation.
- Payloads: `data/<user>_variants.json` (full report) and
  `data/<user>_variants_summary.json` (aggregates only).

Honest gaps: stats are aggregates only — no per-game variant history, no
opening-level variant splits, and sections the endpoint does not publish (e.g.
private pools) simply do not appear. Archive games are not tagged by variant in
the public JSON, so a game-level variant analysis is not possible from this
endpoint pair.
