#!/usr/bin/env python3
"""
build_nba_data.py - JTT NBA + WNBA split-data generator (advanced tool, AFL-parity).

One pipeline, two leagues. Mirrors nfl/build_nfl_data.py's role: writes the
split nba/data/{league}/*.json files the shell + scoring.js consume.

  meta.json        version, day, password_hash, seasons, currentSeason, summary
  players.json     current-season per-game averages + role + roster bio join
  teams.json       season per-game for + "_a" allowed columns + pace + conference
  teams_form.json  same, last FORM_N games only
  dvp.json         defense-vs-position: per-game allowed by (team, posBucket, stat)
  gamelogs.json    player logs: Year/Date/MatchId/Player/Team/Opp/home + stats
  fixture.json     upcoming games (gameId, home, away, utc, venue, seasonType)
  results.json     completed games (season, date, home, away, hs, as, gameId)
  injury.json      ESPN injury report  (Team, Player, Position, Injury, Status)
  lineups.json     projected rotation (team, player, pos, starterPct, minAvg)
  odds.json        stub written ONLY if missing (worker owns the real file)
  version.txt      unix-seconds cache-bust token

Sources (no API keys, datacenter-friendly, NEVER stats.nba.com):
  * sportsdataverse data repos via raw.githubusercontent.com (primary):
      hoopR-nba-data   /nba/{player_box,team_box,schedules,rosters}/parquet/
      wehoop-wnba-data /wnba/{...}/parquet/
  * sportsdataverse-data GitHub release assets (fallback, same files)
  * site.api.espn.com injuries endpoint (guarded; keeps old file on failure)

League differences live ONLY in LEAGUES below (AFL lesson: no hidden contracts).

Run (GitHub Actions):
    pip install -r nba/requirements.txt
    python nba/build_nba_data.py --out nba/data --league both \
        --nba-seasons 2024,2025,2026 --wnba-seasons 2025,2026 \
        --password "$NBA_WEEKLY_PASSWORD"

Self-test (no network; validates every transform on synthetic frames):
    python nba/build_nba_data.py --selftest

Local-source debugging (point at extracted data repos, skips network):
    python nba/build_nba_data.py --out /tmp/out --league wnba \
        --src-local /path/containing/{nba,wnba}/...
"""

import argparse, datetime as dt, hashlib, io, json, os, sys, time
from collections import defaultdict

import pandas as pd

# ----------------------------------------------------------------------------
# League config - the ONLY place NBA and WNBA differ.
# ----------------------------------------------------------------------------
NBA_EAST = {"BOS","BKN","NY","NYK","PHI","TOR","CHI","CLE","DET","IND","MIL",
            "ATL","CHA","MIA","ORL","WSH","WAS"}
WNBA_EAST = {"ATL","CHI","CON","IND","NY","NYL","WSH","WAS","TOR"}

LEAGUES = {
    "nba": dict(
        label="NBA",
        repo="hoopR-nba-data", prefix="nba", sched_file="nba_schedule",
        game_min=48, minutes_floor=15.0, form_n=5, lineup_window=10,
        sport_key="basketball_nba",
        espn_slug="nba",
        east=NBA_EAST,
    ),
    "wnba": dict(
        label="WNBA",
        repo="wehoop-wnba-data", prefix="wnba", sched_file="wnba_schedule",
        game_min=40, minutes_floor=12.0, form_n=5, lineup_window=10,
        sport_key="basketball_wnba",
        espn_slug="wnba",
        east=WNBA_EAST,
    ),
}

RAW_URL = ("https://raw.githubusercontent.com/sportsdataverse/{repo}/main/"
           "{prefix}/{ds}/parquet/{fname}.parquet")
REL_URL = ("https://github.com/sportsdataverse/sportsdataverse-data/releases/"
           "download/espn_{prefix}_{tag}/{fname}.parquet")
REL_TAG = {"player_box": "player_boxscores", "team_box": "team_boxscores",
           "schedules": "schedules", "rosters": "rosters"}

# ----------------------------------------------------------------------------
# Stat contract: internal camelCase key <- source box-score column.
# Add a row here to surface a new stat; nothing else needs to change.
# ----------------------------------------------------------------------------
STAT_MAP = [
    ("points",    "points"),
    ("rebounds",  "rebounds"),
    ("assists",   "assists"),
    ("threes",    "three_point_field_goals_made"),
    ("threesAtt", "three_point_field_goals_attempted"),
    ("fgm",       "field_goals_made"),
    ("fga",       "field_goals_attempted"),
    ("ftm",       "free_throws_made"),
    ("fta",       "free_throws_attempted"),
    ("oreb",      "offensive_rebounds"),
    ("dreb",      "defensive_rebounds"),
    ("steals",    "steals"),
    ("blocks",    "blocks"),
    ("turnovers", "turnovers"),
    ("fouls",     "fouls"),
    ("plusMinus", "plus_minus"),
    ("minutes",   "minutes"),
]
# Combo markets derived after mapping (order matters: inputs first).
COMBOS = [
    ("pra",    ["points", "rebounds", "assists"]),
    ("pr",     ["points", "rebounds"]),
    ("pa",     ["points", "assists"]),
    ("ra",     ["rebounds", "assists"]),
    ("stocks", ["steals", "blocks"]),
]
# Stats aggregated in dvp.json / teams "_a" columns (the bettable surface).
DVP_STATS  = ["points","rebounds","assists","threes","steals","blocks",
              "turnovers","pra","pr","pa","ra","stocks"]
# Team-level per-game keys ("for"; "_a" = allowed by the defense).
TEAM_KEYS  = ["points","rebounds","assists","threes","threesAtt","fgm","fga",
              "ftm","fta","oreb","dreb","steals","blocks","turnovers"]

POS_BUCKET = {"G":"G","PG":"G","SG":"G",
              "F":"F","SF":"F","PF":"F","GF":"F","SG/SF":"G",
              "C":"C","FC":"C","PF/C":"C"}
POSITIONS  = ["G","F","C"]

SEASON_TYPES = {2, 3, 5}          # regular, playoffs, play-in - all kept
UA = {"User-Agent": "jtt-nba-pipeline/1.0"}


# ============================================================================
# Loading
# ============================================================================
def _fetch_parquet(url):
    import requests
    # RETRIED. These are GitHub release assets served through a short-lived signed redirect, and a
    # slow hop returns "HTTP Error 618: jwt:expired". One failure used to read as "season not
    # published", which on 2026-12-01 rebuilt the tool on last season. A 404 is a real absence
    # and is raised at once; anything else gets four more goes.
    last = None
    for go in range(5):
        try:
            r = requests.get(url, headers=UA, timeout=120)
            if r.status_code == 404:
                r.raise_for_status()
            r.raise_for_status()
            return pd.read_parquet(io.BytesIO(r.content))
        except Exception as e:
            if getattr(getattr(e, 'response', None), 'status_code', None) == 404:
                raise
            last = e
            time.sleep(3 * (go + 1))
    raise last


def load_frame(lg, ds, season, src_local=None):
    """Load one dataset for one season. ds in {player_box, team_box, schedules, rosters}."""
    fname = f"{LEAGUES[lg]['sched_file']}_{season}" if ds == "schedules" else f"{ds}_{season}"
    if ds == "rosters":
        fname = f"rosters_{season}"
    if src_local:
        p = os.path.join(src_local, LEAGUES[lg]["prefix"], ds, "parquet", fname + ".parquet")
        return pd.read_parquet(p)
    raw = RAW_URL.format(repo=LEAGUES[lg]["repo"], prefix=LEAGUES[lg]["prefix"], ds=ds, fname=fname)
    try:
        return _fetch_parquet(raw)
    except Exception as e:
        print(f"  [warn] raw fetch failed ({e}); trying release asset...", flush=True)
        rel = REL_URL.format(prefix=LEAGUES[lg]["prefix"], tag=REL_TAG[ds], fname=fname)
        return _fetch_parquet(rel)


