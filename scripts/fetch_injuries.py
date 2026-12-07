#!/usr/bin/env python3
"""ESPN injury report -> <sport>/data/injury.json, in the same shape NFL's already uses:
     [{Team, Player, Position, Injury, Status}]

   usage:  python3 scripts/fetch_injuries.py NHL nhl
           python3 scripts/fetch_injuries.py MLB mlb
           python3 scripts/fetch_injuries.py NBA nba --near 8     only if a game starts within 8 hours
                                                                  (or started in the last 2)

   NBA (7 Dec 2026). The NBA file used to be written only by the twice-daily build, at 12:00 and
   21:00 UTC - and the first tip that day was 20:30, so the page's "tonight's injury list" was
   eight hours old when it mattered. ESPN publishes no starting five before a game (checked 21
   minutes before a tip: none), so this report IS the late team news the site can get. --near lets
   a half-hourly job ask often and fetch only when a game is close.
   NBA rows keep ESPN's full team name ("Atlanta Hawks"), because that is what the NBA build has
   always written and what the page's team matching for NBA is built around.

   Every successful fetch also writes injury_meta.json {updated, source, rows}, so the page can
   say how old the list is instead of calling it "tonight's" on trust.

   Team is written as OUR club code, matched by nickname against <dir>/data/teams.json
   ("Anaheim Ducks" -> ANA, "Athletics" -> ATH). The lab ignores an injury whose club code doesn't
   match the player's - silently - so ESPN's own abbreviations (LA, NJ, TB...) must never leak in.

   Status is ESPN's word (Out / Day-To-Day / Injured Reserve / Suspension). The lab reads Out,
   Injured Reserve and Suspension as OUT (excluded from every signal) and Day-To-Day as doubtful.

   A failed fetch writes nothing: the last good injury.json stays, rather than an empty report
   that would clear everyone as fit.                                                              """
import datetime, json, os, sys, unicodedata
import urllib.request

ENDPOINT = {
    'NHL': 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/injuries',
    'MLB': 'https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/injuries',
    'NBA': 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries',
}
FULL_NAME_TEAMS = {'NBA'}      # sports whose injury.json names teams in full, not by our code

