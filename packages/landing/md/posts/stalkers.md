---
title: 'chess.com Stalkers'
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

```python
import csv
import json
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html import escape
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


def get_json(url):
    req = Request(url, headers={"User-Agent": "chess-stalkers-notebook/0.1"})
    with urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def fmt_date(seconds):
    return datetime.fromtimestamp(
        int(seconds or 0), tz=timezone.utc).strftime("%Y-%m-%d")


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


def opening_name(eco_url):
    slug = (eco_url or "").rstrip("/").rsplit("/", 1)[-1]
    return " ".join(w.capitalize() for w in slug.split("-") if w) or "?"


def outcome_for(user_result, opp_result):
    """Classify a game from the user's perspective using both result fields."""
    if user_result in WIN_RESULTS:
        return "win"
    if opp_result in WIN_RESULTS:
        return "loss"
    if user_result in DRAW_RESULTS or opp_result in DRAW_RESULTS:
        return "draw"
    return "loss"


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
user_lower = canonical.lower()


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


games = []
with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
    for chunk in ex.map(scan_archive, archives):
        games.extend(chunk)
games.sort(key=lambda g: (g["ts"], g["url"]))
for g in games:
    g.pop("ts", None)
print(f"Games analysed: {len(games)}")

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

```text
Player: redeyesdarknessmetaldrago (Hieu Doan)  ratings={'daily': 1273, 'rapid': 2006, 'bullet': 2109, 'blitz': 2046}
Archives to scan: 54
Games analysed: 40866
```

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

# ---------- head-to-head context: record by opponent rating ----------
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
PosixPath('/Users/hieudoan/git/github.com/hieudoanm/chess.com/packages/landing/mars/posts/data/redeyesdarknessmetaldrago_stalkers.json')
```

