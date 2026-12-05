---
title: 'chess.com Endings (Python Version)'
description: 'How games end — checkmates, resignations, flags and every draw reason — across a player's archive, from the public chess.com API.'
author: 'hieudoan'
date: '2026-12-01'
order: 10
tags: ['chess', 'mini-apps', 'mars', 'python', 'chess.com', 'endings']
---

# chess.com Endings

Every finished chess game ends somehow — mate, resignation, flag, abandonment,
or one of the draw reasons. chess.com's archive JSON records the _method_ on
each player's `result` field, which makes a full termination taxonomy possible
without a single PGN:

- **Method counts** — every way games end, overall and as percentages.
- **Win vs loss asymmetry** — how the player wins versus how they lose (do they
  flag less than they get flagged? resign more?).
- **Draw reasons** — agreement, repetition, insufficient material, stalemate and
  the rare endings.
- **By speed** — whether bullet chess ends in more flags and rapid in more
  mates.
- **By colour** — whether the player mates/flags/resigns differently as White
  and Black.

Set `USER` in the setup cell, then run the cells top to bottom. Payloads are
written to `data/` as JSON for the static site.

Honest gaps: `result` names the _method_, not the move count — there is no "mate
in 12 vs mate in 40" distinction, and `abandoned` lumps connection losses with
rage-quits. Threefold-repetition claims that never reach the server never appear
at all.

## Setup

Imports and shared configuration. `USER` is the Chess.com username; `BASE` is
the public API root; `MAX_WORKERS` bounds the parallel archive fetches;
`DATA_DIR` is where payloads are written.

The result semantics are the same ones the Stalkers notebook verified against
live data: the winner's `result` is `"win"` (or `"won"` / `"variantwin"`), the
loser's names the method (`"resigned"`, `"checkmated"`, `"timeout"`,
`"abandoned"`), and draws share a draw-method string on both sides
(`"repetition"`, `"agreed"`, `"insufficient"`, `"stalemate"`, ...).
`outcome_for` classifies a game from the user's side; `method_of` extracts the
termination label.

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

WIN_RESULTS = ["win", "won", "variantwin"]
DRAW_RESULTS = ["agreed", "repetition", "insufficient", "startingposition",
                "stalemate", "timevsinsufficient", "timeoutvsinsufficient",
                "variantdraw"]
SPEEDS = ["bullet", "blitz", "rapid", "daily", "-"]

def r1(x):
    return round(x, 1)
```

### `get_json`, `fmt_date`, `speed_of`, `outcome_for` and `method_of`

The GET wrappers, date formatter and speed bucketing match the other notebooks.
`outcome_for` classifies win/loss/draw from both players' `result` fields;
`method_of` returns the termination label — the loser's result for decisive
games, the shared draw-method for draws — normalised to a small taxonomy
(`mate`, `resign`, `flag`, `abandon`, `agree`, `repetition`, `insufficient`,
`stalemate`, `other`).

```python
def get_json_opt(url):
    try:
        req = Request(url, headers={"User-Agent": "chess-endings-notebook/0.1"})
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

def outcome_for(user_result, opp_result):
    if user_result in WIN_RESULTS:
        return "win"
    if opp_result in WIN_RESULTS:
        return "loss"
    if user_result in DRAW_RESULTS or opp_result in DRAW_RESULTS:
        return "draw"
    return "loss"

def method_of(raw):
    return {
        "checkmated": "mate",
        "resigned": "resign",
        "timeout": "flag",
        "abandoned": "abandon",
        "agreed": "agree",
        "repetition": "repetition",
        "insufficient": "insufficient",
        "stalemate": "stalemate",
        "startingposition": "startpos",
        "timevsinsufficient": "flag_vs_material",
        "timeoutvsinsufficient": "flag_vs_material",
    }.get(raw, "other")

