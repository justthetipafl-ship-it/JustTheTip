#!/usr/bin/env python3
"""SITE HEALTH. Is the data the site is serving right now fresh, whole and in the right place?

    python3 scripts/health_check.py [--root .] [--out data/health.json] [--runs runs.json]
    python3 scripts/health_check.py --selftest

WHY. Nothing told anyone when something went quietly wrong. On 1 December 2026 the NBA tool ran on
last season's data for eight hours and was noticed by chance. On 6 December bets saved through the
entry page went to a file nothing reads. In both cases every job was green.

data_guard.py stops a bad build being published. This is the other half: it looks at what IS
published, on a clock, and fails loudly when a sport that has games on is stale, when a job has
failed twice running, when the site has not deployed, or when data has turned up on main again.
It writes data/health.json either way, so the page can show the state of its own data.

A sport is judged only while it is in season (a game in its fixture within three days either
side of now). Off-season sports are listed as resting and never raise a problem.
"""
import argparse, datetime as dt, json, os, subprocess, sys

UTC = dt.timezone.utc
SPORTS = ['nba', 'nfl', 'nhl', 'nbl', 'mlb', 'AFL']
ODDS_MAX_NEAR_H = 6       # a game within 24 hours: prices no older than this
ODDS_MAX_FAR_H = 30       # a game within 4 days: at least one of the day's sweeps has landed
BUILD_MAX_H = 36          # an in-season sport is rebuilt daily
DEPLOY_MAX_H = 5          # the clock redeploys every two hours as a backstop
LEDGER_MIN = 500          # the bet ledger has held over a thousand rows since 2026
DATA_PATHS = ['data', 'AFL/data', 'AFL/bundle.json', 'nfl/data', 'mlb/data', 'nbl/data', 'nhl/data', 'nba/data']

def parse_ts(s):
    if s in (None, ''):
        return None
    if isinstance(s, (int, float)):
        return dt.datetime.fromtimestamp(s / (1000 if s > 1e11 else 1), UTC)
    s = str(s).strip()
    if s.isdigit():
        return parse_ts(int(s))
    s = s.replace('Z', '+00:00')
    for fmt in (None, '%Y-%m-%dT%H:%M%z', '%Y-%m-%d'):
        try:
            t = dt.datetime.fromisoformat(s) if fmt is None else dt.datetime.strptime(s, fmt)
            return t if t.tzinfo else t.replace(tzinfo=UTC)
        except ValueError:
            continue
    return None

def game_start(g):
    return parse_ts(g.get('utc') or g.get('gameTimeUTC') or g.get('startTime') or g.get('kickoff') or g.get('date'))

def hours(a, b):
    return (a - b).total_seconds() / 3600.0