# ============================================================================
# Transforms (pure - everything below is selftest-covered)
# ============================================================================
def normalize_player_box(pb):
    """Source player_box -> internal per-game log frame with the stat contract."""
    df = pd.DataFrame()
    df["Year"]     = pb["season"].astype(int).astype(str)
    df["st"]       = pb["season_type"].astype(int)
    df["Date"]     = pb["game_date"].astype(str).str[:10]
    df["MatchId"]  = pb["game_id"].astype(str)
    df["PlayerId"] = pb["athlete_id"].astype(str)
    df["Player"]   = pb["athlete_display_name"].astype(str)
    df["Team"]     = pb["team_abbreviation"].astype(str)
    df["TeamFull"] = pb["team_display_name"].astype(str)
    df["Opp"]      = pb["opponent_team_abbreviation"].astype(str)
    df["home"]     = (pb["home_away"].astype(str).str.lower() == "home").astype(int)
    df["starter"]  = pb["starter"].fillna(False).astype(bool)
    df["dnp"]      = pb["did_not_play"].fillna(False).astype(bool)
    pos = pb["athlete_position_abbreviation"].astype(str).str.upper()
    df["pos"]      = pos.map(POS_BUCKET).fillna("F")
    for key, col in STAT_MAP:
        df[key] = pd.to_numeric(pb[col], errors="coerce")
    for key, parts in COMBOS:
        df[key] = sum(df[p].fillna(0) for p in parts)
        df.loc[df[parts[0]].isna(), key] = pd.NA
    df = df[df["st"].isin(SEASON_TYPES)].copy()
    df = df[~df["dnp"]].reset_index(drop=True)      # DNP rows carry no stats
    return df


def representative(df, floor):
    """AFL TOG>=50 analogue: minutes >= league floor. Unknown minutes -> keep."""
    m = pd.to_numeric(df["minutes"], errors="coerce")
    return df[(m.isna()) | (m >= floor)]


# A FRACTION OF THE LEAGUE LEADER, NOT A FLAT COUNT.
#
# This filter exists to drop the exhibition squads - STARS, STRIPES and WORLD in 2026, CAN, KEN,
# CHK and SHQ in 2025 - which arrive mislabelled as regular season with one to three games while
# real clubs have seventy or eighty. A flat floor of 8 games separated those two groups perfectly
# for most of a season.
#
# It also separated every real club from itself for the first three weeks of one. On opening night
# every club in the league has played once, so NONE of them cleared 8, filter_real_teams dropped
# every row of the new season, and the build wrote no gamelogs for it at all. Replaying 2026 day
# by day, a flat floor of 8 kept ZERO clubs until 9 November - nineteen days into the season, with
# games being played the whole time and none of them reaching the page.
#
# The distinction was never really "has it played 8 games". It is "has it played anything like as
# many games as the clubs around it", and that holds on opening night as well as in March. Against
# the same replay this keeps thirty clubs from 25 October and lets no exhibition squad through at
# any point in the season: by mid-February, when the All-Star teams appear, the leader is past
# fifty games and the bar is over twelve, while those squads never play more than three.
TEAM_GAMES_FRAC = 0.25

def valid_teams_by_year(team_rows):
    """{Year: set(real franchises)} from a per-game team frame.

    A club is real for a season if it has played at least TEAM_GAMES_FRAC of whatever the busiest
    club in that season has played. The bar therefore starts at one game and grows with the season,
    which is what lets the new season's rows through on opening night - see the note on
    TEAM_GAMES_FRAC for what a flat floor did instead.
    """
    ok = {}
    g = team_rows.groupby(["Year", "Team"])["MatchId"].nunique().reset_index()
    for year, d in g.groupby("Year"):
        mx = int(d["MatchId"].max()) if len(d) else 0
        thr = max(1, int(mx * TEAM_GAMES_FRAC))
        ok[year] = set(d[d["MatchId"] >= thr]["Team"])
    return ok


def filter_real_teams(df, ok):
    """Drop rows where Team or Opp isn't a real franchise for that Year."""
    keep = df.apply(lambda r: (r["Team"] in ok.get(r["Year"], set()) and
                               r["Opp"]  in ok.get(r["Year"], set())), axis=1)
    return df[keep].reset_index(drop=True)


def _pid(v):
    """ESPN athlete id as a plain integer string.

    The ids arrive through pandas as floats, so str() gives "3945274.0" - and the headshot CDN,
    which is keyed by that id, returns nothing for 3945274.0.png. Anything that is not a clean
    number comes back empty rather than guessed at.
    """
    t = str(v).strip()
    if t.endswith(".0"):
        t = t[:-2]
    return t if t.isdigit() else ""


# A club needs a few games on the board before a per-game average is worth publishing. Three is
# the floor, measured on the MEDIAN club so one team playing twice in the opening week cannot
# carry the decision - and a median rather than a count of rows, because this script builds the
# WNBA too and a flat row floor would mean something different in a twelve-team league.
CURRENT_MIN_GAMES = 3


def pick_current(logs, requested):
    """The most recent season with enough played to stand as 'current', at or below `requested`.

    WHY THIS EXISTS
    The workflow decides which season is current by asking whether the new season's box-score
    file EXISTS upstream. On opening night it does - containing one night of basketball, or in
    practice nothing at all, because the file is published before the first tip. The build then
    computed every current-season artefact against a season nobody had played:

        players.json     477 -> 0
        teams.json        30 -> 0
        teams_form.json   30 -> 0

    which is exactly what check_data.py refused to publish on 2026-10-21, the morning after the
    season opened. dvp.json survived the same rollover only because it blends toward a prior and
    had something to fall back on; nothing else did.

    Existence is the wrong question. This asks the right one - has it been PLAYED - and if the
    answer is no, stays on the season that has. The new season is still loaded and still supplies
    the schedule, so fixtures appear from day one; only the averages wait until there are some.
    """
    if logs is None or logs.empty or "Year" not in logs.columns:
        return requested
    played = {}
    for yr, d in logs.groupby("Year"):
        try:
            per_team = d.groupby("Team")["MatchId"].nunique()
        except Exception:
            continue
        if len(per_team):
            played[str(yr)] = float(per_team.median())
    if not played:
        return requested
    want = str(requested)
    if played.get(want, 0) >= CURRENT_MIN_GAMES:
        return requested
    # step back to the most recent season that HAS been played
    ok_years = sorted((y for y, n in played.items() if n >= CURRENT_MIN_GAMES), reverse=True)
    older = [y for y in ok_years if y <= want]
    chosen = older[0] if older else (ok_years[0] if ok_years else want)
    if str(chosen) == want:
        # nothing older has been played either - this is a first run, or the history is missing.
        # Say so plainly rather than printing "stays on 2027" about the season being complained of.
        print(f"  [warn] season {want} has a median of {played.get(want, 0):.0f} games per club, "
              f"under the floor of {CURRENT_MIN_GAMES}, and no earlier season has been played "
              f"either - building it anyway, so the current-season files will be thin.")
    else:
        print(f"  [warn] season {want} has a median of {played.get(want, 0):.0f} games per club, "
              f"under the floor of {CURRENT_MIN_GAMES} - current stays on {chosen}. "
              f"Fixtures still come from {want}; the averages wait until it has been played.")
    try:
        return int(chosen)
    except (TypeError, ValueError):
        return chosen


