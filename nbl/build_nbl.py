#!/usr/bin/env python3
"""
JTT NBL build — turns the nblR CSV dumps (box_player.csv, results.csv) into the NBA-tool data
format so the NBL reuses the basketball shell/scoring/signals.

Reads (written by fetch_nbl.R):
  NBL/data/box_player.csv   per-player per-match box scores (nblR nbl_box_player)
  NBL/data/results.csv      match results + schedule (nblR nbl_results wide)

Emits (NBA-tool shapes) into NBL/data/:
  gamelogs_YYYY.json  per-season flat rows [{Year,Date,MatchId,PlayerId,Player,Team,Opp,home,starter,pos,points,...,pra,stocks}]
  players.json        aggregated per player [{playerId,name,team,teamFull,position,pos5,games,role,points,rebounds,...}]
  teams.json          per team for/against averages [{team,teamFull,games,points,points_a,...}]
  results.json        completed games [{season,gameId,date,home,away,hs,as}]
  fixture.json        upcoming games [{home,away,date,venue,gw}]
  meta.json           tool meta {league,label,seasons,currentSeason,gamelogFiles,...}
"""
import sys
import csv, json, os, re, unicodedata, datetime
from collections import defaultdict

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")

# The source renames clubs between seasons and even between feeds: the Breakers are "Breakers" in
# the 2024-25 results, "NZL" in 2025-26, and "NZ Breakers" in the 2026-27 box scores. Left alone
# that splits one club into three, so teams.json lists 11 clubs for a 10-team league and every
# rank and DVP average is computed against a phantom opponent.
CODE_ALIAS = {
    "nzbreakers": "NZL", "breakers": "NZL", "newzealandbreakers": "NZL",
    "southeastmelbournephoenix": "SEM", "phoenix": "SEM",
    "tasmaniajackjumpers": "TAS", "jackjumpers": "TAS",
}
def canon(code):
    if not code:
        return code
    k = "".join(ch for ch in str(code).lower() if ch.isalnum())
    return CODE_ALIAS.get(k, code)


def fold(name):
    # books and box scores disagree on accents and punctuation (Dell'Orso, accented imports)
    import unicodedata
    n = unicodedata.normalize("NFD", str(name or ""))
    return "".join(ch for ch in n if unicodedata.category(ch) != "Mn" and ch.isalnum()).lower()


def norm(s):
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode("ascii")
    return "".join(c for c in s.lower() if c.isalnum())

def end_year(season):  # "2025-2026" -> "2026"
    m = re.findall(r"\d{4}", str(season or ""))
    return m[-1] if m else "0"

def to_min(v):  # "28:37" -> 28.6
    v = str(v or "").strip()
    if ":" in v:
        try:
            mm, ss = v.split(":")[:2]; return round(int(mm) + int(ss) / 60.0, 1)
        except Exception: return None
    try: return round(float(v), 1)
    except Exception: return None

def num(v):
    try:
        f = float(v); return int(f) if f == int(f) else round(f, 2)
    except Exception: return None

POS5 = {"PG": "G", "SG": "G", "G": "G", "GRD": "G", "GUARD": "G",
        "SF": "F", "PF": "F", "F": "F", "FWD": "F", "FORWARD": "F",
        "C": "C", "CEN": "C", "CENTRE": "C", "CENTER": "C"}
def pos_norm(p):
    p = str(p or "").upper().replace("/", "").strip()
    for k in (p, p[:2], p[:1]):
        if k in POS5: return POS5[k]
    return "F"

def load_csv(name):
    p = os.path.join(DATA, name)
    with open(p, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))

# Columns the Genius feed always carried and this build ignored until now. foulsDrawn is the one
# that matters most - it is what earns free throws, and free throws are points. The rest describe
# where a player's points actually come from, which the tool can correlate against a market.
NEW_STATS = ("foulsDrawn", "twosMade", "twosAtt", "paintPts", "fastBreakPts",
             "secondChancePts", "blocksAgainst", "eff")