```python
def pct(x):
    return f"{x * 100:.1f}%" if x is not None else "—"


def wdl_counts(s):
    return (f'<span class="w">{s["wins"]}W</span> '
            f'<span class="d">{s["draws"]}D</span> '
            f'<span class="l">{s["losses"]}L</span>')


def wdl_bar(s):
    t = s["games"] or 1
    segs = [("w", s["wins"]), ("d", s["draws"]), ("l", s["losses"])]
    return ('<div class="bar">' + "".join(
        f'<i class="{c}" style="width:{n / t * 100:.1f}%"></i>'
        for c, n in segs) + "</div>")


def score_bar(score, cls=""):
    return (f'<div class="sbar {cls}">'
            f'<i style="width:{score * 100:.1f}%"></i></div>')


def stat_card(label, value, sub="", cls=""):
    return f"""<div class="card {cls}">
  <div class="label">{escape(label)}</div>
  <div class="big">{value}</div>
  <div class="sub">{sub}</div>
</div>"""


def member_link(username):
    return (f'<a href="https://www.chess.com/member/{escape(username)}" '
            f'target="_blank" rel="noopener">{escape(username)}</a>')


def table(headers, rows):
    head = "".join(f"<th>{escape(h)}</th>" for h in headers)
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>"
                   for r in rows)
    return f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>"


def opening_rows(items):
    return [[escape(o["name"]), str(o["games"]),
             f'<span class="w">{o["wins"]}</span> '
             f'<span class="d">{o["draws"]}</span> '
             f'<span class="l">{o["losses"]}</span>',
             pct(o["score"]), f'{o["share"] * 100:.1f}%']
            for o in items]


def nemesis_rows(items):
    return [[member_link(o["opponent"]), str(o["games"]),
             f'<span class="w">{o["wins"]}</span> '
             f'<span class="d">{o["draws"]}</span> '
             f'<span class="l">{o["losses"]}</span>',
             pct(o["score"]), o["first_date"], o["last_date"]]
            for o in items]


# ---------- assemble ----------
p = payload
t = p["totals"]
parts = ['<div class="stk">']

# header cards
cards = [
    stat_card("Games", f'{t["games"]:,}',
              f'{p["games_count"]:,} analysed'),
    stat_card("Score", pct(t["score"]),
              f'{t["wins"]}W · {t["draws"]}D · {t["losses"]}L'),
    stat_card("Openings", str(p["openings"]["count"]),
              f'top: {escape(p["predictability"]["most_played"])}'),
    stat_card("Predictability", f'{p["predictability"]["score"]:.0f}',
              f'top-5 openings cover {p["predictability"]["top5_share"] * 100:.0f}%'),
]
if p["nemesis"]:
    cards.append(stat_card("Nemesis", escape(p["nemesis"][0]["opponent"]),
                           f'{p["nemesis"][0]["games"]} games · score {pct(p["nemesis"][0]["score"])}',
                           "nem"))
parts.append('<div class="cards">' + "".join(cards) + "</div>")

# openings
parts.append("<section><h2>Opening repertoire (most played)</h2>")
parts.append(table(["Opening", "Games", "W-D-L", "Score", "Share"],
                    opening_rows(p["openings"]["repertoire"])))
parts.append("</section>")

parts.append('<div class="grid">')
parts.append("<section><h2>Best openings</h2>")
parts.append(table(["Opening", "Games", "W-D-L", "Score", "Share"],
                    opening_rows(p["openings"]["best"])))
parts.append("</section>")
parts.append("<section><h2>Worst openings</h2>")
parts.append(table(["Opening", "Games", "W-D-L", "Score", "Share"],
                    opening_rows(p["openings"]["worst"])))
parts.append("</section>")

# time trouble
parts.append("<section><h2>Time trouble</h2><div class='cards'>")
for c, s in p["time_trouble"]["by_class"].items():
    parts.append(stat_card(c, pct(s["score"]),
                           f'{s["games"]} games · {s["wins"]}W {s["draws"]}D {s["losses"]}L'))
lm = p["time_trouble"]["loss_methods"]
lm_total = sum(lm.values()) or 1
lm_html = "".join(
    f'<div class="mrow"><span>{escape(k)}</span>'
    f'<div class="bar"><i class="l" style="width:{v / lm_total * 100:.1f}%"></i></div>'
    f'<b>{v}</b></div>' for k, v in lm.items())
parts.append(stat_card("How losses happen", "",
                       f'{p["time_trouble"]["timeout_losses"]} timeouts '
                       f'of {p["time_trouble"]["total_losses"]} losses'))
parts.append(f'<div class="card wide"><div class="label">Loss methods</div>{lm_html}</div>')
parts.append("</div></section>")

# nemesis
parts.append("<section class='full'><h2>Nemesis — who beats you most</h2>")
if p["nemesis"]:
    parts.append(table(["Opponent", "Games", "W-D-L", "Score", "First", "Last"],
                        nemesis_rows(p["nemesis"])))
else:
    parts.append('<div class="none">No opponent with enough games.</div>')
if p["most_played"]:
    mp = p["most_played"]
    parts.append(f'<div class="sub" style="margin-top:8px">Most played: '
                 f'{member_link(mp["opponent"])} — {mp["games"]} games, '
                 f'score {pct(mp["score"])}</div>')
parts.append("</section>")

# psychology
psy = p["psychology"]
parts.append("<section class='full'><h2>Psychological profile</h2><div class='cards'>")
al = psy["after_loss"]
parts.append(stat_card("After a loss",
                       pct(al["score"]) if al["games"] else "—",
                       f'{al["games"]} games · {al["wins"]}W {al["draws"]}D {al["losses"]}L'))
a2 = psy["after_2plus_losses"]
parts.append(stat_card("After 2+ losses",
                       pct(a2["score"]) if a2["games"] else "—",
                       f'{a2["games"]} games'))
parts.append(stat_card("Win streak", str(psy["best_win_streak"]),
                       "longest"))
parts.append(stat_card("Loss streak", str(psy["worst_loss_streak"]),
                       "longest", "bad"))
md_ = psy["mean_rating_delta"]
parts.append(stat_card("Rating delta / game",
                       f'{md_.get("win", 0):+.1f} / {md_.get("draw", 0):+.1f} / {md_.get("loss", 0):+.1f}',
                       "mean after W / D / L"))
parts.append("</div>")
if psy["biggest_drops"]:
    drop_rows = [[d["date"], member_link(d["opponent"]), d["speed"],
                  f'<span class="l">{d["delta"]:+d}</span>', str(d["rating"])]
                 for d in psy["biggest_drops"]]
    parts.append("<h2>Biggest rating collapses</h2>")
    parts.append(table(["Date", "Opponent", "Speed", "Δ rating", "Rating"],
                        drop_rows))
parts.append("</section>")

# rating bands + upsets
parts.append("<section class='full'><h2>Head-to-head context</h2>")
parts.append(table(["Opponent rating", "Games", "W-D-L", "Score"],
                    [[b["band"], str(b["games"]),
                      f'<span class="w">{b["wins"]}</span> '
                      f'<span class="d">{b["draws"]}</span> '
                      f'<span class="l">{b["losses"]}</span>',
                      pct(b["score"])]
                     for b in p["by_rating_band"]]))
ur = p["upset_record"]
parts.append(f'<div class="sub" style="margin-top:8px">vs higher-rated opponents: '
             f'{ur["games"]} games, score {pct(ur["score"])} '
             f'(avg gap {ur.get("avg_rating_gap") or "—"} pts)</div>')
parts.append("</section>")

# accuracy
acc = p["accuracy"]
parts.append("<section><h2>Accuracy (sparse)</h2>")
if acc["games"]:
    parts.append(f'<div class="sub">{acc["games"]} games with accuracy data — '
                 f'mean {acc["mean"]}, sloppy (&lt;70): {acc["sloppy"]}</div>')
    parts.append(table(["Outcome", "Mean accuracy"],
                        [[o, str(acc["by_outcome"].get(o))]
                         for o in ("win", "draw", "loss")]))
else:
    parts.append('<div class="none">No accuracy data published for these games.</div>')
parts.append("</section></div>")

html = "".join(parts)

STYLE = """<style>
.stk { font: 14px/1.5 system-ui, sans-serif; color: #e6e8ee; background: #0f1115; padding: 12px; border-radius: 12px; }
.stk .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-bottom: 12px; }
.stk .card { background: #171a21; border: 1px solid #262b36; border-radius: 12px; padding: 12px 14px; }
.stk .card.nem { border-color: #f87171; }
.stk .card.bad { border-color: #f87171; }
.stk .card.wide { grid-column: 1 / -1; }
.stk .label { color: #8b93a3; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; }
.stk .big { font-size: 22px; font-weight: 700; margin-top: 4px; }
.stk .sub { color: #8b93a3; font-size: 12px; margin-top: 6px; }
.stk .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 12px; }
.stk section { background: #171a21; border: 1px solid #262b36; border-radius: 12px; padding: 12px 14px; margin-bottom: 12px; }
.stk section.full { grid-column: 1 / -1; }
.stk h2 { font-size: 13px; color: #8b93a3; text-transform: uppercase; letter-spacing: .06em; margin: 0 0 8px; }
.stk table { width: 100%; border-collapse: collapse; font-size: 13px; white-space: nowrap; }
.stk th { color: #8b93a3; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; text-align: left; padding: 6px 8px; border-bottom: 1px solid #262b36; }
.stk td { padding: 6px 8px; border-bottom: 1px solid #262b36; }
.stk tr:last-child td { border-bottom: none; }
.stk td a { color: #e6e8ee; text-decoration: none; }
.stk td a:hover { color: #60a5fa; }
.stk .w { color: #4ade80; } .stk .d { color: #facc15; } .stk .l { color: #f87171; }
.stk .bar { display: flex; height: 8px; border-radius: 6px; background: #262b36; overflow: hidden; margin-top: 6px; }
.stk .bar i { display: block; height: 100%; }
.stk .bar i.w { background: #4ade80; } .stk .bar i.d { background: #facc15; } .stk .bar i.l { background: #f87171; }
.stk .sbar { height: 6px; border-radius: 4px; background: #262b36; overflow: hidden; margin-top: 6px; }
.stk .sbar i { display: block; height: 100%; background: #60a5fa; }
.stk .mrow { display: flex; align-items: center; gap: 10px; padding: 4px 0; font-size: 13px; }
.stk .mrow span { width: 90px; color: #8b93a3; }
.stk .mrow .bar { flex: 1; margin: 0; }
.stk .mrow b { width: 40px; text-align: right; }
.stk .none { color: #8b93a3; }
</style>"""
from IPython.display import HTML, display
display(HTML(STYLE + html))
```