def build_players(logs, rosters, cfg, current):
    """Current-season rep-gated averages + role + roster bio join."""
    cur = logs[logs["Year"] == str(current)]
    rep = representative(cur, cfg["minutes_floor"])
    if rep.empty:
        return []
    statkeys = [k for k, _ in STAT_MAP] + [k for k, _ in COMBOS]
    g = rep.groupby(["PlayerId", "Player"], as_index=False)
    avg = g[statkeys].mean(numeric_only=True)
    meta = g.agg(games=("MatchId", "nunique"),
                 starterPct=("starter", "mean"),
                 lastDate=("Date", "max"))
    # latest team + bucket position by most recent game
    latest = (cur.sort_values("Date").groupby("PlayerId").tail(1)
                 [["PlayerId", "Team", "TeamFull", "pos"]])
    out = avg.merge(meta, on=["PlayerId", "Player"]).merge(latest, on="PlayerId", how="left")

    # roster bio join (five-position, age, height, experience, headshot) AND club
    bio = {}
    by_rname = {}
    if rosters is not None and len(rosters):
        for _, r in rosters.iterrows():
            tm = str(r.get("team_abbreviation") or "") or None
            tmf = str(r.get("team_display_name") or "") or None
            b = dict(
                pos5=str(r.get("position_abbreviation") or "") or None,
                age=(int(r["age"]) if pd.notna(r.get("age")) else None),
                height=(str(r.get("height")) if pd.notna(r.get("height")) else None),
                exp=(int(r["experience_years"]) if pd.notna(r.get("experience_years")) else None),
                headshot=(str(r.get("headshot_href")) if pd.notna(r.get("headshot_href")) else None),
                team=tm, teamFull=tmf,
            )
            b["name"] = str(r.get("display_name") or "").strip() or None
            bio[str(r.get("athlete_id"))] = b
            nm = str(r.get("display_name") or "").strip().lower()
            if nm:
                by_rname[nm] = b

    # league percentile thresholds for role classification (rate per minute)
    rates = {}
    minutes = out["minutes"].replace(0, pd.NA)
    for k in ["fga", "assists", "rebounds", "blocks", "stocks"]:
        rates[k] = (out[k] / minutes).fillna(0)
    thr = {k: rates[k].quantile(0.80) for k in rates}
    tpa_share = (out["threesAtt"] / out["fga"].replace(0, pd.NA)).fillna(0)

    players, moved = [], 0
    for i, r in out.iterrows():
        role = []
        if rates["fga"][i]      >= thr["fga"]:      role.append("Volume Scorer")
        if tpa_share[i] >= 0.55 and r["threesAtt"] >= 4: role.append("Sniper")
        if rates["assists"][i]  >= thr["assists"]:  role.append("Playmaker")
        if rates["rebounds"][i] >= thr["rebounds"]: role.append("Glass Cleaner")
        if rates["blocks"][i]   >= thr["blocks"]:   role.append("Rim Protector")
        if rates["stocks"][i]   >= thr["stocks"] and "Rim Protector" not in role:
            role.append("Two-Way")
        if r["starterPct"] < 0.4 and (r["minutes"] or 0) >= cfg["game_min"] * 0.4:
            role.append("Sixth Man")
        b = bio.get(str(r["PlayerId"])) or by_rname.get(str(r["Player"]).strip().lower()) or {}
        # WHO HE PLAYS FOR NOW, not who he played for last. The club came from his most recent
        # GAME, which in October is last season - so a quarter of the league sat on the wrong
        # team: Giannis in Milwaukee, LeBron a Laker, Dort in Oklahoma City. Every team filter,
        # fixture player list, defence-vs-position matchup and simulator candidate read it.
        # The published roster for the season about to start is the only thing that knows.
        tm, tmf = r["Team"], r["TeamFull"]
        if b.get("team"):
            if b["team"] != tm:
                moved += 1
            tm, tmf = b["team"], (b.get("teamFull") or tmf)
        row = dict(playerId=_pid(r["PlayerId"]), name=r["Player"],
                   team=tm, teamFull=tmf, rostered=(1 if b.get("team") else 0),
                   position=r["pos"], pos5=b.get("pos5"),
                   games=int(r["games"]), starterPct=round(float(r["starterPct"]), 3),
                   role=(role[0] if role else "Rotation"), roles=role,
                   age=b.get("age"), height=b.get("height"), exp=b.get("exp"),
                   headshot=b.get("headshot"))
        for k in statkeys:
            v = r[k]
            row[k] = round(float(v), 2) if pd.notna(v) else None
        players.append(row)

    # --- MEN ON A ROSTER WHO DID NOT PLAY LAST SEASON ------------------------------------
    # Everything above starts from the current season's GAME LOGS, so the roster could only ever
    # correct a club or drop a leaver - it could never add anybody. Two groups fall through that
    # hole, and both are exactly the players people look up in October:
    #
    #   rookies            AJ Dybantsa, Cameron Boozer, Darryn Peterson - no logs anywhere
    #   last season's lost Damian Lillard, Kyrie Irving, Tyrese Haliburton, Fred VanVleet -
    #                      out injured for most or all of it, so no current-season logs either
    #
    # 87 men on a published roster were missing from the file, nine of them with prices already
    # posted. A player the file does not know cannot be matched to his own odds, cannot appear on
    # a team sheet, and cannot be searched for - he simply does not exist to the tool.
    #
    # They are added with NO averages rather than invented ones: games 0 and every stat null, so
    # nothing downstream can mistake an absence for a performance. Where he has older seasons on
    # file - Lillard, Irving - the page still reads form and streaks from those, because those
    # come from the gamelogs, not from here.
    if bio:
        have = {str(p.get("playerId") or "") for p in players}
        have_nm = {str(p.get("name") or "").strip().lower() for p in players}
        added = 0
        for aid, b in bio.items():
            pid = _pid(aid)
            nm = b.get("name") or ""
            if not pid or not nm:
                continue
            if pid in have or nm.strip().lower() in have_nm:
                continue
            row = dict(playerId=pid, name=nm, team=b.get("team"), teamFull=b.get("teamFull"),
                       rostered=1, position=b.get("pos5"), pos5=b.get("pos5"),
                       games=0, starterPct=0.0, role="Rotation", roles=[],
                       age=b.get("age"), height=b.get("height"), exp=b.get("exp"),
                       headshot=b.get("headshot"))
            for k in statkeys:
                row[k] = None
            players.append(row)
            added += 1
        if added:
            print(f"  roster: {added} player(s) added who have not played this season yet "
                  f"(no averages - rookies and men returning from a season out)")

    if bio:
        off = [p for p in players if not p["rostered"]]
        # Only trust a roster that actually looks like a league. A half-published file would
        # otherwise delete most of the player list.
        if len(bio) >= 300:
            players = [p for p in players if p["rostered"]]
            print(f"  roster: {moved} player(s) moved club over summer; "
                  f"{len(off)} no longer on an NBA roster (dropped)")
        else:
            print(f"  [warn] roster has only {len(bio)} players - using it for teams but "
                  f"keeping everyone in the list")
    players.sort(key=lambda p: -(p.get("points") or 0))
    return players


def _team_game_rows(tb):
    """Source team_box -> internal per-game team frame (+ opponent join for _a)."""
    t = pd.DataFrame()
    t["MatchId"] = tb["game_id"].astype(str)
    t["Date"]    = tb["game_date"].astype(str).str[:10]
    t["Year"]    = tb["season"].astype(int).astype(str)
    t["Team"]    = tb["team_abbreviation"].astype(str)
    t["TeamFull"]= tb["team_display_name"].astype(str)
    _lgc = "team_logo" if "team_logo" in tb.columns else ("team_logo_url" if "team_logo_url" in tb.columns else None)
    t["TeamLogo"] = tb[_lgc].astype(str) if _lgc else ""
    t["Opp"]     = tb["opponent_team_abbreviation"].astype(str)
    t["points"]  = pd.to_numeric(tb["team_score"], errors="coerce")
    src = {"rebounds":"total_rebounds","assists":"assists",
           "threes":"three_point_field_goals_made","threesAtt":"three_point_field_goals_attempted",
           "fgm":"field_goals_made","fga":"field_goals_attempted",
           "ftm":"free_throws_made","fta":"free_throws_attempted",
           "oreb":"offensive_rebounds","dreb":"defensive_rebounds",
           "steals":"steals","blocks":"blocks"}
    for k, c in src.items():
        t[k] = pd.to_numeric(tb[c], errors="coerce")
    to_col = "total_turnovers" if "total_turnovers" in tb.columns else "turnovers"
    t["turnovers"] = pd.to_numeric(tb[to_col], errors="coerce")
    # possessions estimate (per game): FGA - OREB + TO + 0.44*FTA
    t["pace"] = t["fga"] - t["oreb"] + t["turnovers"] + 0.44 * t["fta"]
    return t


def build_teams(tb_frames, cfg, current, form_only=False):
    """teams.json / teams_form.json: per-game for + _a allowed (+pace, conference)."""
    t = pd.concat(tb_frames, ignore_index=True)
    t = t[t["Year"] == str(current)]
    if t.empty:
        return []
    # opponent join by MatchId gives the allowed side
    opp = t[["MatchId", "Team"] + TEAM_KEYS + ["pace"]].copy()
    opp.columns = ["MatchId", "Opp"] + [k + "_a" for k in TEAM_KEYS] + ["pace_a"]
    g = t.merge(opp, on=["MatchId", "Opp"], how="left")
    if form_only:
        g = g.sort_values("Date").groupby("Team", group_keys=False).tail(cfg["form_n"])
    rows = []
    for team, d in g.groupby("Team"):
        row = dict(team=team, teamFull=d["TeamFull"].iloc[-1], games=len(d),
                   conference=("East" if team in cfg["east"] else "West"))
        _logo = str(d["TeamLogo"].iloc[-1]) if "TeamLogo" in d.columns else ""
        if _logo and _logo.lower() != "nan":
            row["logo"] = _logo
        for k in TEAM_KEYS + ["pace"]:
            row[k] = round(float(d[k].mean()), 2)
            row[k + "_a"] = (round(float(d[k + "_a"].mean()), 2)
                             if (k + "_a") in d else None)
        rows.append(row)
    rows.sort(key=lambda r: -r["points"])
    return rows