def check_sport(s, load, now):
    """-> (state, problems, facts). state: 'in season' | 'resting' | 'missing'."""
    fx = load('%s/data/fixture.json' % s)
    fx = fx if isinstance(fx, list) else ((fx or {}).get('fixture') or (fx or {}).get('games') or [])
    starts = sorted(t for t in (game_start(g) for g in fx if isinstance(g, dict)) if t)
    near = [t for t in starts if -72 <= hours(t, now) <= 96]
    facts, problems = {}, []
    if not near:
        return 'resting', problems, facts
    upcoming = [t for t in starts if t >= now]
    nxt = upcoming[0] if upcoming else None
    if nxt:
        facts['nextGameInHours'] = round(hours(nxt, now), 1)

    odds = load('%s/data/odds.json' % s) or {}
    ou = parse_ts(odds.get('updated'))
    if ou:
        age = hours(now, ou); facts['oddsAgeHours'] = round(age, 1)
        if nxt and hours(nxt, now) <= 24 and age > ODDS_MAX_NEAR_H:
            problems.append('odds are %.0f hours old with a game in %.0f hours' % (age, hours(nxt, now)))
        elif nxt and hours(nxt, now) <= 96 and age > ODDS_MAX_FAR_H:
            problems.append('odds are %.0f hours old' % age)
    elif nxt and hours(nxt, now) <= 24:
        problems.append('odds file has no update time, with a game in %.0f hours' % hours(nxt, now))

    meta = load('%s/data/meta.json' % s) or {}
    built = parse_ts(meta.get('created') or meta.get('built') or meta.get('updated'))
    if built:
        age = hours(now, built); facts['buildAgeHours'] = round(age, 1)
        if age > BUILD_MAX_H:
            problems.append('data was last built %.0f hours ago' % age)
    else:
        facts['buildAgeHours'] = None            # the build does not stamp itself yet: said, not failed

    cur = str(meta.get('currentSeason') or '')
    facts['season'] = cur or None
    if cur:
        per = load('%s/data/gamelogs_%s.json' % (s, cur))
        rows = per if isinstance(per, list) else None
        if rows is None:
            one = load('%s/data/gamelogs.json' % s)
            if isinstance(one, list):
                rows = [r for r in one if str(r.get('Year', r.get('year'))) == cur]
        if rows is not None:
            facts['seasonLogRows'] = len(rows)
            # two weeks into a season every sport has hundreds of rows; none at all is the
            # 1 December failure - the tool pointed at a season it has no games for
            played = [t for t in starts if 0 < hours(now, t) < 24 * 400]
            if not rows and len([t for t in played if hours(now, t) > 48]) >= 10:
                problems.append('no game logs for the current season (%s)' % cur)
    players = load('%s/data/players.json' % s)
    n = len(players) if isinstance(players, list) else len((players or {}).get('players') or [])
    facts['players'] = n
    if n == 0:
        problems.append('players file is empty or missing')
    return 'in season', problems, facts

def check_runs(runs, now, me='Site health'):
    """runs: GitHub's workflow_runs list, newest first. Two failures running is a problem; one is noise."""
    problems, by = [], {}
    for r in runs or []:
        if r.get('status') == 'completed' and r.get('conclusion') in ('success', 'failure', 'timed_out', 'startup_failure'):
            by.setdefault(r.get('name') or '?', []).append(r)
    for name, rs in sorted(by.items()):
        if name == me:
            continue
        bad = lambda r: r.get('conclusion') != 'success'
        if len(rs) >= 2 and bad(rs[0]) and bad(rs[1]):
            n = 0
            for r in rs:
                if not bad(r): break
                n += 1
            problems.append('job "%s" has failed its last %d runs%s' % (name, n, ' or more' if n == len(rs) else ''))
    dep = [r for r in (runs or []) if r.get('name') == 'Deploy site' and r.get('conclusion') == 'success']
    facts = {}
    if dep:
        t = parse_ts(dep[0].get('updated_at') or dep[0].get('created_at'))
        if t:
            facts['deployAgeHours'] = round(hours(now, t), 1)
            if hours(now, t) > DEPLOY_MAX_H:
                problems.append('the site last deployed %.0f hours ago' % hours(now, t))
    elif runs:
        problems.append('no successful site deploy in the recent job history')
    return problems, facts

LIVE_LAG_MAX_MIN = 50     # data publishes about every 15 minutes and the clock deploys as often

def check_live(live, data_sha, now):
    """live: the site's own /deploy.json (which data commit it carries, and when it deployed).
    A site that is not on the newest data AND has not deployed for a while is stuck."""
    if not isinstance(live, dict) or not live.get('dataSha'):
        return ['the live site did not say which data it is serving (deploy.json missing or unreadable)'], {}
    t = parse_ts(live.get('deployedAt'))
    age = hours(now, t) * 60 if t else None
    facts = {'liveDataSha': str(live['dataSha'])[:10], 'liveDeployAgeMin': round(age) if age is not None else None,
             'liveIsCurrent': bool(data_sha) and live['dataSha'] == data_sha}
    if data_sha and live['dataSha'] != data_sha and (age is None or age > LIVE_LAG_MAX_MIN):
        return ['the live site is serving data deployed %s and has not picked up what was published since'
                % ('%d minutes ago' % age if age is not None else 'at an unknown time')], facts
    return [], facts

