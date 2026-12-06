#!/usr/bin/env python3
"""NHL shot attempts - every shot a skater tried, not only the ones that reached the goalie.

    python3 nhl/build_nhl_attempts.py --data nhl/data            # fetch what is new, write attempts.json
    python3 nhl/build_nhl_attempts.py --data nhl/data --max 50   # at most 50 games this run
    python3 nhl/build_nhl_attempts.py --selftest

WHY. The books price shots ON GOAL, and the game logs carry shots on goal. But a shot on goal is
an attempt that was neither blocked nor wide, and those two filters are mostly out of the
shooter's hands - a defenceman's shin, a deflection. Attempts are the steadier measure of how
much a skater is shooting: a man with twelve attempts and one on goal had a different night from
one with two attempts and one on goal, and the game log shows them as the same.

WHERE IT COMES FROM. The league's own play-by-play (api-web.nhle.com/v1/gamecenter/<id>/play-by-play),
one request a game. Four kinds of play are an attempt:

    shot-on-goal   saved by the goalie            -> on goal
    goal           scored                          -> on goal
    missed-shot    wide, over, or off the post
    blocked-shot   blocked by a skater             (the SHOOTER is credited with the attempt)

Shootout attempts are left out: they are not shots in the box score either.

IT CHECKS ITSELF. For every skater-game it builds, "on goal" from the play-by-play is compared
with "shots" in the game log, which comes from a different endpoint. If fewer than MIN_AGREE of
them match exactly, the run fails and writes nothing: a parsing mistake would otherwise publish
numbers that look entirely plausible.

Incremental: a game already in attempts.json is never fetched again.
"""
import argparse, datetime, json, os, sys, time, urllib.request, urllib.error

WEB = "https://api-web.nhle.com/v1"
ON_GOAL = ("shot-on-goal", "goal")
ATTEMPT = ON_GOAL + ("missed-shot", "blocked-shot")
MIN_AGREE = 0.93          # share of skater-games where play-by-play shots on goal == the game log's

def get(url, tries=4):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "jtt-nhl/1.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            last = e
            if e.code == 404:
                return None                      # the game has no play-by-play (yet): a real absence
            time.sleep(1.5 * (i + 1))
        except Exception as e:                   # a dropped connection is not an absence: try again
            last = e
            time.sleep(1.5 * (i + 1))
    raise RuntimeError("could not fetch %s: %r" % (url, last))

def tally(pbp):
    """{playerId: [attempts, on goal, missed, blocked]} for one game's play-by-play."""
    out = {}
    for p in (pbp or {}).get("plays") or []:
        kind = p.get("typeDescKey")
        if kind not in ATTEMPT:
            continue
        if ((p.get("periodDescriptor") or {}).get("periodType") or "").upper() == "SO":
            continue
        d = p.get("details") or {}
        pid = d.get("scoringPlayerId") if kind == "goal" else d.get("shootingPlayerId")
        if pid is None:
            continue
        row = out.setdefault(int(pid), [0, 0, 0, 0])
        row[0] += 1
        if kind in ON_GOAL: row[1] += 1
        elif kind == "missed-shot": row[2] += 1
        else: row[3] += 1
    return out

def agreement(rows, logs):
    """How often play-by-play shots on goal equal the game log's shots, over skater-games in both."""
    want = {(str(r["MatchId"]), int(r["PlayerId"])): int(r.get("shots") or 0) for r in logs if r.get("pos") != "G"}
    same = n = 0
    for mid, pid, att, sog, miss, blk in rows:
        k = (str(mid), int(pid))
        if k in want:
            n += 1; same += 1 if want[k] == sog else 0
    # a skater in the log with shots but no attempt row at all is a miss too
    have = {(str(r[0]), int(r[1])) for r in rows}
    games = {str(r[0]) for r in rows}
    for (mid, pid), s in want.items():
        if mid in games and (mid, pid) not in have:
            n += 1; same += 1 if s == 0 else 0
    return (same / n if n else 1.0), n