# How many games of the new season it takes before a defence is judged on it alone, rather than on
# what it did last year. A team-position DvP is weighted games/(games+DVP_PRIOR_K) toward this
# season and the rest toward last.
#
# WHY THIS EXISTS
# A DvP built from the current season alone is close to worthless for the first month, and the
# tool opens the season showing exactly that. Replaying 2025-26 from its own opening night and
# scoring each estimate against where that team-position actually finished the season, median
# absolute error summed over points/rebounds/assists/PRA:
#
#     blend K      day 1    day 3    day 7   day 14   day 30   avg over the month
#     0 (today)     6.39    35.78    16.76    11.67     8.51     17.94
#     10            5.66     6.50     6.81     6.56     5.46      6.30
#     15-20         ~5.7     ~6.3     ~5.9     ~6.0     ~5.0      ~5.85
#
# Day 3 is the worst case, not day 1: that is when all thirty clubs have exactly one game each and
# nothing is missing enough to be skipped. The curve is flat from 14 to 30, so the exact value is
# not delicate; 15 sits in the middle of it. Three times better than what ships today.
#
# Last season is a weak prior - it beats simply assuming the league average by about 5% on points,
# 8% on assists and 10% on PRA, and is slightly WORSE on rebounds - but a weak prior comfortably
# beats one game of evidence, which is the only thing on offer in October.
DVP_PRIOR_K = 15


def _dvp_raw(frame):
    """Per (defTeam, posBucket): per-game totals allowed, and how many games that is over."""
    if frame.empty:
        return {}
    per_game = (frame.groupby(["Opp", "pos", "MatchId"], as_index=False)[DVP_STATS]
                     .sum(min_count=1))
    agg = per_game.groupby(["Opp", "pos"], as_index=False).agg(
        **{k: (k, "mean") for k in DVP_STATS}, games=("MatchId", "nunique"))
    out = {}
    for _, r in agg.iterrows():
        out[(r["Opp"], r["pos"])] = (
            {k: (float(r[k]) if pd.notna(r[k]) else None) for k in DVP_STATS},
            int(r["games"]))
    return out


def build_dvp(logs, current, prior_k=DVP_PRIOR_K):
    """Per (defTeam, posBucket): per-game totals allowed for each DVP stat, shrunk toward last
    season while this one is young. No minutes gate - everything conceded to the bucket counts."""
    cur = _dvp_raw(logs[logs["Year"] == str(current)])
    try:
        prev = _dvp_raw(logs[logs["Year"] == str(int(current) - 1)])
    except (TypeError, ValueError):
        prev = {}
    if not cur and not prev:
        return []

    rows = []
    for key in sorted(set(cur) | set(prev)):
        team, pos = key
        cvals, cgames = cur.get(key, ({}, 0))
        pvals, pgames = prev.get(key, ({}, 0))
        # a club with no history (an expansion side, or one the previous file does not cover)
        # simply carries its own weight, whatever that is worth
        w = 1.0 if not pgames else (cgames / (cgames + prior_k) if cgames else 0.0)
        row = dict(team=team, pos=pos, games=cgames, priorGames=pgames,
                   wCurrent=round(w, 3))
        for k in DVP_STATS:
            c, p = cvals.get(k), pvals.get(k)
            if c is None and p is None:
                row[k] = None
            elif c is None:
                row[k] = round(p, 2)
            elif p is None:
                row[k] = round(c, 2)
            else:
                row[k] = round(w * c + (1 - w) * p, 2)
        rows.append(row)
    rows.sort(key=lambda r: (r["team"], r["pos"]))
    return rows


def prune_gamelogs(logs):
    keep = ["Year","st","Date","MatchId","PlayerId","Player","Team","Opp",
            "home","starter","pos"] + [k for k,_ in STAT_MAP] + [k for k,_ in COMBOS]
    out = logs[keep].copy()
    for c in out.columns:
        if out[c].dtype == "float64":
            out[c] = out[c].round(2)
    recs = out.to_dict(orient="records")
    for r in recs:                              # NaN -> null for lean JSON
        for k, v in list(r.items()):
            if isinstance(v, float) and pd.isna(v):
                r[k] = None
            elif isinstance(v, bool):
                r[k] = int(v)
    return recs


def build_fixture_results(sched_frames):
    s = pd.concat(sched_frames, ignore_index=True)
    s = s.drop_duplicates(subset=["id"])
    completed = s["status_type_completed"].fillna(False).astype(bool)
    fixture, results = [], []
    now = dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=12)
    for _, r in s.iterrows():
        rec = dict(gameId=str(r["id"]),
                   utc=str(r.get("date") or r.get("start_date")),
                   home=str(r["home_abbreviation"]), away=str(r["away_abbreviation"]),
                   homeFull=str(r["home_display_name"]), awayFull=str(r["away_display_name"]),
                   venue=(str(r["venue_full_name"]) if pd.notna(r.get("venue_full_name")) else None),
                   seasonType=int(r["type_id"]) if pd.notna(r.get("type_id")) else None)
        if completed[_]:
            results.append(dict(season=int(r["season"]) if "season" in s.columns and pd.notna(r.get("season")) else None,
                                gameId=rec["gameId"], date=rec["utc"][:10],
                                home=rec["home"], away=rec["away"],
                                hs=(int(r["home_score"]) if pd.notna(r.get("home_score")) else None),
                                as_=(int(r["away_score"]) if pd.notna(r.get("away_score")) else None)))
        else:
            try:
                gdt = dt.datetime.fromisoformat(rec["utc"].replace("Z", "+00:00"))
            except Exception:
                gdt = None
            if gdt is None or gdt >= now:
                fixture.append(rec)
    fixture.sort(key=lambda r: r["utc"])
    results.sort(key=lambda r: r["date"])
    for r in results:                            # `as` is reserved in JS-land docs; keep key 'as'
        r["as"] = r.pop("as_")
    return fixture, results


def build_lineups(logs, cfg, current):
    """Projected rotation from starter frequency + minutes over the last N games."""
    cur = logs[logs["Year"] == str(current)]
    rows = []
    for team, d in cur.groupby("Team"):
        last_ids = (d[["MatchId","Date"]].drop_duplicates()
                      .sort_values("Date").tail(cfg["lineup_window"])["MatchId"])
        w = d[d["MatchId"].isin(last_ids)]
        if w.empty:
            continue
        # ONE ROW A PLAYER. Grouping on the id as well made a player whose rows carried two ids
        # (see remap_topup_ids) two entries in the same team's rotation. The id is carried, not
        # grouped on: the first one that reads as a real id wins.
        w = w.assign(_pidc=w["PlayerId"].map(_pid))
        g = w.groupby(["Player"], as_index=False).agg(
            PlayerId=("_pidc", lambda x: next((v for v in x if v), "")), pos=("pos", "last"),
            starterPct=("starter","mean"), minAvg=("minutes","mean"),
            games=("MatchId","nunique"))
        g = g.sort_values(["starterPct","minAvg"], ascending=False)
        for depth, (_, r) in enumerate(g.iterrows(), 1):
            mv = r["minAvg"]
            if mv != mv or (mv or 0) < 5:         # NaN (all-null minutes) or deep bench noise
                continue
            rows.append(dict(team=team, player=r["Player"], playerId=_pid(r["PlayerId"]),
                             position=r["pos"], depth=depth,
                             starterPct=round(float(r["starterPct"]), 3),
                             minAvg=round(float(r["minAvg"]), 1),
                             games=int(r["games"])))
    return rows


def fetch_injuries(lg):
    """ESPN injuries endpoint - guarded; caller keeps the old file on failure."""
    import requests
    url = (f"https://site.api.espn.com/apis/site/v2/sports/basketball/"
           f"{LEAGUES[lg]['espn_slug']}/injuries")
    r = requests.get(url, headers=UA, timeout=30)
    r.raise_for_status()
    data = r.json()
    rows = []
    for team in data.get("injuries", []):
        tname = team.get("displayName") or team.get("team", {}).get("displayName", "")
        for inj in team.get("injuries", []):
            ath = inj.get("athlete", {})
            rows.append(dict(Team=tname,
                             Player=ath.get("displayName", ""),
                             Position=(ath.get("position", {}) or {}).get("abbreviation", ""),
                             Injury=(inj.get("details", {}) or {}).get("type", inj.get("type", {}).get("description", "")),
                             Status=inj.get("status", "")))
    return rows


# ============================================================================
# Writing
# ============================================================================
def _clean(o):
    """NaN/Inf -> None recursively; json.dump(allow_nan=False) then guarantees validity."""
    if isinstance(o, float):
        return o if o == o and abs(o) != float("inf") else None
    if isinstance(o, dict):  return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, list):  return [_clean(v) for v in o]
    return o