FORM_N = 5            # "last 5", as the NBA build writes it
LINEUP_WINDOW = 10    # a rotation is read off a club's last ten games
TEAM_STATS = ("points", "rebounds", "assists", "threes", "threesAtt", "fgm", "fga", "ftm", "fta", "oreb")

def team_form(rows, n=FORM_N, full=None, logo=None):
    """teams_form.json: each club's last `n` games, for and against, in teams.json's own shape.

    The NBL shipped no such file, so every "Last 5" on the page fell back to the two-season
    averages in teams.json and said nothing about how a club is going now. `rows` are game-log
    rows from any number of seasons; a club's last n games are its last n by date, so a new
    season's first round is still five games and not one."""
    full, logo = full or {}, logo or {}
    tot, date_of, sides = defaultdict(lambda: defaultdict(float)), {}, defaultdict(set)
    for r in rows:
        key = (r["MatchId"], r["Team"])
        date_of[r["MatchId"]] = r["Date"]; sides[r["MatchId"]].add(r["Team"])
        for s in TEAM_STATS:
            if r.get(s) is not None: tot[key][s] += r[s]
    games = defaultdict(list)
    for (mid, tm) in tot:
        games[tm].append((date_of[mid], str(mid)))
    out = []
    for tm in sorted(games):
        last = sorted(games[tm])[-n:]
        row = {"team": tm, "teamFull": full.get(tm, tm), "games": len(last)}
        for s in TEAM_STATS:
            f = a = 0.0
            for _, mid in last:
                mid_key = next(k for k in tot if str(k[0]) == mid and k[1] == tm)
                f += tot[mid_key].get(s, 0.0)
                opp = [x for x in sides[mid_key[0]] if x != tm]
                if opp: a += tot[(mid_key[0], opp[0])].get(s, 0.0)
            row[s] = round(f / len(last), 2); row[s + "_a"] = round(a / len(last), 2)
        row["through"] = last[-1][0]
        if logo.get(tm): row["logo"] = logo[tm]
        out.append(row)
    return out

def lineups(rows, window=LINEUP_WINDOW):
    """lineups.json: who has started and how long he has played over a club's last `window`
    games - the same rows the NBA build writes, so the page's projected five reads either.
    Not a confirmed five: the NBL publishes none before tip-off."""
    by_team = defaultdict(set); date_of = {}
    for r in rows:
        by_team[r["Team"]].add(r["MatchId"]); date_of[r["MatchId"]] = r["Date"]
    out = []
    for tm in sorted(by_team):
        keep = set(sorted(by_team[tm], key=lambda m: (date_of[m], str(m)))[-window:])
        acc = {}
        for r in rows:
            if r["Team"] != tm or r["MatchId"] not in keep or not (r.get("minutes") or 0) > 0:
                continue
            d = acc.setdefault(r["Player"], {"pid": r.get("PlayerId"), "g": 0, "st": 0, "min": 0.0, "pos": []})
            d["g"] += 1; d["st"] += 1 if r.get("starter") else 0; d["min"] += r["minutes"]; d["pos"].append(r.get("pos") or "")
        ranked = sorted(acc.items(), key=lambda kv: (-(kv[1]["st"] / len(keep)), -(kv[1]["min"] / kv[1]["g"]), kv[0]))
        depth = 0
        for name, d in ranked:
            if d["min"] / d["g"] < 5:                    # deep bench: not part of a rotation
                continue
            depth += 1
            out.append({"team": tm, "player": name, "playerId": d["pid"],
                        "position": max(set(d["pos"]), key=d["pos"].count) if d["pos"] else "",
                        "depth": depth,
                        # share of the CLUB'S games he started, so a man back from injury who has
                        # started both his games is not ranked above the five who started all ten
                        "starterPct": round(d["st"] / len(keep), 3),
                        "minAvg": round(d["min"] / d["g"], 1), "games": d["g"]})
    return out