def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+00:00")
```

## Fetch the profile and archive list

`GET /player/{user}` resolves the canonical username and
`GET /player/{user}/games/archives` lists every monthly archive — the same scan
the other archive notebooks perform.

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

## Scan archives into ending records

`scan_archive` keeps one record per game involving `USER`: outcome
(win/loss/draw), the user colour, speed, and the termination label — `method_of`
applied to the loser's `result` for decisive games or the shared draw-method
string for draws. Records are sorted by `end_time`.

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
        me, opp, color = (white, black, "white") if wuser else (black, white, "black")
        ures = me.get("result") or ""
        ores = opp.get("result") or ""
        outcome = outcome_for(ures, ores)
        # termination: loser's method for decisive games, shared draw
        # method for draws (both sides carry the same string).
        if outcome == "draw":
            raw = ures if ures in DRAW_RESULTS else ores
        elif outcome == "win":
            raw = ores
        else:
            raw = ures
        ts = g.get("end_time") or 0
        found.append({
            "ts": ts,
            "date": fmt_date(ts),
            "outcome": outcome,
            "color": color,
            "speed": speed_of(g.get("time_control") or ""),
            "method": method_of(raw),
            "url": g.get("url") or "",
        })
    return found
```

## Aggregate all endings

Run the scan, then bucket every game by `method` — the full taxonomy count.
`pct` is each method's share of all games.

```python
user_lower = canonical.lower()
endings = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(lambda u: scan_archive(u, user_lower), archives):
        endings.extend(chunk)
endings.sort(key=lambda e: e["ts"])
print(f"Games analysed: {len(endings):,}")

by_method = defaultdict(int)
for e in endings:
    by_method[e["method"]] += 1
total = len(endings)

METHOD_ORDER = ["mate", "resign", "flag", "abandon", "agree", "repetition",
                "insufficient", "stalemate", "startpos", "flag_vs_material", "other"]
by_method_json = {
    m: {"games": by_method[m], "pct": r1(by_method[m] / total * 100.0)}
    for m in METHOD_ORDER if m in by_method
}
print(json.dumps(by_method_json, indent=2))
```

```text
Games analysed: 40,974
{
  "mate": {
    "games": 7247,
    "pct": 17.7
  },
  "resign": {
    "games": 16304,
    "pct": 39.8
  },
  "flag": {
    "games": 13941,
    "pct": 34.0
  },
  "abandon": {
    "games": 347,
    "pct": 0.8
  },
  "agree": {
    "games": 111,
    "pct": 0.3
  },
  "repetition": {
    "games": 1620,
    "pct": 4.0
  },
  "insufficient": {
    "games": 477,
    "pct": 1.2
  },
  "stalemate": {
    "games": 317,
    "pct": 0.8
  },
  "flag_vs_material": {
    "games": 600,
    "pct": 1.5
  },
  "other": {
    "games": 10,
    "pct": 0.0
  }
}
```

## Win/loss/draw outcomes

`outcomes` splits games by result and cross-tabulates method within each outcome
— e.g. of the player's wins, how many were by mate vs resignation vs flag; of
their losses, the same. This is the asymmetry the intro promised.

```python
by_outcome = defaultdict(lambda: {"games": 0, "methods": defaultdict(int)})
for e in endings:
    agg = by_outcome[e["outcome"]]
    agg["games"] += 1
    agg["methods"][e["method"]] += 1

outcomes_json = {}
for outcome in ["win", "loss", "draw"]:
    agg = by_outcome.get(outcome)
    if not agg:
        continue
    ms = {}
    for k in sorted(agg["methods"], key=lambda k: -agg["methods"][k]):
        ms[k] = {"games": agg["methods"][k],
                 "pct": r1(agg["methods"][k] / agg["games"] * 100.0)}
    outcomes_json[outcome] = {"games": agg["games"], "methods": ms}
print(json.dumps(outcomes_json, indent=2))
```