<div><div><div>
  <div>Games</div>
  <div>40,866</div>
  <div>40,866 analysed</div>
</div><div>
  <div>Score</div>
  <div>52.5%</div>
  <div>19897W · 3121D · 17848L</div>
</div><div>
  <div>Openings</div>
  <div>1836</div>
  <div>top: Modern Defense With 1 E4 2.d4 Bg7 3.nf3</div>
</div><div>
  <div>Predictability</div>
  <div>13</div>
  <div>top-5 openings cover 21%</div>
</div><div>
  <div>Nemesis</div>
  <div>ashwinikumar1081</div>
  <div>8 games · score 0.0%</div>
</div></div><h2>Opening repertoire (most played)</h2><table><thead><tr><th>Opening</th><th>Games</th><th>W-D-L</th><th>Score</th><th>Share</th></tr></thead><tbody><tr><td>Modern Defense With 1 E4 2.d4 Bg7 3.nf3</td><td>2366</td><td><span>1099</span> <span>173</span> <span>1094</span></td><td>50.1%</td><td>5.8%</td></tr><tr><td>Nimzowitsch Larsen Attack Modern Variation 2.bb2 Nc6</td><td>2035</td><td><span>997</span> <span>149</span> <span>889</span></td><td>52.6%</td><td>5.0%</td></tr><tr><td>Modern Defense Standard Line</td><td>1398</td><td><span>611</span> <span>93</span> <span>694</span></td><td>47.0%</td><td>3.4%</td></tr><tr><td>Nimzowitsch Larsen Attack Classical Variation 2.bb2 C5</td><td>1376</td><td><span>737</span> <span>101</span> <span>538</span></td><td>57.2%</td><td>3.4%</td></tr><tr><td>Modern Defense With 1 D4 2.c4 Bg7 3.nc3</td><td>1267</td><td><span>581</span> <span>104</span> <span>582</span></td><td>50.0%</td><td>3.1%</td></tr><tr><td>Nimzowitsch Larsen Attack Classical Variation 2.bb2 E6</td><td>1150</td><td><span>586</span> <span>105</span> <span>459</span></td><td>55.5%</td><td>2.8%</td></tr><tr><td>Nimzowitsch Larsen Attack Classical Variation 2.bb2 Nf6</td><td>1145</td><td><span>571</span> <span>110</span> <span>464</span></td><td>54.7%</td><td>2.8%</td></tr><tr><td>Nimzowitsch Larsen Attack Classical Variation 2.bb2</td><td>1091</td><td><span>546</span> <span>72</span> <span>473</span></td><td>53.3%</td><td>2.7%</td></tr><tr><td>Nimzowitsch Larsen Attack Classical Variation 2.bb2 C6</td><td>1046</td><td><span>524</span> <span>103</span> <span>419</span></td><td>55.0%</td><td>2.6%</td></tr><tr><td>Reti Opening Kingside Fianchetto Variation 2.e4 Bg7</td><td>992</td><td><span>457</span> <span>80</span> <span>455</span></td><td>50.1%</td><td>2.4%</td></tr><tr><td>Modern Defense With 1 E4 2.nc3 Bg7</td><td>745</td><td><span>358</span> <span>52</span> <span>335</span></td><td>51.5%</td><td>1.8%</td></tr><tr><td>Nimzowitsch Larsen Attack Modern Variation 2.bb2 D6 3.g3</td><td>666</td><td><span>367</span> <span>56</span> <span>243</span></td><td>59.3%</td><td>1.6%</td></tr><tr><td>Nimzowitsch Larsen Attack English Variation 2.bb2 Nc6</td><td>641</td><td><span>334</span> <span>49</span> <span>258</span></td><td>55.9%</td><td>1.6%</td></tr><tr><td>Nimzowitsch Larsen Attack English Variation 2.bb2</td><td>624</td><td><span>312</span> <span>52</span> <span>260</span></td><td>54.2%</td><td>1.5%</td></tr><tr><td>Nimzowitsch Larsen Attack</td><td>558</td><td><span>267</span> <span>34</span> <span>257</span></td><td>50.9%</td><td>1.4%</td></tr></tbody></table><div><h2>Best openings</h2><table><thead><tr><th>Opening</th><th>Games</th><th>W-D-L</th><th>Score</th><th>Share</th></tr></thead><tbody><tr><td>Italian Game Two Knights Modern Bishops Opening 4...be7 5.c3 O O</td><td>10</td><td><span>9</span> <span>0</span> <span>1</span></td><td>90.0%</td><td>0.0%</td></tr><tr><td>London System 3...bf5 4.e3 E6</td><td>12</td><td><span>10</span> <span>1</span> <span>1</span></td><td>87.5%</td><td>0.0%</td></tr><tr><td>Center Game Accepted Normal Variation</td><td>15</td><td><span>13</span> <span>0</span> <span>2</span></td><td>86.7%</td><td>0.0%</td></tr><tr><td>Giuoco Piano Game Giuoco Pianissimo Italian Four Knights Variation 5...o O</td><td>23</td><td><span>19</span> <span>1</span> <span>3</span></td><td>84.8%</td><td>0.1%</td></tr><tr><td>Kings Gambit Declined Falkbeer Countergambit</td><td>13</td><td><span>11</span> <span>0</span> <span>2</span></td><td>84.6%</td><td>0.0%</td></tr><tr><td>Kings Pawn Opening Kings Knight Variation 2...nc6 3.d3</td><td>17</td><td><span>13</span> <span>1</span> <span>3</span></td><td>79.4%</td><td>0.0%</td></tr><tr><td>Queens Pawn Opening Zukertort Variation 2...bf5 3.e3 E6</td><td>26</td><td><span>19</span> <span>2</span> <span>5</span></td><td>76.9%</td><td>0.1%</td></tr><tr><td>Alekhines Defense Scandinavian Variation 3.exd5 Nxd5</td><td>21</td><td><span>14</span> <span>4</span> <span>3</span></td><td>76.2%</td><td>0.1%</td></tr><tr><td>Reti Opening Kingside Fianchetto Variation 2.g3 Bg7</td><td>10</td><td><span>7</span> <span>1</span> <span>2</span></td><td>75.0%</td><td>0.0%</td></tr><tr><td>Nimzowitsch Larsen Attack Modern Variation</td><td>21</td><td><span>15</span> <span>1</span> <span>5</span></td><td>73.8%</td><td>0.1%</td></tr></tbody></table><h2>Worst openings</h2><table><thead><tr><th>Opening</th><th>Games</th><th>W-D-L</th><th>Score</th><th>Share</th></tr></thead><tbody><tr><td>Ruy Lopez Opening Morphy Defense Exchange Lutikov Variation</td><td>14</td><td><span>3</span> <span>0</span> <span>11</span></td><td>21.4%</td><td>0.0%</td></tr><tr><td>Modern Defense With 1 E4 2.bc4 Bg7 3.qf3</td><td>13</td><td><span>3</span> <span>0</span> <span>10</span></td><td>23.1%</td><td>0.0%</td></tr><tr><td>Reti Opening Nimzo Larsen Variation 2...b6 3.bb2 Bb7 4.e3</td><td>11</td><td><span>3</span> <span>0</span> <span>8</span></td><td>27.3%</td><td>0.0%</td></tr><tr><td>Torre Attack Fianchetto Defense 4.c3 B6 5.nbd2 Bb7 6.e3</td><td>11</td><td><span>2</span> <span>2</span> <span>7</span></td><td>27.3%</td><td>0.0%</td></tr><tr><td>Modern Defense With 1 D4...3.bf4 D6 4.e3 Nf6</td><td>19</td><td><span>4</span> <span>3</span> <span>12</span></td><td>28.9%</td><td>0.1%</td></tr><tr><td>Indian Game Knights Variation...4.bg2 G6 5.o O Bg7</td><td>12</td><td><span>3</span> <span>1</span> <span>8</span></td><td>29.2%</td><td>0.0%</td></tr><tr><td>Caro Kann Defense Exchange Variation 3...cxd5 4.nf3 Nc6</td><td>10</td><td><span>3</span> <span>0</span> <span>7</span></td><td>30.0%</td><td>0.0%</td></tr><tr><td>Scotch Game Scotch Gambit London Defense 5.c3 Dxc3 6.bxc3</td><td>10</td><td><span>3</span> <span>0</span> <span>7</span></td><td>30.0%</td><td>0.0%</td></tr><tr><td>Kings Indian Attack Yugoslav Variation...6.d3 H6 7.nbd2 E6 8.o O</td><td>13</td><td><span>2</span> <span>4</span> <span>7</span></td><td>30.8%</td><td>0.0%</td></tr><tr><td>Birds Opening 1...g6 2.nf3 Bg7 3.g3</td><td>16</td><td><span>4</span> <span>2</span> <span>10</span></td><td>31.2%</td><td>0.0%</td></tr></tbody></table><h2>Time trouble</h2><div><div>
  <div>bullet</div>
  <div>52.2%</div>
  <div>33319 games · 16229W 2358D 14732L</div>