def wjson(outdir, name, obj):
    p = os.path.join(outdir, name)
    with open(p, "w") as f:
        json.dump(_clean(obj), f, separators=(",", ":"), allow_nan=False)
    print(f"  wrote {name:16s} {os.path.getsize(p):>10,} bytes")


# ============================================================================
# SportsBlaze top-up (no-auth cache API) - fills recent games when the
# sportsdataverse parquet lags. https://cache.sportsblaze.com/boxscores/{lg}/{date}
# ============================================================================
SB_CACHE = "https://cache.sportsblaze.com/boxscores"
SB_STYPE = {"Regular Season": 2, "Playoffs": 3, "Preseason": 1, "In-Season Tournament": 2}


def _sb_json(url):
    import requests
    r = requests.get(url, headers=UA, timeout=30)
    r.raise_for_status()
    return r.json()


def _mmss_to_min(v):
    s = str(v if v is not None else "0")
    if ":" in s:
        parts = s.split(":")
        try:
            return int(parts[0]) + int(parts[1]) / 60.0
        except Exception:
            return 0.0
    try:
        return float(s)
    except Exception:
        return 0.0


def sportsblaze_player_box(lg, start_date, end_date, season=None):
    """Return recent player-box rows in the wehoop source schema, from the free cache API.

    `season` is the season these rows are topping up. This source names a season by the year it
    STARTS (2026-27 is 2026); the main source names it by the year it ENDS (2027). Left as the
    source gave it, last night's games were filed under last season - in gamelogs_2026.json, a
    day ahead - so the newest games were missing from every current-season view until the main
    source caught up.
    """
    import datetime as _dt
    rows, d, miss = [], start_date, 0
    while d <= end_date:
        ds = d.isoformat()
        try:
            js = _sb_json(f"{SB_CACHE}/{lg}/{ds}")
            miss = 0
        except Exception as e:
            if "404" not in str(e):
                print(f"    (sportsblaze {lg} {ds} failed: {e})")
            miss += 1
            if not rows and miss >= 8:            # 8 straight no-game days + nothing yet = dormant/off-season
                break
            d += _dt.timedelta(days=1)
            continue
        for ev in (js.get("events") or []):
            if ev.get("status") != "Final":
                continue
            seas = ev.get("season", {}) or {}
            yr, st = (season or seas.get("year")), SB_STYPE.get(seas.get("type"), 2)
            gid = ev.get("id")
            # The day asked for IS the game's US date. The event's own timestamp is UTC, so a 7pm
            # tip on the 10th came back as the 11th, a day ahead of every other row in the file.
            gdate = ds
            teams = ev.get("teams", {}) or {}
            players = ev.get("players", {}) or {}
            for side in ("away", "home"):
                tm = teams.get(side, {}) or {}
                opp = teams.get("home" if side == "away" else "away", {}) or {}
                for p in (players.get(side) or []):
                    stt = ((p.get("statistics") or {}).get("total") or {})
                    rows.append({
                        "season": yr, "season_type": st, "game_date": gdate, "game_id": gid,
                        "athlete_id": p.get("id"), "athlete_display_name": p.get("name"),
                        "team_abbreviation": tm.get("abbreviation"), "team_display_name": tm.get("name"),
                        "opponent_team_abbreviation": opp.get("abbreviation"),
                        "home_away": side, "starter": bool(p.get("starter")),
                        "did_not_play": not bool(p.get("played")),
                        "athlete_position_abbreviation": p.get("position"),
                        "points": stt.get("points"), "rebounds": stt.get("rebounds"),
                        "assists": stt.get("assists"),
                        "three_point_field_goals_made": stt.get("three_points_made"),
                        "three_point_field_goals_attempted": stt.get("three_points_attempted"),
                        "field_goals_made": stt.get("field_goals_made"),
                        "field_goals_attempted": stt.get("field_goals_attempted"),
                        "free_throws_made": stt.get("free_throws_made"),
                        "free_throws_attempted": stt.get("free_throws_attempted"),
                        "offensive_rebounds": stt.get("rebounds_offensive"),
                        "defensive_rebounds": stt.get("rebounds_defensive"),
                        "steals": stt.get("steals"), "blocks": stt.get("blocks"),
                        "turnovers": stt.get("turnovers"), "fouls": stt.get("fouls"),
                        "plus_minus": stt.get("plus_minus"),
                        "minutes": _mmss_to_min(stt.get("minutes")),
                    })
        d += _dt.timedelta(days=1)
    return pd.DataFrame(rows)


def remap_topup_ids(extra, raw_pb, sched=None):
    """Give the top-up rows the SAME ids the rest of the file uses.

    The top-up source has its own ids: a game is 6a623d98-109f-..., a player cba74123-3f1e-....
    For the day or two until the main source carries the game, that made its newest game a second
    person for every player in it: lineups.json listed Jayson Tatum twice for Boston, once on eight
    games and once on one (12 Dec 2026, which is what failed the nightly tests), and a tip pinned to
    the game by the fixture's id could not find it in the logs.

    A player is matched by name within his team, then by name alone if only one player has it. A
    game is matched to the schedule by its two teams within a day of the date - the schedule's
    date is UTC and the top-up's is the US date. Anything that cannot be matched to exactly one
    id keeps the id it came with: an unmatched row is still a real stat line, and a guess is not.
    """
    if extra is None or not len(extra):
        return extra
    extra = extra.copy()
    try:
        known = raw_pb.dropna(subset=["athlete_id", "athlete_display_name"])
        by_tm, by_nm = {}, {}
        for nm, tm, pid in zip(known["athlete_display_name"], known.get("team_abbreviation", [None] * len(known)), known["athlete_id"]):
            by_tm[(nm, tm)] = pid
            by_nm.setdefault(nm, set()).add(pid)

        def pid_for(nm, tm, old):
            if (nm, tm) in by_tm:
                return by_tm[(nm, tm)]
            ids = by_nm.get(nm) or ()
            return next(iter(ids)) if len(ids) == 1 else old
        extra["athlete_id"] = [pid_for(n, t, o) for n, t, o in zip(extra["athlete_display_name"], extra["team_abbreviation"], extra["athlete_id"])]
    except Exception as e:                                    # never lose the rows over their ids
        print(f"    (top-up player ids left as they came: {e})")
    try:
        if sched is not None and len(sched):
            games = {}
            for gid, when, h, a in zip(sched["id"], sched["date"] if "date" in sched.columns else sched["start_date"],
                                       sched["home_abbreviation"], sched["away_abbreviation"]):
                try:
                    day = pd.to_datetime(when, utc=True).date()
                except Exception:
                    continue
                games.setdefault((str(h), str(a)), []).append((day, gid))
            home_of = {}
            for gid, side, tm, opp in zip(extra["game_id"], extra["home_away"], extra["team_abbreviation"], extra["opponent_team_abbreviation"]):
                home_of[gid] = (tm, opp) if side == "home" else (opp, tm)
            new_id = {}
            for gid, gdate in zip(extra["game_id"], extra["game_date"]):
                if gid in new_id:
                    continue
                day = pd.to_datetime(gdate).date()
                h, a = home_of.get(gid, (None, None))
                hits = [g for (d, g) in games.get((str(h), str(a)), []) if abs((d - day).days) <= 1]
                new_id[gid] = hits[0] if len(hits) == 1 else gid
            extra["game_id"] = [new_id.get(g, g) for g in extra["game_id"]]
    except Exception as e:
        print(f"    (top-up game ids left as they came: {e})")
    return extra


def augment_from_sportsblaze(lg, raw_pb, season=None, sched=None):
    """Top up the current-season parquet with SportsBlaze rows for any days it's missing."""
    import datetime as _dt
    try:
        latest = pd.to_datetime(raw_pb["game_date"]).max().date()
    except Exception:
        return raw_pb
    today = _dt.date.today()
    if latest >= today - _dt.timedelta(days=1):
        return raw_pb
    extra = sportsblaze_player_box(lg, latest + _dt.timedelta(days=1), today, season)
    n = len(extra)
    days = len(set(extra["game_date"])) if n else 0
    print(f"  [sportsblaze] {lg}: +{n} player-rows across {days} day(s) since {latest}")
    if n:
        extra = remap_topup_ids(extra, raw_pb, sched)
        return pd.concat([raw_pb, extra], ignore_index=True)
    return raw_pb


FLAT_OUT = False          # set by --flat