```text
{
  "win": {
    "games": 19952,
    "methods": {
      "flag": {
        "games": 9231,
        "pct": 46.3
      },
      "resign": {
        "games": 6806,
        "pct": 34.1
      },
      "mate": {
        "games": 3639,
        "pct": 18.2
      },
      "abandon": {
        "games": 276,
        "pct": 1.4
      }
    }
  },
  "loss": {
    "games": 17897,
    "methods": {
      "resign": {
        "games": 9498,
        "pct": 53.1
      },
      "flag": {
        "games": 4710,
        "pct": 26.3
      },
      "mate": {
        "games": 3608,
        "pct": 20.2
      },
      "abandon": {
        "games": 71,
        "pct": 0.4
      },
      "other": {
        "games": 10,
        "pct": 0.1
      }
    }
  },
  "draw": {
    "games": 3125,
    "methods": {
      "repetition": {
        "games": 1620,
        "pct": 51.8
      },
      "flag_vs_material": {
        "games": 600,
        "pct": 19.2
      },
      "insufficient": {
        "games": 477,
        "pct": 15.3
      },
      "stalemate": {
        "games": 317,
        "pct": 10.1
      },
      "agree": {
        "games": 111,
        "pct": 3.6
      }
    }
  }
}
```

## By speed and colour

`by_speed` and `by_color` give the same method breakdown per bucket — flag rates
should climb as time control shrinks, and White/Black may differ in mate and
resignation shares.

```python
def breakdown(rows):
    counts = defaultdict(int)
    n = 0
    for e in rows:
        counts[e["method"]] += 1
        n += 1
    return {k: {"games": counts[k],
                "pct": r1(counts[k] / n * 100.0) if n else 0.0}
            for k in sorted(counts, key=lambda k: -counts[k])}

by_speed = {}
for sp in SPEEDS:
    rows = [e for e in endings if e["speed"] == sp]
    if rows:
        by_speed[sp] = {"games": len(rows), "methods": breakdown(rows)}

by_color = {}
for color in ["white", "black"]:
    rows = [e for e in endings if e["color"] == color]
    if rows:
        by_color[color] = {"games": len(rows), "methods": breakdown(rows)}
print(json.dumps(by_speed, indent=2))
print(json.dumps(by_color, indent=2))
```