</div><div>
  <div>blitz</div>
  <div>53.1%</div>
  <div>6652 games · 3202W 660D 2790L</div>
</div><div>
  <div>rapid</div>
  <div>56.9%</div>
  <div>822 games · 420W 95D 307L</div>
</div><div>
  <div>daily</div>
  <div>100.0%</div>
  <div>3 games · 3W 0D 0L</div>
</div><div>
  <div>-</div>
  <div>67.1%</div>
  <div>70 games · 43W 8D 19L</div>
</div><div>
  <div>How losses happen</div>
  <div></div>
  <div>4692 timeouts of 17848 losses</div>
</div><div><div>Loss methods</div><div><span>resigned</span><div><i></i></div><b>9477</b></div><div><span>timeout</span><div><i></i></div><b>4692</b></div><div><span>checkmated</span><div><i></i></div><b>3598</b></div><div><span>abandoned</span><div><i></i></div><b>71</b></div><div><span>other</span><div><i></i></div><b>10</b></div></div></div><h2>Nemesis — who beats you most</h2><table><thead><tr><th>Opponent</th><th>Games</th><th>W-D-L</th><th>Score</th><th>First</th><th>Last</th></tr></thead><tbody><tr><td><a href="https://www.chess.com/member/ashwinikumar1081" rel="noopener noreferrer">ashwinikumar1081</a></td><td>8</td><td><span>0</span> <span>0</span> <span>8</span></td><td>0.0%</td><td>2022-10-06</td><td>2023-07-25</td></tr><tr><td><a href="https://www.chess.com/member/davidammi" rel="noopener noreferrer">davidammi</a></td><td>7</td><td><span>0</span> <span>0</span> <span>7</span></td><td>0.0%</td><td>2024-07-24</td><td>2026-11-24</td></tr><tr><td><a href="https://www.chess.com/member/studenteyasmin" rel="noopener noreferrer">studenteyasmin</a></td><td>6</td><td><span>0</span> <span>0</span> <span>6</span></td><td>0.0%</td><td>2022-04-21</td><td>2022-12-25</td></tr><tr><td><a href="https://www.chess.com/member/bekim009" rel="noopener noreferrer">bekim009</a></td><td>6</td><td><span>0</span> <span>0</span> <span>6</span></td><td>0.0%</td><td>2025-04-27</td><td>2026-11-16</td></tr><tr><td><a href="https://www.chess.com/member/Alex_kot" rel="noopener noreferrer">Alex_kot</a></td><td>6</td><td><span>0</span> <span>0</span> <span>6</span></td><td>0.0%</td><td>2025-08-23</td><td>2026-02-24</td></tr><tr><td><a href="https://www.chess.com/member/dritjonhoxha" rel="noopener noreferrer">dritjonhoxha</a></td><td>5</td><td><span>0</span> <span>0</span> <span>5</span></td><td>0.0%</td><td>2021-11-24</td><td>2026-11-25</td></tr><tr><td><a href="https://www.chess.com/member/woodstret2" rel="noopener noreferrer">woodstret2</a></td><td>5</td><td><span>0</span> <span>0</span> <span>5</span></td><td>0.0%</td><td>2023-04-20</td><td>2023-04-20</td></tr><tr><td><a href="https://www.chess.com/member/anandpaxon" rel="noopener noreferrer">anandpaxon</a></td><td>5</td><td><span>0</span> <span>0</span> <span>5</span></td><td>0.0%</td><td>2024-01-22</td><td>2026-04-06</td></tr><tr><td><a href="https://www.chess.com/member/Dexo_Chess" rel="noopener noreferrer">Dexo_Chess</a></td><td>5</td><td><span>0</span> <span>0</span> <span>5</span></td><td>0.0%</td><td>2026-03-06</td><td>2026-06-04</td></tr><tr><td><a href="https://www.chess.com/member/Amnay86" rel="noopener noreferrer">Amnay86</a></td><td>5</td><td><span>0</span> <span>0</span> <span>5</span></td><td>0.0%</td><td>2026-06-03</td><td>2026-11-14</td></tr></tbody></table><div>Most played: <a href="https://www.chess.com/member/wannabeeplayer" rel="noopener noreferrer">wannabeeplayer</a> — 62 games, score 79.8%</div><h2>Psychological profile</h2><div><div>
  <div>After a loss</div>
  <div>48.5%</div>
  <div>17847 games · 8660W 1245D 7942L</div>