def selftest():
    R = lambda mid, date, tm, pl, st, mins, pts: {"MatchId": mid, "Date": date, "Team": tm, "Player": pl, "PlayerId": pl,
        "starter": st, "minutes": mins, "pos": "G", "points": pts, "rebounds": 5, "assists": 2, "threes": 1,
        "threesAtt": 3, "fgm": 4, "fga": 9, "ftm": 2, "fta": 2, "oreb": 1}
    rows = []
    for i in range(7):                                   # seven games A v B; A scores 80+i, B 70
        d = "2026-11-%02d" % (i + 1)
        rows += [R(i, d, "A", "a1", 1, 30, 50 + i), R(i, d, "A", "a2", 1 if i < 6 else 0, 20, 30), R(i, d, "A", "a3", 0, 3, 0),
                 R(i, d, "B", "b1", 1, 35, 70)]
    rows.append(R(6, "2026-11-07", "A", "a4", 1, 25, 0))  # a4 has started his only game
    tf = {t["team"]: t for t in team_form(rows)}
    assert tf["A"]["games"] == 5 and tf["A"]["points"] == round((82 + 83 + 84 + 85 + 86) / 5, 2), tf["A"]
    assert tf["A"]["points_a"] == 70 and tf["B"]["points_a"] == tf["A"]["points"] and tf["A"]["through"] == "2026-11-07"
    lu = [x for x in lineups(rows) if x["team"] == "A"]
    assert [x["player"] for x in lu] == ["a1", "a2", "a4"], lu          # a3 plays three minutes: left out
    assert lu[0]["starterPct"] == 1.0 and lu[1]["starterPct"] == round(6 / 7, 3) and lu[2]["starterPct"] == round(1 / 7, 3)
    assert lu[0]["minAvg"] == 30.0 and lu[2]["games"] == 1 and lu[0]["depth"] == 1
    print("NBL selftest: team form and line-ups - OK")