```text
{
  "bullet": {
    "games": 33427,
    "methods": {
      "flag": {
        "games": 12775,
        "pct": 38.2
      },
      "resign": {
        "games": 12095,
        "pct": 36.2
      },
      "mate": {
        "games": 5978,
        "pct": 17.9
      },
      "repetition": {
        "games": 1170,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 530,
        "pct": 1.6
      },
      "insufficient": {
        "games": 353,
        "pct": 1.1
      },
      "stalemate": {
        "games": 260,
        "pct": 0.8
      },
      "abandon": {
        "games": 212,
        "pct": 0.6
      },
      "agree": {
        "games": 49,
        "pct": 0.1
      },
      "other": {
        "games": 5,
        "pct": 0.0
      }
    }
  },
  "blitz": {
    "games": 6652,
    "methods": {
      "resign": {
        "games": 3656,
        "pct": 55.0
      },
      "mate": {
        "games": 1122,
        "pct": 16.9
      },
      "flag": {
        "games": 1094,
        "pct": 16.4
      },
      "repetition": {
        "games": 390,
        "pct": 5.9
      },
      "abandon": {
        "games": 116,
        "pct": 1.7
      },
      "insufficient": {
        "games": 110,
        "pct": 1.7
      },
      "flag_vs_material": {
        "games": 68,
        "pct": 1.0
      },
      "stalemate": {
        "games": 48,
        "pct": 0.7
      },
      "agree": {
        "games": 44,
        "pct": 0.7
      },
      "other": {
        "games": 4,
        "pct": 0.1
      }
    }
  },
  "rapid": {
    "games": 822,
    "methods": {
      "resign": {
        "games": 527,
        "pct": 64.1
      },
      "mate": {
        "games": 130,
        "pct": 15.8
      },
      "repetition": {
        "games": 57,
        "pct": 6.9
      },
      "flag": {
        "games": 51,
        "pct": 6.2
      },
      "abandon": {
        "games": 18,
        "pct": 2.2
      },
      "insufficient": {
        "games": 14,
        "pct": 1.7
      },
      "agree": {
        "games": 13,
        "pct": 1.6
      },
      "stalemate": {
        "games": 9,
        "pct": 1.1
      },
      "flag_vs_material": {
        "games": 2,
        "pct": 0.2
      },
      "other": {
        "games": 1,
        "pct": 0.1
      }
    }
  },
  "daily": {
    "games": 3,
    "methods": {
      "abandon": {
        "games": 1,
        "pct": 33.3
      },
      "resign": {
        "games": 1,
        "pct": 33.3
      },
      "mate": {
        "games": 1,
        "pct": 33.3
      }
    }
  },
  "-": {
    "games": 70,
    "methods": {
      "resign": {
        "games": 25,
        "pct": 35.7
      },
      "flag": {
        "games": 21,
        "pct": 30.0
      },
      "mate": {
        "games": 16,
        "pct": 22.9
      },
      "agree": {
        "games": 5,
        "pct": 7.1
      },
      "repetition": {
        "games": 3,
        "pct": 4.3
      }
    }
  }
}
{
  "white": {
    "games": 20484,
    "methods": {
      "resign": {
        "games": 8149,
        "pct": 39.8
      },
      "flag": {
        "games": 6971,
        "pct": 34.0
      },
      "mate": {
        "games": 3547,
        "pct": 17.3
      },
      "repetition": {
        "games": 906,
        "pct": 4.4
      },
      "flag_vs_material": {
        "games": 303,
        "pct": 1.5
      },
      "insufficient": {
        "games": 228,
        "pct": 1.1
      },
      "stalemate": {
        "games": 162,
        "pct": 0.8
      },
      "abandon": {
        "games": 154,
        "pct": 0.8
      },
      "agree": {
        "games": 57,
        "pct": 0.3
      },
      "other": {
        "games": 7,
        "pct": 0.0
      }
    }
  },
  "black": {
    "games": 20490,
    "methods": {
      "resign": {
        "games": 8155,
        "pct": 39.8
      },
      "flag": {
        "games": 6970,
        "pct": 34.0
      },
      "mate": {
        "games": 3700,
        "pct": 18.1
      },
      "repetition": {
        "games": 714,
        "pct": 3.5
      },
      "flag_vs_material": {
        "games": 297,
        "pct": 1.4
      },
      "insufficient": {
        "games": 249,
        "pct": 1.2
      },
      "abandon": {
        "games": 193,
        "pct": 0.9
      },
      "stalemate": {
        "games": 155,
        "pct": 0.8
      },
      "agree": {
        "games": 54,
        "pct": 0.3
      },
      "other": {
        "games": 3,
        "pct": 0.0
      }
    }
  }
}
```

## Signature endings

`signature` finds the most recent game for each termination method — the "how
did my last flag loss happen" question answered with a date, colour, speed and
the game's chess.com URL (the archive JSON carries `url` per game, stored on
each ending record).

```python
last_by_method = {}
for e in endings:          # sorted by ts → last wins
    last_by_method[e["method"]] = e

signature = [{
    "method": m,
    "date": last_by_method[m]["date"],
    "outcome": last_by_method[m]["outcome"],
    "speed": last_by_method[m]["speed"],
    "color": last_by_method[m]["color"],
    "url": last_by_method[m]["url"],
} for m in METHOD_ORDER if m in last_by_method]
print(json.dumps(signature, indent=2))
```