def run(load, now, tracked_on_main=None, runs=None, live=None, data_sha=None):
    out = {'checked': now.strftime('%Y-%m-%dT%H:%MZ'), 'sports': {}, 'problems': []}
    for s in SPORTS:
        state, probs, facts = check_sport(s, load, now)
        out['sports'][s.lower()] = dict(facts, state=state, ok=not probs)
        out['problems'] += [{'where': s.upper() if len(s) == 3 else s, 'what': p} for p in probs]
    led = load('data/results.json')
    bets = led if isinstance(led, list) else (led or {}).get('bets')
    if not isinstance(bets, list):
        out['problems'].append({'where': 'Bet ledger', 'what': 'data/results.json is missing or unreadable'})
    else:
        out['bets'] = len(bets)
        if len(bets) < LEDGER_MIN:
            out['problems'].append({'where': 'Bet ledger', 'what': 'holds %d bets; it has held over a thousand' % len(bets)})
    if tracked_on_main:
        out['problems'].append({'where': 'Repository', 'what': 'data files are on main again, where the site does not read them: '
                                + ', '.join(tracked_on_main[:4]) + (' and %d more' % (len(tracked_on_main) - 4) if len(tracked_on_main) > 4 else '')})
    if runs is not None:
        probs, facts = check_runs(runs, now)
        out.update(facts)
        out['problems'] += [{'where': 'Jobs', 'what': p} for p in probs]
    if live is not None:
        probs, facts = check_live(live or None, data_sha, now)
        out.update(facts)
        out['problems'] += [{'where': 'Live site', 'what': p} for p in probs]
    out['ok'] = not out['problems']
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.'); ap.add_argument('--out'); ap.add_argument('--runs')
    ap.add_argument('--live', help="the live site's deploy.json, fetched to a file (empty file = could not fetch)")
    ap.add_argument('--data-sha', help='the data branch commit this run was checked against')
    ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    def load(p):
        try:
            with open(os.path.join(a.root, p)) as fh:
                return json.load(fh)
        except Exception:
            return None
    tracked = []
    try:
        r = subprocess.run(['git', '-C', a.root, 'ls-files', '--'] + DATA_PATHS, capture_output=True, text=True)
        tracked = [x for x in r.stdout.split('\n') if x]
    except Exception:
        pass
    runs = None
    if a.runs:
        try:
            j = json.load(open(a.runs)); runs = j.get('workflow_runs', j) if isinstance(j, dict) else j
        except Exception:
            runs = None
    live = None
    if a.live:
        try:
            live = json.load(open(a.live))
        except Exception:
            live = {}                               # asked for and unreadable: that is itself a finding
    res = run(load, dt.datetime.now(UTC), tracked, runs, live, a.data_sha)
    if a.out:
        os.makedirs(os.path.dirname(a.out) or '.', exist_ok=True)
        json.dump(res, open(a.out, 'w'), indent=1)
    for s, v in res['sports'].items():
        print('%-4s %-10s %s' % (s.upper(), v['state'], '' if v['state'] != 'in season' else
              ', '.join('%s %s' % (k, v[k]) for k in ('nextGameInHours', 'oddsAgeHours', 'buildAgeHours', 'season', 'seasonLogRows', 'players') if k in v)))
    print('bets on file: %s   last deploy: %s h ago' % (res.get('bets'), res.get('deployAgeHours')))
    if 'liveIsCurrent' in res:
        print('live site: data %s, deployed %s min ago, %s' % (res.get('liveDataSha'), res.get('liveDeployAgeMin'),
              'current' if res['liveIsCurrent'] else 'behind the data branch'))
    if res['ok']:
        print('HEALTH: ok'); return 0
    print('HEALTH: %d problem(s)' % len(res['problems']))
    for p in res['problems']:
        print('::error::%s: %s' % (p['where'], p['what']))
    return 1