def build(data_dir, max_games, pause):
    meta = json.load(open(os.path.join(data_dir, "meta.json")))
    cur = str(meta["currentSeason"])
    logs = json.load(open(os.path.join(data_dir, "gamelogs_%s.json" % cur)))
    path = os.path.join(data_dir, "attempts.json")
    prev = {}
    if os.path.exists(path):
        try: prev = json.load(open(path))
        except ValueError: prev = {}
    if str(prev.get("season")) != cur:
        prev = {}                                 # a new season starts clean
    rows = [list(r) for r in prev.get("rows") or []]
    done = set(str(g) for g in prev.get("games") or [])
    empty = set(str(g) for g in prev.get("noPlays") or [])
    todo = sorted({str(r["MatchId"]) for r in logs} - done - empty)
    print("NHL attempts: season %s | %d games in the logs | %d already built | %d to fetch%s"
          % (cur, len({str(r['MatchId']) for r in logs}), len(done), len(todo),
             " (taking %d this run)" % max_games if len(todo) > max_games else ""))
    new_rows, fetched = [], 0
    for mid in todo[:max_games]:
        pbp = get("%s/gamecenter/%s/play-by-play" % (WEB, mid))
        fetched += 1
        t = tally(pbp)
        if not t:
            empty.add(mid); continue              # no plays listed: remember, do not ask again today
        for pid, (att, sog, miss, blk) in sorted(t.items()):
            new_rows.append([int(mid) if mid.isdigit() else mid, pid, att, sog, miss, blk])
        done.add(mid)
        if pause: time.sleep(pause)
    if new_rows:
        share, n = agreement(new_rows, logs)
        print("  check: play-by-play shots on goal equal the game log's in %.1f%% of %d skater-games" % (share * 100, n))
        if n >= 200 and share < MIN_AGREE:
            print("::error::NHL attempts: only %.1f%% agree with the game logs (need %.0f%%) - nothing written" % (share * 100, MIN_AGREE * 100))
            return 1
    rows += new_rows
    out = {"updated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "season": cur,
           "source": "NHL play-by-play (api-web.nhle.com)", "cols": ["MatchId", "PlayerId", "attempts", "onGoal", "missed", "blocked"],
           "games": sorted(done), "noPlays": sorted(empty) if len(todo) <= max_games else [], "rows": rows}
    json.dump(out, open(path, "w"), separators=(",", ":"))
    print("NHL attempts: %d games, %d skater-games written (%d fetched this run, %d still to do)"
          % (len(done), len(rows), fetched, max(0, len(todo) - max_games)))
    return 0

def selftest():
    P = lambda kind, **d: {"typeDescKey": kind, "periodDescriptor": {"periodType": d.pop("pt", "REG")}, "details": d}
    pbp = {"plays": [P("shot-on-goal", shootingPlayerId=1), P("shot-on-goal", shootingPlayerId=1), P("missed-shot", shootingPlayerId=1),
                     P("blocked-shot", shootingPlayerId=1, blockingPlayerId=9), P("goal", scoringPlayerId=1, assist1PlayerId=2),
                     P("goal", scoringPlayerId=2), P("faceoff", winningPlayerId=1), P("hit", hittingPlayerId=1),
                     P("shot-on-goal", shootingPlayerId=2, pt="SO"), P("goal", scoringPlayerId=1, pt="SO"),
                     P("blocked-shot", blockingPlayerId=9)]}
    t = tally(pbp)
    assert t[1] == [5, 3, 1, 1], t[1]                 # 2 saved + 1 goal on goal, 1 wide, 1 blocked; shootout goal left out
    assert t[2] == [1, 1, 0, 0], t[2]                 # an assist is not an attempt; the shootout shot is not counted
    assert 9 not in t                                  # the blocker gets nothing; a block with no shooter is skipped
    logs = [{"MatchId": 7, "PlayerId": 1, "shots": 3, "pos": "C"}, {"MatchId": 7, "PlayerId": 2, "shots": 1, "pos": "D"},
            {"MatchId": 7, "PlayerId": 3, "shots": 0, "pos": "L"}, {"MatchId": 7, "PlayerId": 4, "shots": 2, "pos": "R"},
            {"MatchId": 7, "PlayerId": 5, "shots": 0, "pos": "G"}]
    rows = [[7, 1, 5, 3, 1, 1], [7, 2, 1, 1, 0, 0]]
    share, n = agreement(rows, logs)
    assert n == 4 and abs(share - 0.75) < 1e-9, (share, n)   # players 1, 2 and 3 agree; player 4's two shots are missing
    assert tally(None) == {} and tally({"plays": []}) == {}
    print("NHL attempts selftest - OK")
    return 0

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="nhl/data"); ap.add_argument("--max", type=int, default=700)
    ap.add_argument("--pause", type=float, default=0.12); ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    return selftest() if a.selftest else build(a.data, a.max, a.pause)

if __name__ == "__main__":
    sys.exit(main())