```text
[
  {
    "method": "mate",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188571227806"
  },
  {
    "method": "resign",
    "date": "2026-12-02",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188576398002"
  },
  {
    "method": "flag",
    "date": "2026-12-02",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188570194104"
  },
  {
    "method": "abandon",
    "date": "2026-11-30",
    "outcome": "win",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188386162424"
  },
  {
    "method": "agree",
    "date": "2026-10-12",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/185216073994"
  },
  {
    "method": "repetition",
    "date": "2026-12-02",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188564705012"
  },
  {
    "method": "insufficient",
    "date": "2026-11-30",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188385331736"
  },
  {
    "method": "stalemate",
    "date": "2026-11-28",
    "outcome": "draw",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188224661990"
  },
  {
    "method": "flag_vs_material",
    "date": "2026-11-29",
    "outcome": "draw",
    "speed": "bullet",
    "color": "white",
    "url": "https://www.chess.com/game/live/188318104372"
  },
  {
    "method": "other",
    "date": "2026-11-26",
    "outcome": "loss",
    "speed": "bullet",
    "color": "black",
    "url": "https://www.chess.com/game/live/188062350886"
  }
]
```

## Summary and payloads

`summary` rolls up the headline numbers; the payload write emits
`{user}_endings.json` (full method/outcome/speed/colour breakdowns + signature
endings) and `{user}_endings_summary.json` (aggregates only).

```python
n = len(endings)
decisive = sum(1 for e in endings if e["outcome"] != "draw")
wins = sum(1 for e in endings if e["outcome"] == "win")
draws = sum(1 for e in endings if e["outcome"] == "draw")
summary = {
    "player": canonical,
    "games": n,
    "wins": wins,
    "draws": draws,
    "losses": n - wins - draws,
    "decisive_pct": r1(decisive / n * 100.0) if n else 0.0,
    "top_methods": by_method_json,
    "generated": iso_now(),
}
print(json.dumps(summary, indent=2))
```

```text
{
  "player": "redeyesdarknessmetaldrago",
  "games": 40974,
  "wins": 19952,
  "draws": 3125,
  "losses": 17897,
  "decisive_pct": 92.4,
  "top_methods": {
    "mate": {
      "games": 7247,
      "pct": 17.7
    },
    "resign": {
      "games": 16304,
      "pct": 39.8
    },
    "flag": {
      "games": 13941,
      "pct": 34.0
    },
    "abandon": {
      "games": 347,
      "pct": 0.8
    },
    "agree": {
      "games": 111,
      "pct": 0.3
    },
    "repetition": {
      "games": 1620,
      "pct": 4.0
    },
    "insufficient": {
      "games": 477,
      "pct": 1.2
    },
    "stalemate": {
      "games": 317,
      "pct": 0.8
    },
    "flag_vs_material": {
      "games": 600,
      "pct": 1.5
    },
    "other": {
      "games": 10,
      "pct": 0.0
    }
  },
  "generated": "2026-12-03T01:04:17+00:00"
}
```

## Write the payloads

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
    "by_method": by_method_json,
    "outcomes": outcomes_json,
    "by_speed": by_speed,
    "by_color": by_color,
    "signature": signature,
    "archives_scanned": len(archives),
}

out = DATA_DIR / f"{slug}_endings.json"
out.write_text(json.dumps(payload, indent=2) + "\n")
print(out)

slim = {
    "player": canonical,
    "summary": payload["summary"],
    "by_method": payload["by_method"],
    "outcomes": payload["outcomes"],
}
out2 = DATA_DIR / f"{slug}_endings_summary.json"
out2.write_text(json.dumps(slim, indent=2) + "\n")
print(out2)
```

```text
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_endings.json
/Users/hieudoan/git/github.com/hieudoanm/companion.chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_endings_summary.json
```

## Results summary

The final cell prints a compact recap — headline metrics plus the key breakdown
tables — as GitHub-flavoured markdown tables (via `pandas` `to_markdown`, which
needs `tabulate`), so the exported post shows the numbers as real tables.

```python
print(f"{canonical}: {len(endings):,} games, "
      f"{decisive / max(n, 1) * 100:.1f}% decisive")
for m in METHOD_ORDER[:5]:
    if m in by_method:
        print(f"  {m}: {by_method[m]:,} ({by_method[m] / total * 100:.1f}%)")


# --- Markdown recap (rendered as tables in the exported post) ---
import pandas as pd