def selftest():
    now = dt.datetime(2026, 12, 6, 6, 0, tzinfo=UTC)
    iso = lambda h: (now + dt.timedelta(hours=h)).strftime('%Y-%m-%dT%H:%M:%SZ')
    def world(**over):
        w = {'nba/data/fixture.json': [{'utc': iso(-30 * 24 + i * 24)} for i in range(40)],
             'nba/data/odds.json': {'updated': iso(-2)},
             'nba/data/meta.json': {'created': iso(-10), 'currentSeason': '2027'},
             'nba/data/gamelogs_2027.json': [{'Year': '2027'}] * 5000,
             'nba/data/players.json': [{'name': 'a'}] * 500,
             'AFL/data/fixture.json': [{'utc': iso(-70 * 24)}],
             'data/results.json': {'bets': [{}] * 1090}}
        w.update(over); return w
    good_runs = [{'name': 'Deploy site', 'status': 'completed', 'conclusion': 'success', 'updated_at': iso(-1)},
                 {'name': 'NBA', 'status': 'completed', 'conclusion': 'success'}]
    def t(why, w, want, tracked=None, runs=good_runs):
        r = run(lambda p: w.get(p), now, tracked, runs)
        got = [p['where'] + ': ' + p['what'] for p in r['problems']]
        good = (not got) if want is None else any(want in g for g in got)
        print(('  ok   ' if good else '  FAIL ') + why + (' -> ' + '; '.join(got) if got else ''))
        return good
    res = [
        t('a healthy site raises nothing', world(), None),
        t('an off-season sport is resting, not a problem', world(), None),
        t('stale odds before a game', world(**{'nba/data/odds.json': {'updated': iso(-9)}}), 'odds are 9 hours old'),
        t('a build that has not run for two days', world(**{'nba/data/meta.json': {'created': iso(-50), 'currentSeason': '2027'}}), 'last built 50 hours ago'),
        t('1 Dec: pointed at a season with no games', world(**{'nba/data/meta.json': {'created': iso(-3), 'currentSeason': '2028'}, 'nba/data/gamelogs_2028.json': []}), 'no game logs for the current season'),
        t('6 Dec: a four-bet ledger', world(**{'data/results.json': {'bets': [{}] * 4}}), 'holds 4 bets'),
        t('6 Dec: data saved to main', world(), 'on main again', tracked=['data/results.json']),
        t('a job that has failed twice running', world(), 'failed its last 2 runs',
          runs=good_runs + [{'name': 'NFL', 'status': 'completed', 'conclusion': 'failure'}] * 2 + [{'name': 'NFL', 'status': 'completed', 'conclusion': 'success'}]),
        t('one failure on its own is noise', world(), None,
          runs=good_runs + [{'name': 'NFL', 'status': 'completed', 'conclusion': 'failure'}, {'name': 'NFL', 'status': 'completed', 'conclusion': 'success'}]),
        t('the site not deploying', world(), 'last deployed 9 hours ago',
          runs=[{'name': 'Deploy site', 'status': 'completed', 'conclusion': 'success', 'updated_at': iso(-9)}]),
        t('a build with no time stamp is noted, not failed', world(**{'nba/data/meta.json': {'currentSeason': '2027'}}), None),
    ]
    def tl(why, live, sha, want):
        r = run(lambda p: world().get(p), now, None, good_runs, live, sha)
        got = [p['where'] + ': ' + p['what'] for p in r['problems']]
        good = (not got) if want is None else any(want in g for g in got)
        print(('  ok   ' if good else '  FAIL ') + why + (' -> ' + '; '.join(got) if got else ''))
        return good
    res += [
        tl('the live site on the newest data', {'dataSha': 'aaa', 'deployedAt': iso(-3)}, 'aaa', None),
        tl('a few minutes behind is normal', {'dataSha': 'old', 'deployedAt': iso(-0.4)}, 'new', None),
        tl('6 Dec: data published and the site not picking it up', {'dataSha': 'old', 'deployedAt': iso(-1.5)}, 'new', 'has not picked up'),
        tl('the live site not answering is a finding, not a pass', {}, 'new', 'did not say which data'),
    ]
    print('health selftest: %d of %d' % (sum(res), len(res)))
    return 0 if all(res) else 1

if __name__ == '__main__':
    sys.exit(main())