def game_near(dir_, hours, now=None, fixture=None):
    """True if a game in <dir>/data/fixture.json starts within `hours`, or started in the last 2.
    A fixture that cannot be read answers True: better one fetch too many than a stale list."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    if fixture is None:
        try:
            fixture = json.load(open(os.path.join(dir_, 'data', 'fixture.json')))
        except Exception:
            return True
    rows = fixture if isinstance(fixture, list) else (fixture.get('games') or [])
    for g in rows:
        v = str((g or {}).get('utc') or '')
        if not v:
            continue
        try:
            t = datetime.datetime.fromisoformat(v.replace('Z', '+00:00'))
            if t.tzinfo is None:
                t = t.replace(tzinfo=datetime.timezone.utc)
        except ValueError:
            continue
        d = (t - now).total_seconds() / 3600
        if -2 <= d <= hours:
            return True
    return False

def fold(s):
    s = unicodedata.normalize('NFD', str(s or ''))
    return ''.join(c for c in s if unicodedata.category(c) != 'Mn').lower()

def our_teams(dir_):
    try:
        rows = json.load(open(os.path.join(dir_, 'data', 'teams.json')))
    except Exception as e:
        sys.exit(f'[injuries] cannot read {dir_}/data/teams.json: {e}')
    if isinstance(rows, dict):
        rows = list(rows.values())
    out = []
    for t in rows:
        code = t.get('team')
        nick = t.get('teamFull') or t.get('name') or ''
        if code:
            out.append((code, fold(nick).strip()))
    return out

def match_team(espn_name, espn_abbr, teams):
    n = fold(espn_name).strip()
    for code, nick in teams:                      # nickname is the reliable key
        if nick and (n == nick or n.endswith(' ' + nick)):
            return code
    for code, _ in teams:                         # then an exact code match
        if espn_abbr and code.upper() == str(espn_abbr).upper():
            return code
    return None

def parse(payload, teams, full_names=False):
    rows, unmatched = [], set()
    for tm in (payload.get('injuries') or []):
        tname = tm.get('displayName') or (tm.get('team') or {}).get('displayName') or ''
        tabbr = tm.get('abbreviation') or (tm.get('team') or {}).get('abbreviation')
        for it in (tm.get('injuries') or []):
            ath = it.get('athlete') or {}
            name = ath.get('displayName') or ath.get('fullName')
            if not name:
                continue
            a_team = ath.get('team') or {}
            code = (tname or a_team.get('displayName', '')) if full_names else \
                match_team(tname or a_team.get('displayName', ''), tabbr or a_team.get('abbreviation'), teams)
            if not code:
                unmatched.add(tname or a_team.get('displayName', '?'))
                continue
            det = it.get('details') or {}
            injury = det.get('type') or (it.get('type') or {}).get('description') or it.get('shortComment') or ''
            pos = (ath.get('position') or {}).get('abbreviation') or ''
            rows.append({'Team': code, 'Player': name, 'Position': pos, 'Injury': injury,
                         'Status': it.get('status') or (it.get('type') or {}).get('name') or ''})
    return rows, unmatched

def main():
    if len(sys.argv) < 3 or sys.argv[1].upper() not in ENDPOINT:
        sys.exit('usage: fetch_injuries.py NHL|MLB|NBA <sport dir> [--near HOURS]')
    sport, dir_ = sys.argv[1].upper(), sys.argv[2]
    if '--near' in sys.argv:
        hours = float(sys.argv[sys.argv.index('--near') + 1])
        if not game_near(dir_, hours):
            print(f'[injuries] {sport}: no game within {hours:g} hours - not fetching')
            return
    full = sport in FULL_NAME_TEAMS
    teams = [] if full else our_teams(dir_)
    try:
        req = urllib.request.Request(ENDPOINT[sport], headers={'User-Agent': 'Mozilla/5.0 JTT'})
        payload = json.load(urllib.request.urlopen(req, timeout=30))
    except Exception as e:
        print(f'[injuries] {sport} fetch failed ({e}) - keeping the previous injury.json')
        return
    rows, unmatched = parse(payload, teams, full)
    if unmatched:
        print(f'[injuries] WARNING {len(unmatched)} ESPN team(s) not matched to teams.json: {sorted(unmatched)}')
    if not rows and (payload.get('injuries') or []):
        print('[injuries] parsed 0 rows from a non-empty report - ESPN may have changed shape; keeping the previous file')
        return
    path = os.path.join(dir_, 'data', 'injury.json')
    json.dump(rows, open(path, 'w'), separators=(',', ':'))
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ')
    json.dump({'updated': stamp, 'source': 'ESPN injury report', 'rows': len(rows)},
              open(os.path.join(dir_, 'data', 'injury_meta.json'), 'w'), separators=(',', ':'))
    by = {}
    for r in rows:
        by[r['Status']] = by.get(r['Status'], 0) + 1
    print(f'[injuries] {sport}: {len(rows)} rows across {len({r["Team"] for r in rows})} clubs -> {path} | {by}')

if __name__ == '__main__':
    if '--selftest' in sys.argv:
        teams = [('ANA', 'ducks'), ('LAK', 'kings'), ('ATH', 'athletics'), ('UTA', 'mammoth')]
        sample = {'injuries': [
            {'displayName': 'Anaheim Ducks', 'injuries': [{'status': 'Out', 'athlete': {'displayName': 'Trevor Zegras',
              'position': {'abbreviation': 'C'}}, 'details': {'type': 'Knee'}}]},
            {'displayName': 'Los Angeles Kings', 'abbreviation': 'LA', 'injuries': [{'status': 'Day-To-Day',
              'athlete': {'displayName': 'Adrian Kempe', 'position': {'abbreviation': 'RW'}}, 'details': {'type': 'Upper Body'}}]},
            {'displayName': 'Athletics', 'injuries': [{'status': 'Injured Reserve', 'athlete': {'displayName': 'Luis Severino'}}]},
            {'displayName': 'Utah Mammoth', 'injuries': [{'status': 'Suspension', 'athlete': {'displayName': 'X Player'}}]},
            {'displayName': 'Nowhere Nobodies', 'injuries': [{'status': 'Out', 'athlete': {'displayName': 'Ghost'}}]}]}
        rows, un = parse(sample, teams)
        codes = [(r['Player'], r['Team'], r['Status']) for r in rows]
        assert codes == [('Trevor Zegras', 'ANA', 'Out'), ('Adrian Kempe', 'LAK', 'Day-To-Day'),
                         ('Luis Severino', 'ATH', 'Injured Reserve'), ('X Player', 'UTA', 'Suspension')], codes
        assert un == {'Nowhere Nobodies'}, un
        # NBA keeps the full name and needs no teams.json
        rows, un = parse(sample, [], True)
        assert rows[0]['Team'] == 'Anaheim Ducks' and len(rows) == 5 and not un, (rows, un)
        # the gate: a game in 3 hours is near, one in 30 hours is not, one that began 90 minutes ago still is
        T = datetime.datetime(2026, 12, 6, 20, 0, tzinfo=datetime.timezone.utc)
        fx = lambda *ts: [{'utc': t} for t in ts]
        assert game_near('x', 8, T, fx('2026-12-06T23:00Z'))
        assert not game_near('x', 8, T, fx('2026-12-08T02:00Z'))
        assert game_near('x', 8, T, fx('2026-12-06T18:30:00Z'))
        assert not game_near('x', 8, T, fx('2026-12-06T17:00Z'))
        assert not game_near('x', 8, T, fx('', 'not a time'))
        assert game_near('/nowhere', 8, T)                      # unreadable fixture: fetch anyway
        print('selftest ok:', codes, '| unmatched reported:', un)
    else:
        main()