</div><div>
  <div>After 2+ losses</div>
  <div>0.0%</div>
  <div>7942 games</div>
</div><div>
  <div>Win streak</div>
  <div>16</div>
  <div>longest</div>
</div><div>
  <div>Loss streak</div>
  <div>15</div>
  <div>longest</div>
</div><div>
  <div>Rating delta / game</div>
  <div>+7.7 / -0.1 / -8.3</div>
  <div>mean after W / D / L</div>
</div></div><h2>Biggest rating collapses</h2><table><thead><tr><th>Date</th><th>Opponent</th><th>Speed</th><th>Δ rating</th><th>Rating</th></tr></thead><tbody><tr><td>2023-04-03</td><td><a href="https://www.chess.com/member/jonathinkennedy" rel="noopener noreferrer">jonathinkennedy</a></td><td>-</td><td><span>-599</span></td><td>693</td></tr><tr><td>2023-04-24</td><td><a href="https://www.chess.com/member/VyNguyen23" rel="noopener noreferrer">VyNguyen23</a></td><td>-</td><td><span>-547</span></td><td>745</td></tr><tr><td>2025-03-18</td><td><a href="https://www.chess.com/member/tjameas" rel="noopener noreferrer">tjameas</a></td><td>blitz</td><td><span>-538</span></td><td>1565</td></tr><tr><td>2022-10-26</td><td><a href="https://www.chess.com/member/karthikprabhu1997" rel="noopener noreferrer">karthikprabhu1997</a></td><td>blitz</td><td><span>-487</span></td><td>1333</td></tr><tr><td>2023-07-10</td><td><a href="https://www.chess.com/member/Bibi52" rel="noopener noreferrer">Bibi52</a></td><td>blitz</td><td><span>-398</span></td><td>1605</td></tr></tbody></table><h2>Head-to-head context</h2><table><thead><tr><th>Opponent rating</th><th>Games</th><th>W-D-L</th><th>Score</th></tr></thead><tbody><tr><td>&lt;1500</td><td>2768</td><td><span>1827</span> <span>137</span> <span>804</span></td><td>68.5%</td></tr><tr><td>1500-1700</td><td>8650</td><td><span>4445</span> <span>537</span> <span>3668</span></td><td>54.5%</td></tr><tr><td>1700-1800</td><td>3803</td><td><span>1760</span> <span>253</span> <span>1790</span></td><td>49.6%</td></tr><tr><td>1800-1900</td><td>3101</td><td><span>1448</span> <span>262</span> <span>1391</span></td><td>50.9%</td></tr><tr><td>1900-2000</td><td>5652</td><td><span>3000</span> <span>482</span> <span>2170</span></td><td>57.3%</td></tr><tr><td>2000-2100</td><td>10202</td><td><span>4913</span> <span>890</span> <span>4399</span></td><td>52.5%</td></tr><tr><td>2100-2200</td><td>5527</td><td><span>2131</span> <span>448</span> <span>2948</span></td><td>42.6%</td></tr><tr><td>2200+</td><td>1163</td><td><span>373</span> <span>112</span> <span>678</span></td><td>36.9%</td></tr></tbody></table><div>vs higher-rated opponents: 16260 games, score 32.0% (avg gap 43 pts)</div><h2>Accuracy (sparse)</h2><div>937 games with accuracy data — mean 74.2, sloppy (&lt;70): 291</div><table><thead><tr><th>Outcome</th><th>Mean accuracy</th></tr></thead><tbody><tr><td>win</td><td>79.2</td></tr><tr><td>draw</td><td>83.4</td></tr><tr><td>loss</td><td>70.7</td></tr></tbody></table></div></div>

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
  report) and `data/<user>_stalkers_summary.json` (aggregates only).

Honest gaps vs chessstalker.com: no engine evaluations exist in the public API,
so "common blunders" cannot be counted — per-game accuracies are used where
chess.com publishes them (a small minority of games). There is no move-level
data in the aggregate, so no Twin Bot and no deep psychological modelling; the
FIDE/OTB database and Lichess sources are out of scope. The original mini-app
scripts this notebook mirrors live in the profile repo under
`page/mini-apps/chess/`.