def run_league(lg, seasons, current, outroot, password, src_local):
    cfg = LEAGUES[lg]
    # <out>/<league>/ is the two-league layout (data/nba, data/wnba). The shell reads nba/data/
    # directly, so --flat writes there instead - without it, --out nba/data produced
    # nba/data/nba/ and every refresh landed in a folder nothing reads, which is why the live
    # files sat at their August build while the workflow reported success every day.
    outdir = outroot if FLAT_OUT else os.path.join(outroot, lg)
    os.makedirs(outdir, exist_ok=True)
    print(f"[{cfg['label']}] seasons={seasons} current={current}")

    pb_frames, tb_frames, sc_frames = [], [], []
    rosters = None
    probe = seasons + [max(seasons) + 1]     # next season flows in automatically
    for s in probe:
        optional = s not in seasons
        if optional:
            # Each file is probed SEPARATELY. They do not arrive together: a season's schedule is
            # published months before its first box score, so one try block around all three meant
            # the 2026-27 fixture list - 1,206 games, out since the draw - was thrown away because
            # player_box_2027 did not exist yet. That is why fixture.json was empty with the
            # season a fortnight away.
            print(f"  probing {s} (next season)...", flush=True)
            got = []
            try:
                sc_frames.append(load_frame(lg, "schedules", s, src_local))
                got.append("schedule")
            except Exception:
                pass
            try:
                pb_frames.append(normalize_player_box(load_frame(lg, "player_box", s, src_local)))
                got.append("player box")
            except Exception:
                pass
            try:
                tb_frames.append(_team_game_rows(load_frame(lg, "team_box", s, src_local)))
                got.append("team box")
            except Exception:
                pass
            try:
                # The NEW season's roster is published before a ball is bounced, and it is the
                # only thing that knows who changed club over summer. Taken here it overrides
                # the current-season one loaded below, which is last season's list.
                rosters = load_frame(lg, "rosters", s, src_local)
                got.append("rosters")
            except Exception:
                pass
            print(f"  [info] {s}: " + (", ".join(got) if got else "nothing published yet"))
            continue
        print(f"  loading {s}...", flush=True)
        _rawpb = load_frame(lg, "player_box", s, src_local)
        _sched = load_frame(lg, "schedules", s, src_local)      # before the top-up: it maps game ids
        if s == current and not src_local:
            _rawpb = augment_from_sportsblaze(lg, _rawpb, int(s), _sched)
        pb_frames.append(normalize_player_box(_rawpb))
        tb_frames.append(_team_game_rows(load_frame(lg, "team_box", s, src_local)))
        sc_frames.append(_sched)
        if s == current and rosters is None:
            try:
                rosters = load_frame(lg, "rosters", s, src_local)
            except Exception as e:
                print(f"  [warn] rosters unavailable: {e}")
    logs = pd.concat(pb_frames, ignore_index=True)
    tall = pd.concat(tb_frames, ignore_index=True)
    ok = valid_teams_by_year(tall)
    logs = filter_real_teams(logs, ok)
    tb_frames = [filter_real_teams(t, ok) for t in tb_frames]

    current = pick_current(logs, current)
    # NEVER STEP BACK A SEASON. The next-season probe above swallows every error, because "not
    # published yet" and "download failed" look the same from here. On 2026-12-01 the source
    # returned "HTTP Error 618: jwt:expired" for the 2026-27 files, the probe read that as nothing
    # published, and the whole tool was rebuilt on last season six weeks into the new one. If the
    # files already on disk are for a later season than this run found, the run is wrong.
    try:
        _had = int(json.load(open(os.path.join(outdir, "meta.json"))).get("currentSeason") or 0)
    except Exception:
        _had = 0
    if _had and int(current) < _had and not src_local:
        print(f"  [error] this run found season {current} but the published files are {_had}; "
              "a source download failed. Keeping every existing file.")
        sys.exit(1)
    players = build_players(logs, rosters, cfg, current)
    teams   = build_teams(tb_frames, cfg, current, form_only=False)
    teamsF  = build_teams(tb_frames, cfg, current, form_only=True)
    dvp     = build_dvp(logs, current)
    glog_files = {}
    for yr, d in logs.groupby("Year"):
        glog_files[yr] = prune_gamelogs(d)
    fixture, results = build_fixture_results(sc_frames)
    lineups = build_lineups(logs, cfg, current)

    wjson(outdir, "players.json", players)
    wjson(outdir, "teams.json", teams)
    wjson(outdir, "teams_form.json", teamsF)
    wjson(outdir, "dvp.json", dvp)
    total_logs = 0
    for yr, recs in sorted(glog_files.items()):
        wjson(outdir, f"gamelogs_{yr}.json", recs)
        total_logs += len(recs)
    wjson(outdir, "fixture.json", fixture)
    wjson(outdir, "results.json", results)
    wjson(outdir, "lineups.json", lineups)

    try:
        inj = fetch_injuries(lg)
        wjson(outdir, "injury.json", inj)
    except Exception as e:
        print(f"  [warn] injuries fetch failed ({e}); keeping existing file")
        if not os.path.exists(os.path.join(outdir, "injury.json")):
            wjson(outdir, "injury.json", [])

    op = os.path.join(outdir, "odds.json")
    if not os.path.exists(op):
        wjson(outdir, "odds.json", {"note": "stub - worker owns this file", "events": []})

    version = str(int(time.time()))
    nextDay = fixture[0]["utc"][:10] if fixture else None
    meta = dict(version=version,
                created=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                league=lg, label=cfg["label"], day=nextDay,
                gameMin=cfg["game_min"], sportKey=cfg["sport_key"],
                seasons=[str(s) for s in seasons], currentSeason=str(current),
                gamelogFiles=[f"gamelogs_{yr}.json" for yr in sorted(glog_files)],
                summary=dict(players=len(players), teams=len(teams),
                             dvp=len(dvp), gamelogs=total_logs,
                             fixtures=len(fixture), results=len(results),
                             lineups=len(lineups)),
                derivedNote=("players/teams/dvp derived from sportsdataverse ESPN box scores; "
                             "bio joined from rosters; rep-gate minutes>=%s" % cfg["minutes_floor"]))
    if password:
        meta["password_hash"] = hashlib.sha256(password.encode()).hexdigest()
    else:                                        # preserve existing hash if present
        try:
            old = json.load(open(os.path.join(outdir, "meta.json")))
            if old.get("password_hash"):
                meta["password_hash"] = old["password_hash"]
        except Exception:
            pass
    wjson(outdir, "meta.json", meta)
    with open(os.path.join(outdir, "version.txt"), "w") as f:
        f.write(version)
    print(f"  [{cfg['label']}] done: {meta['summary']}")