def _pct(x):
    return f"{x * 100:.1f}%" if x is not None else "-"

print(f"\n### {canonical} — Endings\n")
headline = pd.DataFrame({
    "Metric": ["Games", "Wins", "Draws", "Losses", "Decisive %",
               "Archives scanned"],
    "Value": [f"{n:,}", f"{wins:,}", f"{draws:,}", f"{n - wins - draws:,}",
              f"{decisive / max(n, 1) * 100:.1f}%", f"{len(archives):,}"],
})
print(headline.to_markdown(index=False))

if by_method:
    meth = pd.DataFrame([
        {"Method": m, "Games": by_method[m],
         "Share": f"{by_method[m] / total * 100:.1f}%"}
        for m in METHOD_ORDER if m in by_method])
    print("\n### How games end\n")
    print(meth.to_markdown(index=False))

if signature:
    sig = pd.DataFrame([
        {"Method": s["method"], "Date": s["date"], "Outcome": s["outcome"],
         "Speed": s["speed"], "Colour": s["color"]}
        for s in signature])
    print("\n### Signature endings (most recent per method)\n")
    print(sig.to_markdown(index=False))
```

```text
redeyesdarknessmetaldrago: 40,974 games, 92.4% decisive
  mate: 7,247 (17.7%)
  resign: 16,304 (39.8%)
  flag: 13,941 (34.0%)
  abandon: 347 (0.8%)
  agree: 111 (0.3%)

### redeyesdarknessmetaldrago — Endings

| Metric           | Value   |
|:-----------------|:--------|
| Games            | 40,974  |
| Wins             | 19,952  |
| Draws            | 3,125   |
| Losses           | 17,897  |
| Decisive %       | 92.4%   |
| Archives scanned | 55      |

### How games end

| Method           |   Games | Share   |
|:-----------------|--------:|:--------|
| mate             |    7247 | 17.7%   |
| resign           |   16304 | 39.8%   |
| flag             |   13941 | 34.0%   |
| abandon          |     347 | 0.8%    |
| agree            |     111 | 0.3%    |
| repetition       |    1620 | 4.0%    |
| insufficient     |     477 | 1.2%    |
| stalemate        |     317 | 0.8%    |
| flag_vs_material |     600 | 1.5%    |
| other            |      10 | 0.0%    |

### Signature endings (most recent per method)

| Method           | Date       | Outcome   | Speed   | Colour   |
|:-----------------|:-----------|:----------|:--------|:---------|
| mate             | 2026-12-02 | loss      | bullet  | black    |
| resign           | 2026-12-02 | loss      | bullet  | black    |
| flag             | 2026-12-02 | win       | bullet  | white    |
| abandon          | 2026-11-30 | win       | bullet  | white    |
| agree            | 2026-10-12 | draw      | bullet  | white    |
| repetition       | 2026-12-02 | draw      | bullet  | black    |
| insufficient     | 2026-11-30 | draw      | bullet  | black    |
| stalemate        | 2026-11-28 | draw      | bullet  | black    |
| flag_vs_material | 2026-11-29 | draw      | bullet  | white    |
| other            | 2026-11-26 | loss      | bullet  | black    |
```

## How it works

- `GET /player/{user}/games/archives` lists monthly archives; each archive's
  `games` JSON is scanned in parallel keeping outcome, colour, speed and
  termination per game.
- `outcome_for` classifies from both players' `result` fields; `method_of`
  normalises the loser's result (decisive) or the shared draw-method string into
  the taxonomy.
- Breakdowns: overall methods, method-within-outcome, per-speed and per-colour;
  `signature` keeps the most recent game per method.
- Payloads: `data/<user>_endings.json` (full report) and
  `data/<user>_endings_summary.json` (aggregates only).

Honest gaps: `result` names the method, not the move count — no mate-in-N
distinction; `abandoned` mixes connection losses with rage-quits; games decided
by unrecorded threefold claims never appear; variant games use the same `result`
vocabulary so they fold into the same buckets.