def main():
    if "--selftest" in sys.argv:
        return selftest()
    box = load_csv("box_player.csv")
    res = load_csv("results.csv")

    # canonical team map from results (full name -> nickname/logo), the cleanest source
    tmap = {}   # norm(full) -> {code, full, logo}
    for r in res:
        for side in ("home", "away"):
            full = r.get(side + "_team_name"); nick = r.get(side + "_team_nickname")
            logo = r.get(side + "_team_team_logo") or r.get(side + "_team_external_team_logo")
            if full and nick:
                tmap[norm(full)] = {"code": canon(nick), "full": full, "logo": logo or None}
    def team_of(full, short):
        t = tmap.get(norm(full)) or tmap.get(norm(short)) or {"code": (short or full or "?"), "full": full or short, "logo": None}
        return dict(t, code=canon(t["code"]))

    # match_id -> date + status
    mmeta = {}
    for r in res:
        mid = r.get("match_id")
        if mid:
            mmeta[mid] = {"date": (r.get("match_time_utc") or "")[:10], "status": r.get("match_status"),
                          "venue": r.get("venue_name"), "season": r.get("season")}

    # ---- gamelogs ----
    by_season = defaultdict(list)
    for b in box:
        mid = b.get("match_id"); mm = mmeta.get(mid, {})
        yr = end_year(b.get("season"))
        t = team_of(b.get("team_name"), b.get("team_short_name"))
        o = team_of(b.get("opp_name"), b.get("opp_short_name"))
        pts, reb, ast = num(b.get("points")), num(b.get("rebounds_total")), num(b.get("assists"))
        stl, blk = num(b.get("steals")), num(b.get("blocks"))
        fn = (b.get("first_name") or "").strip(); ln = (b.get("family_name") or "").strip()
        name = (fn + " " + ln).strip() or (b.get("name") or b.get("scoreboard_name") or "").strip()
        row = {
            "Year": yr, "Date": mm.get("date") or "", "MatchId": mid,
            "PlayerId": b.get("player_id"), "Player": name,
            "Team": t["code"], "Opp": o["code"],
            "home": 1 if str(b.get("home_away")).startswith("1") else 0,
            "starter": 1 if str(b.get("starter")) in ("1", "1.0", "True", "true") else 0,
            "pos": pos_norm(b.get("playing_position")),
            "points": pts, "rebounds": reb, "assists": ast,
            "threes": num(b.get("three_pointers_made")), "threesAtt": num(b.get("three_pointers_attempted")),
            "fgm": num(b.get("field_goals_made")), "fga": num(b.get("field_goals_attempted")),
            "ftm": num(b.get("free_throws_made")), "fta": num(b.get("free_throws_attempted")),
            "oreb": num(b.get("rebounds_offensive")), "dreb": num(b.get("rebounds_defensive")),
            "steals": stl, "blocks": blk, "turnovers": num(b.get("turnovers")),
            "fouls": num(b.get("fouls_personal")), "plusMinus": num(b.get("plus_minus")),
            "minutes": to_min(b.get("minutes")),
            "foulsDrawn": num(b.get("fouls_on")),
            "twosMade": num(b.get("two_pointers_made")), "twosAtt": num(b.get("two_pointers_attempted")),
            "paintPts": num(b.get("points_in_the_paint")),
            "fastBreakPts": num(b.get("points_fast_break")),
            "secondChancePts": num(b.get("points_second_chance")),
            "blocksAgainst": num(b.get("blocks_received")),
            "eff": num(b.get("efficiency")),
        }
        if not globals().get("_UNMAPPED_LOGGED"):
            globals()["_UNMAPPED_LOGGED"] = True
            used = {"match_id", "player_id", "season", "home_away", "starter", "playing_position",
                    "three_pointers_made", "three_pointers_attempted", "field_goals_made",
                    "field_goals_attempted", "free_throws_made", "free_throws_attempted",
                    "rebounds_offensive", "rebounds_defensive", "turnovers", "fouls_personal",
                    "plus_minus", "minutes", "points", "rebounds_total", "assists", "steals", "blocks",
                    "first_name", "family_name", "name", "fouls_on", "two_pointers_made",
                    "two_pointers_attempted", "points_in_the_paint", "points_fast_break",
                    "points_second_chance", "blocks_received", "efficiency",
                    "team_name", "team_short_name", "opp_name", "opp_short_name"}
            spare = sorted(k for k in b.keys() if k not in used and not str(k).startswith("_"))
            if spare:
                print("  [nbl] box columns available but not read: " + ", ".join(spare))

        p, r_, a = pts or 0, reb or 0, ast or 0
        row["pra"] = p + r_ + a; row["pr"] = p + r_; row["pa"] = p + a; row["ra"] = r_ + a
        row["stocks"] = (stl or 0) + (blk or 0)
        if row["Date"]:
            by_season[yr].append(row)

    # ---- players aggregate (from the most recent 2 seasons) ----
    seasons = sorted(by_season.keys())
    GL_N, AGG_N = 3, 2
    gl_seasons = seasons[-GL_N:] if len(seasons) >= GL_N else seasons   # gamelog history (>= 2 seasons)
    recent = seasons[-AGG_N:] if len(seasons) >= AGG_N else seasons     # player/team aggregates = current form
    # Keyed by player, not player+club. Keying by both meant anyone who changed clubs - or is back
    # from overseas with one game so far - had fewer than 3 games under each key and vanished,
    # which is how 7 players with posted odds (Taran Armstrong, Skylar Mays, Jacob Rigoni...)
    # were missing from players.json. His club is wherever he played most recently.
    pacc = {}
    cur_season = seasons[-1] if seasons else None
    for yr in recent:
        for r in sorted(by_season[yr], key=lambda x: x["Date"]):
            # Keyed by NAME, not PlayerId: the source issues the same player a new id each
            # season (137 players carry two ids across 2026-27), so keying by id split every
            # one of them in half - Fabijan Krslovic became a 27-game and a 9-game Melbourne player.
            k = fold(r["Player"])
            d = pacc.setdefault(k, {"name": r["Player"], "team": r["Team"], "pid": r["PlayerId"],
                                    "pos": [], "g": 0, "st": 0, "sum": defaultdict(float),
                                    "last": "", "cur": 0})
            d["g"] += 1; d["st"] += r["starter"]; d["pos"].append(r["pos"])
            if r["Date"] >= d["last"]:
                d["last"] = r["Date"]; d["team"] = r["Team"]; d["name"] = r["Player"]; d["pid"] = r["PlayerId"]
            if yr == cur_season:
                d["cur"] += 1
            for s_ in ("points", "rebounds", "assists", "threes", "threesAtt", "fgm", "fga", "ftm", "fta",
                       "oreb", "dreb", "steals", "blocks", "turnovers", "minutes") + NEW_STATS:
                if r.get(s_) is not None: d["sum"][s_] += r[s_]
    tfull = {v["code"]: v["full"] for v in tmap.values()}
    players = []
    for d in pacc.values():
        g = max(1, d["g"])
        pos5 = max(set(d["pos"]), key=d["pos"].count) if d["pos"] else "F"
        row = {"playerId": d["pid"], "name": d["name"], "team": d["team"], "teamFull": tfull.get(d["team"], d["team"]),
               "position": pos5, "pos5": pos5, "games": d["g"], "starterPct": round(d["st"] / g, 2),
               "role": "starter" if d["st"] / g >= 0.5 else "bench"}
        for s_ in ("points", "rebounds", "assists", "threes", "threesAtt", "fgm", "fga", "ftm", "fta",
                       "oreb", "dreb", "steals", "blocks", "turnovers", "minutes") + NEW_STATS:
            row[s_] = round(d["sum"][s_] / g, 2)
        # 3+ games across the window, OR on a roster this season - a player who has taken the
        # court this year is on a team sheet and the books will price him
        if row["games"] >= 3 or d["cur"] >= 1:
            players.append(row)

    # Anyone the books are pricing is, by definition, expected to play. A player back from
    # overseas (Taran Armstrong: 20 games for Cairns in 2024-25, none since) has no rows in the
    # two-season window, so without this he is priced but unknown to every signal. Keep him on
    # his full history, flagged, with his last known club.
    try:
        odds = json.load(open(os.path.join(DATA, "odds.json")))
        priced = set()
        for arr in (odds.get("books") or odds.get("lines") or [], odds.get("alt") or []):
            for o in arr:
                if o.get("player") and o.get("over") is not None:
                    priced.add(fold(o["player"]))
    except Exception:
        priced = set()
    have = {fold(p["name"]) for p in players}
    back = {}
    for yr in gl_seasons:
        for r in sorted(by_season[yr], key=lambda x: x["Date"]):
            f = fold(r["Player"])
            if f not in priced or f in have:
                continue
            d = back.setdefault(f, {"name": r["Player"], "team": r["Team"], "pid": r["PlayerId"],
                                    "pos": [], "g": 0, "st": 0, "sum": defaultdict(float), "yr": yr})
            d["g"] += 1; d["st"] += r["starter"]; d["pos"].append(r["pos"]); d["team"] = r["Team"]; d["yr"] = yr
            for s_ in ("points", "rebounds", "assists", "threes", "threesAtt", "fgm", "fga", "ftm", "fta",
                       "oreb", "dreb", "steals", "blocks", "turnovers", "minutes") + NEW_STATS:
                if r.get(s_) is not None: d["sum"][s_] += r[s_]
    for d in back.values():
        if d["g"] < 3:
            continue
        g = d["g"]
        pos5 = max(set(d["pos"]), key=d["pos"].count) if d["pos"] else "F"
        row = {"playerId": d["pid"], "name": d["name"], "team": d["team"], "teamFull": tfull.get(d["team"], d["team"]),
               "position": pos5, "pos5": pos5, "games": g, "starterPct": round(d["st"] / g, 2),
               "role": "starter" if d["st"] / g >= 0.5 else "bench", "lastSeason": d["yr"], "returning": True}
        for s_ in ("points", "rebounds", "assists", "threes", "threesAtt", "fgm", "fga", "ftm", "fta",
                       "oreb", "dreb", "steals", "blocks", "turnovers", "minutes") + NEW_STATS:
            row[s_] = round(d["sum"][s_] / g, 2)
        players.append(row)

    # ---- teams aggregate (for/against) ----
    tacc = {}
    for yr in recent:
        # team totals per match
        by_match_team = defaultdict(lambda: defaultdict(float))
        match_team = defaultdict(set)
        for r in by_season[yr]:
            key = (r["MatchId"], r["Team"])
            match_team[r["MatchId"]].add(r["Team"])
            for s in ("points", "rebounds", "assists", "threes", "threesAtt", "fgm", "fga", "ftm", "fta", "oreb"):
                if r.get(s) is not None: by_match_team[key][s] += r[s]
        for (mid, tm), tot in by_match_team.items():
            opp = [x for x in match_team.get(mid, []) if x != tm]
            opp = opp[0] if opp else None
            d = tacc.setdefault(tm, {"g": 0, "for": defaultdict(float), "ag": defaultdict(float)})
            d["g"] += 1
            for s, v in tot.items(): d["for"][s] += v
            if opp:
                for s, v in by_match_team.get((mid, opp), {}).items(): d["ag"][s] += v
    teams = []
    for tm, d in tacc.items():
        g = max(1, d["g"]); row = {"team": tm, "teamFull": tfull.get(tm, tm), "games": d["g"]}
        for s in ("points", "rebounds", "assists", "threes", "threesAtt", "fgm", "fga", "ftm", "fta", "oreb"):
            row[s] = round(d["for"][s] / g, 2); row[s + "_a"] = round(d["ag"][s] / g, 2)
        row["logo"] = (tmap.get(norm(tfull.get(tm, tm))) or {}).get("logo")
        teams.append(row)

    # ---- DVP: each defence's most recent DVP_GAMES games, across seasons ----
    # Built from the current season alone this was ONE game per team at the start of a season -
    # 20 rows of noise that made the model measurably worse (Brier 0.2436 -> 0.2573 when added).
    # A rolling window of the defence's last 22 games (roughly a season) keeps it current without
    # collapsing to a single result every October.
    DVP_STATS = ("points", "rebounds", "assists", "threes", "steals", "blocks", "turnovers", "pra", "pr", "pa", "ra", "stocks")
    DVP_GAMES = 22
    all_rows = [r for yr in gl_seasons for r in by_season.get(yr, [])]
    match_date = {}
    for r in all_rows:
        match_date[r["MatchId"]] = r["Date"]
    defended = defaultdict(set)                # defending team -> match ids
    for r in all_rows:
        defended[r["Opp"]].add(r["MatchId"])
    keep = {}
    for T, mids in defended.items():
        recent_mids = sorted(mids, key=lambda m: match_date.get(m, ""), reverse=True)[:DVP_GAMES]
        keep[T] = set(recent_mids)
    dvp_acc = {}
    for r in all_rows:
        T, pos, mid = r["Opp"], r["pos"], r["MatchId"]
        if mid not in keep.get(T, ()):
            continue
        d = dvp_acc.setdefault((T, pos), defaultdict(float))
        for st in DVP_STATS:
            if r.get(st) is not None:
                d[st] += r[st]
    dvp = []
    for (T, pos), d in dvp_acc.items():
        g = max(1, len(keep.get(T, ())))
        row = {"team": T, "pos": pos, "games": len(keep.get(T, ()))}
        for st in DVP_STATS:
            row[st] = round(d[st] / g, 2)
        dvp.append(row)

    # ---- results + fixtures ----
    results, fixtures = [], []
    rec_set = set(gl_seasons)
    fx_cutoff = (datetime.date.today() - datetime.timedelta(days=1)).isoformat()   # drop stale games stuck in SCHEDULED
    for r in res:
        if r.get("match_status") == "COMPLETE":
            if end_year(r.get("season")) not in rec_set:   # keep completed results to recent seasons only
                continue
            results.append({"season": r.get("season"), "gameId": r.get("match_id"),
                            "date": (r.get("match_time_utc") or "")[:10],
                            "home": canon(r.get("home_team_nickname")), "away": canon(r.get("away_team_nickname")),
                            "hs": num(r.get("home_score_string")), "as": num(r.get("away_score_string"))})
        elif r.get("match_status") == "SCHEDULED":   # upcoming fixtures — exclude stale games stuck in SCHEDULED (nblR quirk)
            _fd = (r.get("match_time_utc") or "")[:10]
            if _fd and _fd >= fx_cutoff:
                fixtures.append({"gameId": r.get("match_id"), "home": canon(r.get("home_team_nickname")), "away": canon(r.get("away_team_nickname")),
                                 "utc": r.get("match_time_utc"), "date": _fd,
                                 "venue": r.get("venue_name"), "gw": r.get("round_number")})
    fixtures.sort(key=lambda x: x["date"] or "")

    # ---- write ----
    os.makedirs(DATA, exist_ok=True)
    cur = gl_seasons[-1] if gl_seasons else "0"
    gl_files = []
    for yr in gl_seasons:
        n = "gamelogs_%s.json" % yr
        json.dump(by_season[yr], open(os.path.join(DATA, n), "w"), separators=(",", ":"))
        gl_files.append(n)
    # `created`: when this build ran, as NBA and NFL write it - the site health job reads it
    import datetime as _dt
    meta = {"created": _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "league": "nbl", "label": "NBL", "sportKey": "nbl", "seasons": gl_seasons, "currentSeason": cur,
            "gamelogFiles": gl_files, "day": None,
            "summary": {"players": len(players), "teams": len(teams), "gamelogs": sum(len(by_season[y]) for y in gl_seasons),
                        "results": len(results), "fixtures": len(fixtures), "dvp": len(dvp)}}
    # ---- availability (derived) ----
    # The NBL publishes no injury feed. The box scores do show who played: a regular who took the
    # court in 4+ of his club's previous 6 games but none of its last 2 is almost certainly
    # unavailable - injured, or out of the rotation. Written in injury.json's usual shape so the lab
    # keeps him out of every signal; Status says it's derived, not a medical report. A player who
    # has since changed clubs is filtered by the lab's club check, so an old club can't flag him.
    injury = []
    team_games = defaultdict(list)
    recent_rows = [r for yr in gl_seasons[-2:] for r in by_season.get(yr, [])]
    for r in recent_rows:
        team_games[r["Team"]].append((r["Date"], r["MatchId"]))
    played = defaultdict(set)
    for r in recent_rows:
        if (r.get("minutes") or 0) > 0:
            played[(r["Team"], r["Player"])].add(r["MatchId"])
    for T, gl in team_games.items():
        order = [m for _, m in sorted(set(gl))]
        if len(order) < 8:
            continue
        last2, prior6 = set(order[-2:]), set(order[-8:-2])
        for (tm, name), mids in played.items():
            if tm != T:
                continue
            if len(mids & prior6) >= 4 and not (mids & last2):
                injury.append({"Team": T, "Player": name, "Position": "", "Injury": "",
                               "Status": "Missed last 2 games (derived from box scores)"})
    print("NBL availability: %d regulars missed their club's last 2 games" % len(injury))

    # how each club is going now, and who has been starting: both absent until 6 Dec 2026
    all_rows = [r for yr in gl_seasons for r in by_season.get(yr, [])]
    logo_of = {tm: (tmap.get(norm(tfull.get(tm, tm))) or {}).get("logo") for tm in {r["Team"] for r in all_rows}}
    teams_form = team_form(all_rows, FORM_N, tfull, logo_of)
    cur_rows = by_season.get(cur, [])
    lineup_rows = lineups(cur_rows if len({r["MatchId"] for r in cur_rows}) >= 10 else all_rows)
    print("NBL team form: %d clubs, last %d games | line-ups: %d players" % (len(teams_form), FORM_N, len(lineup_rows)))

    for n, obj in [("players.json", players), ("teams.json", teams), ("dvp.json", dvp),
                   ("results.json", results), ("fixture.json", fixtures), ("meta.json", meta),
                   ("injury.json", injury), ("teams_form.json", teams_form), ("lineups.json", lineup_rows)]:
        json.dump(obj, open(os.path.join(DATA, n), "w"), separators=(",", ":"))
    print("NBL build: seasons %s | players %d | teams %d | gamelogs %s | results %d | fixtures %d"
          % (gl_seasons, len(players), len(teams), {y: len(by_season[y]) for y in gl_seasons}, len(results), len(fixtures)))


if __name__ == "__main__":
    main()