# ============================================================================
# Self-test - synthetic frames through every transform, no network.
# ============================================================================
def selftest():
    print("selftest: building synthetic frames...")
    def _pbrow(gid, date, aid, name, team, opp, ha, pos, st, mins, pts, reb, ast,
               tpm=1, dnp=False, starter=True):
        return dict(season=2026, season_type=2, game_id=gid, game_date=date,
                    game_date_time=date, athlete_id=aid, athlete_display_name=name,
                    team_abbreviation=team, team_display_name=team + " Full",
                    opponent_team_abbreviation=opp, home_away=ha,
                    starter=starter, did_not_play=dnp, ejected=False, reason=None, active=True,
                    athlete_position_abbreviation=pos,
                    minutes=mins, points=pts, rebounds=reb, assists=ast,
                    three_point_field_goals_made=tpm, three_point_field_goals_attempted=tpm + 3,
                    field_goals_made=pts // 2, field_goals_attempted=pts // 2 + 6,
                    free_throws_made=2, free_throws_attempted=3,
                    offensive_rebounds=1, defensive_rebounds=max(reb - 1, 0),
                    steals=1, blocks=1, turnovers=2, fouls=2, plus_minus=3,
                    season2=None)
    rows = [
        _pbrow("g1","2026-01-01","1","Alpha One","AAA","BBB","home","G",2,34,30,5,8),
        _pbrow("g1","2026-01-01","2","Beta Two","AAA","BBB","home","C",2,30,18,12,2),
        _pbrow("g1","2026-01-01","3","Gam Three","BBB","AAA","away","G",2,36,25,4,9),
        _pbrow("g1","2026-01-01","4","Del Four","BBB","AAA","away","F",2,8,4,2,0),   # < floor
        _pbrow("g2","2026-01-03","1","Alpha One","AAA","BBB","away","G",2,36,40,6,10),
        _pbrow("g2","2026-01-03","2","Beta Two","AAA","BBB","away","C",2,0,0,0,0,dnp=True),
        _pbrow("g2","2026-01-03","3","Gam Three","BBB","AAA","home","G",2,38,20,5,11),
    ]
    pb = pd.DataFrame(rows)
    logs = normalize_player_box(pb)
    assert len(logs) == 6, "dnp row must be dropped"
    assert logs.iloc[0]["pra"] == 30 + 5 + 8, "combo math"
    cfg = LEAGUES["nba"]
    rep = representative(logs, cfg["minutes_floor"])
    assert len(rep) == 5, "8-minute game must be rep-gated out"
    players = build_players(logs, None, cfg, 2026)
    a1 = next(p for p in players if p["name"] == "Alpha One")
    assert a1["points"] == 35.0 and a1["games"] == 2, "average over rep games"
    assert a1["position"] == "G"
    assert a1["team"] == "AAA", "no roster: club falls back to the last game played"

    # THE CLUB COMES FROM THE ROSTER, NOT THE LAST GAME PLAYED. In October a player's most recent
    # game is last season's, so everyone who moved over summer sat on the wrong team - measured at
    # 135 of 550 players, Giannis and LeBron among them. A small roster is used for teams but must
    # NOT empty the player list; a full one also drops players no longer on an NBA roster.
    def _ros(aid, name, team, n_pad=0):
        return dict(athlete_id=aid, display_name=name, team_abbreviation=team,
                    team_display_name=team + " Full", position_abbreviation="G",
                    age=25, height="6' 5\"", experience_years=3, headshot_href=None)
    small = pd.DataFrame([_ros("1", "Alpha One", "ZZZ")])
    moved = build_players(logs, small, cfg, 2026)
    m1 = next(p for p in moved if p["name"] == "Alpha One")
    assert m1["team"] == "ZZZ" and m1["teamFull"] == "ZZZ Full", "roster overrides the stale club"
    assert m1["rostered"] == 1
    assert any(p["name"] == "Beta Two" for p in moved), \
        "a part-published roster must not delete the rest of the league"
    assert next(p for p in moved if p["name"] == "Beta Two")["team"] == "AAA", \
        "a player the roster does not mention keeps his last-played club"

    full = pd.DataFrame([_ros("1", "Alpha One", "ZZZ")]
                        + [_ros(str(1000 + i), "Filler %d" % i, "QQQ") for i in range(320)])
    kept = build_players(logs, full, cfg, 2026)
    assert next(p for p in kept if p["name"] == "Alpha One")["team"] == "ZZZ"
    assert not any(p["name"] == "Beta Two" for p in kept), \
        "a complete roster drops players who are no longer on one"
    dvp = build_dvp(logs, 2026)
    bbbG = next(r for r in dvp if r["team"] == "BBB" and r["pos"] == "G")
    # BBB allowed to G: g1 Alpha 30 (Beta is C), g2 Alpha 40 -> 35.0
    assert bbbG["points"] == 35.0, f"dvp allowed math ({bbbG['points']})"
    aaaG = next(r for r in dvp if r["team"] == "AAA" and r["pos"] == "G")
    assert aaaG["points"] == 22.5, "dvp both games (25, 20)"
    assert bbbG["wCurrent"] == 1.0 and bbbG["priorGames"] == 0, \
        "with no previous season there is nothing to shrink toward"

    # --- DvP SHRINKAGE TOWARD LAST SEASON ---------------------------------------------------
    # A DvP built from this season alone is close to worthless for the first month: replayed over
    # 2025-26, it carried three times the error of a shrunk one across the first thirty game-days.
    # These hold the shrinkage down, because it is invisible in the output - a wrong weight still
    # looks like a plausible number.
    prior_rows = [
        _pbrow("p1", "2025-01-01", "3", "Gam Three", "BBB", "AAA", "away", "G", 2, 36, 10, 4, 9),
        _pbrow("p1", "2025-01-01", "1", "Alpha One", "AAA", "BBB", "home", "G", 2, 34, 10, 5, 8),
    ]
    for r in prior_rows:
        r["season"] = 2025
        r["game_date"] = r["game_date_time"] = "2025-01-01"
    two = normalize_player_box(pd.DataFrame(rows + prior_rows))
    assert set(two["Year"]) == {"2025", "2026"}, "both seasons must survive normalisation"

    bl = build_dvp(two, 2026, prior_k=15)
    b = next(r for r in bl if r["team"] == "BBB" and r["pos"] == "G")
    # BBB allowed to G: 35.0 over 2 games this season, 10.0 over 1 last season.
    # w = 2/(2+15) = 0.1176 -> 0.1176*35 + 0.8824*10 = 12.94
    assert b["games"] == 2 and b["priorGames"] == 1, f"game counts ({b})"
    assert abs(b["wCurrent"] - 2 / 17) < 1e-3, f"weight is games/(games+K) ({b['wCurrent']})"
    assert abs(b["points"] - (2 / 17 * 35 + 15 / 17 * 10)) < 0.02, \
        f"two games must not outvote a full season ({b['points']})"

    # the same club with a long current season leans on the current season instead
    many = pd.DataFrame(rows * 30 + prior_rows)
    many["game_id"] = ["m%d" % i for i in range(len(many))]
    deep = build_dvp(normalize_player_box(many), 2026, prior_k=15)
    d = next(r for r in deep if r["team"] == "BBB" and r["pos"] == "G")
    # 60 current-season games against K=15 is 60/75, so last season is down to a fifth of the say
    assert abs(d["wCurrent"] - 60 / 75) < 1e-6, \
        f"a long season should own its own number ({d['wCurrent']} over {d['games']} games)"
    assert d["wCurrent"] > b["wCurrent"] * 6, "the handover must actually move with games played"

    # K=0 must reproduce exactly what shipped before, so the change can be backed out
    raw = build_dvp(two, 2026, prior_k=0)
    r0 = next(r for r in raw if r["team"] == "BBB" and r["pos"] == "G")
    assert r0["points"] == 35.0 and r0["wCurrent"] == 1.0, \
        f"prior_k=0 must be the old behaviour exactly ({r0['points']})"

    # a club with no current-season game at all shows last season rather than nothing
    only_prior = build_dvp(normalize_player_box(pd.DataFrame(prior_rows)), 2026, prior_k=15)
    op = next(r for r in only_prior if r["team"] == "BBB" and r["pos"] == "G")
    assert op["games"] == 0 and op["points"] == 10.0 and op["wCurrent"] == 0.0, \
        f"opening night must still have a number for every club ({op})"
    # team box synth
    def _tbrow(gid, date, team, opp, score, fga, oreb, to, fta):
        return dict(game_id=gid, season=2026, season_type=2, game_date=date,
                    team_abbreviation=team, team_display_name=team + " Full",
                    opponent_team_abbreviation=opp, team_score=score,
                    total_rebounds=40, assists=25, three_point_field_goals_made=12,
                    three_point_field_goals_attempted=30, field_goals_made=40,
                    field_goals_attempted=fga, free_throws_made=15, free_throws_attempted=fta,
                    offensive_rebounds=oreb, defensive_rebounds=30, steals=7, blocks=5,
                    total_turnovers=to, turnovers=to)
    tb = pd.DataFrame([
        _tbrow("g1","2026-01-01","AAA","BBB",110,88,10,14,20),
        _tbrow("g1","2026-01-01","BBB","AAA",104,90,12,12,18),
        _tbrow("g2","2026-01-03","AAA","BBB",120,92,11,10,22),
        _tbrow("g2","2026-01-03","BBB","AAA",99,85,9,15,16),
    ])
    t = _team_game_rows(tb)
    teams = build_teams([t], cfg, 2026)
    aaa = next(r for r in teams if r["team"] == "AAA")
    assert aaa["points"] == 115.0 and aaa["points_a"] == 101.5, "for/allowed join"
    exp_pace_g1 = 88 - 10 + 14 + 0.44 * 20
    assert abs(t[t.MatchId.eq('g1') & t.Team.eq('AAA')]['pace'].iloc[0] - exp_pace_g1) < 1e-9, "pace formula"
    # schedule synth
    sc = pd.DataFrame([
        dict(id="g1", date="2026-01-01T00:00Z", season=2026, type_id=2,
             status_type_completed=True, home_abbreviation="AAA", away_abbreviation="BBB",
             home_display_name="AAA Full", away_display_name="BBB Full",
             venue_full_name="Synth Arena", home_score=110, away_score=104),
        dict(id="g9", date="2099-01-01T00:00Z", season=2026, type_id=2,
             status_type_completed=False, home_abbreviation="BBB", away_abbreviation="AAA",
             home_display_name="BBB Full", away_display_name="AAA Full",
             venue_full_name="Synth Arena", home_score=None, away_score=None),
    ])
    fixture, results = build_fixture_results([sc])
    assert len(fixture) == 1 and len(results) == 1
    assert results[0]["hs"] == 110 and results[0]["as"] == 104
    lineups = build_lineups(logs, cfg, 2026)
    assert any(l["player"] == "Alpha One" and l["starterPct"] == 1.0 for l in lineups)

    # the top-up source's own ids must not make a second player or a second game
    _mix = logs[(logs["Year"] == "2026")].copy()
    _one = _mix[_mix["Player"] == "Alpha One"].tail(1).copy()
    _one["PlayerId"] = "cba74123-3f1e-58eb-b472-c759a845dd71"; _one["MatchId"] = "6a623d98-109f"
    _lu = build_lineups(pd.concat([_mix, _one], ignore_index=True), cfg, 2026)
    assert sum(1 for l in _lu if l["player"] == "Alpha One") == 1, "a second id made a second lineup row"
    assert next(l for l in _lu if l["player"] == "Alpha One")["playerId"] not in ("", "cba74123-3f1e-58eb-b472-c759a845dd71")
    _raw = pd.DataFrame([dict(athlete_id=101, athlete_display_name="Alpha One", team_abbreviation="AAA"),
                         dict(athlete_id=202, athlete_display_name="Beta Two", team_abbreviation="BBB"),
                         dict(athlete_id=303, athlete_display_name="Same Name", team_abbreviation="AAA"),
                         dict(athlete_id=404, athlete_display_name="Same Name", team_abbreviation="BBB")])
    _sch = pd.DataFrame([dict(id=401000001, date="2026-12-12T01:00Z", home_abbreviation="AAA", away_abbreviation="BBB"),
                         dict(id=401000009, date="2026-12-20T01:00Z", home_abbreviation="AAA", away_abbreviation="BBB")])
    _ex = pd.DataFrame([
        dict(game_id="uuid-1", game_date="2026-12-11", athlete_id="p-uuid-1", athlete_display_name="Alpha One", team_abbreviation="AAA", opponent_team_abbreviation="BBB", home_away="home"),
        dict(game_id="uuid-1", game_date="2026-12-11", athlete_id="p-uuid-2", athlete_display_name="Beta Two", team_abbreviation="BBB", opponent_team_abbreviation="AAA", home_away="away"),
        dict(game_id="uuid-1", game_date="2026-12-11", athlete_id="p-uuid-3", athlete_display_name="Same Name", team_abbreviation="BBB", opponent_team_abbreviation="AAA", home_away="away"),
        dict(game_id="uuid-1", game_date="2026-12-11", athlete_id="p-uuid-4", athlete_display_name="New Signing", team_abbreviation="AAA", opponent_team_abbreviation="BBB", home_away="home"),
        dict(game_id="uuid-2", game_date="2026-12-15", athlete_id="p-uuid-1", athlete_display_name="Alpha One", team_abbreviation="AAA", opponent_team_abbreviation="CCC", home_away="home")])
    _rm = remap_topup_ids(_ex, _raw, _sch)
    assert list(_rm["athlete_id"][:2]) == [101, 202], "top-up players did not take the main source's ids"
    assert _rm["athlete_id"][2] == 404, "a shared name must be settled by the team"
    assert _rm["athlete_id"][3] == "p-uuid-4", "a player the main source has never seen keeps his own id"
    assert set(_rm["game_id"][:4]) == {401000001}, "the game did not take the schedule's id (UTC date is a day on)"
    assert _rm["game_id"][4] == "uuid-2", "a game the schedule cannot place keeps its own id"
    assert list(_ex["game_id"][:1]) == ["uuid-1"], "the caller's frame must not be changed in place"
    glogs = prune_gamelogs(logs)
    assert glogs[0]["home"] in (0, 1) and "pra" in glogs[0]
    for name, obj in [("players", players), ("dvp", dvp), ("teams", teams),
                      ("fixture", fixture), ("results", results),
                      ("lineups", lineups), ("gamelogs", glogs)]:
        json.loads(json.dumps(_clean(obj), allow_nan=False))   # raises on NaN leak

    import pandas as _pd

    # --- OPENING NIGHT MUST NOT LOOK LIKE AN EXHIBITION ----------------------------------
    # valid_teams_by_year drops squads that are not real franchises. It used to do that with a
    # flat floor of 8 games, which on opening night describes every club in the league - so the
    # whole of the new season was filtered away and no gamelogs were written for it until
    # November. The bar scales with the season now; these pin both ends of that.
    _tb = []
    for _t in ("AAA", "BBB", "CCC"):
        _tb.append({"Year": "2027", "Team": _t, "MatchId": f"27-{_t}-1"})
    _open = valid_teams_by_year(_pd.DataFrame(_tb))
    assert _open["2027"] == {"AAA", "BBB", "CCC"}, "one game each is a league, not an exhibition"

    # mid-season: real clubs on 50-ish games, an All-Star squad on two
    _mid = []
    for _t in ("AAA", "BBB", "CCC"):
        for _i in range(50):
            _mid.append({"Year": "2026", "Team": _t, "MatchId": f"26-{_t}-{_i}"})
    for _i in range(2):
        _mid.append({"Year": "2026", "Team": "STARS", "MatchId": f"26-STARS-{_i}"})
    _m = valid_teams_by_year(_pd.DataFrame(_mid))
    assert "STARS" not in _m["2026"], "an exhibition squad must still be dropped"
    assert _m["2026"] == {"AAA", "BBB", "CCC"}, "and the real clubs must all survive"

    # --- THE SEASON ROLLOVER -------------------------------------------------------------
    # The morning after the 2026-27 season opened, the workflow saw that the new season's
    # box-score file existed upstream, called it current, and the build produced players.json
    # with 0 rows and teams.json empty - because existence is not the same as having been
    # played. check_data.py refused to publish, which is the only reason the live tool did not
    # go blank. These pin the question that should have been asked.
    _rows = []
    for _t in ("AAA", "BBB"):
        for _i in range(5):                      # a played season: 5 games each
            _rows.append({"Year": "2026", "Team": _t, "MatchId": f"26-{_t}-{_i}"})
    _rows.append({"Year": "2027", "Team": "AAA", "MatchId": "27-AAA-0"})   # opening night only
    _rows.append({"Year": "2027", "Team": "BBB", "MatchId": "27-BBB-0"})
    _lg = _pd.DataFrame(_rows)
    assert pick_current(_lg, 2027) == 2026, "one game played must not become the current season"
    assert pick_current(_lg, 2026) == 2026, "a played season is left alone"
    # once the new season has been played, it takes over without anyone editing anything
    for _t in ("AAA", "BBB"):
        for _i in range(1, 4):
            _rows.append({"Year": "2027", "Team": _t, "MatchId": f"27-{_t}-{_i}"})
    assert pick_current(_pd.DataFrame(_rows), 2027) == 2027, "a played new season must take over"
    # a season nobody has played at all, with nothing older, still returns something usable
    assert pick_current(_pd.DataFrame([{"Year": "2027", "Team": "AAA", "MatchId": "x"}]),
                        2027) in (2027, "2027")
    assert pick_current(_pd.DataFrame(), 2027) == 2027, "no data: leave the request alone"

    print("selftest: ALL PASS ok")


# ============================================================================
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="nba/data")
    ap.add_argument("--league", default="both", choices=["nba", "wnba", "both"])
    ap.add_argument("--flat", action="store_true",
                    help="write straight into --out instead of --out/<league>")
    ap.add_argument("--nba-seasons", default="2024,2025,2026")
    ap.add_argument("--nba-current", default="2026")
    ap.add_argument("--wnba-seasons", default="2025,2026")
    ap.add_argument("--wnba-current", default="2026")
    ap.add_argument("--password", default="")
    ap.add_argument("--src-local", default=None,
                    help="dir containing {nba,wnba}/{ds}/parquet - skips network")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    global FLAT_OUT
    FLAT_OUT = bool(args.flat)

    if args.selftest:
        selftest()
        return

    leagues = ["nba", "wnba"] if args.league == "both" else [args.league]
    for lg in leagues:
        seasons = [int(s) for s in getattr(args, f"{lg}_seasons").split(",")]
        current = int(getattr(args, f"{lg}_current"))
        run_league(lg, seasons, current, args.out, args.password, args.src_local)


if __name__ == "__main__":
    main()
