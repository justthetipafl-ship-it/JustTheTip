#!/usr/bin/env python3
"""Grade the Game Trends ledger from final scores.

    python3 scripts/grade_game_trends.py --root .       # data/game_log.json -> data/game_report.json
    python3 scripts/grade_game_trends.py --selftest

Game Trends is a take-note tile: runs and patterns in the head to head, line, total and team
totals. Three of its four kinds are measured against TODAY'S number and so cannot be replayed on
history - there was no archive of game lines before 12 Dec 2026. This is how they earn a record
instead: scripts/snapshot_signals.js --games logs each row before its game, as a game leg in the
shape the bet grader settles, and this grades it afterwards with the SAME function that settles a
published tip (grade_bets.settle_team_leg). One rule set, so the tile is never graded more kindly
than a bet would be.

The report is counts by kind: how many were logged, how many landed, lost or pushed. A push
counts for neither side. The page shows a rate for a kind only once thirty have been decided.
"""
import argparse
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import grade_bets as gb      # noqa: E402


def grade(root, rows, results_for=None):
    cache = {}

    def results(sport):
        if sport not in cache:
            cache[sport] = (results_for or gb.results_for)(root, sport)
        return cache[sport]

    changed = 0
    for r in rows:
        if not isinstance(r, dict) or r.get('result') in ('win', 'loss', 'void'):
            continue
        leg = r.get('leg')
        if not isinstance(leg, dict):
            continue
        sport = str(leg.get('sport') or r.get('sport') or '').lower()
        if sport not in gb.SPORT_DIR:
            continue
        out = gb.settle_team_leg(leg, sport, results(sport))
        if out.get('res') in ('win', 'loss', 'void'):
            r['result'] = out['res']
            r['actual'] = out.get('have')
            changed += 1
    return changed


def report(rows):
    def blank():
        return {'logged': 0, 'w': 0, 'l': 0, 'v': 0, 'decided': 0, 'hit': None, 'pending': 0}
    out = {'all': blank(), 'byType': {}, 'bySport': {}}
    for r in rows:
        if not isinstance(r, dict):
            continue
        for bucket in (out['all'], out['byType'].setdefault(str(r.get('type')), blank()),
                       out['bySport'].setdefault(str(r.get('sport')), blank())):
            bucket['logged'] += 1
            res = r.get('result')
            if res == 'win':
                bucket['w'] += 1
            elif res == 'loss':
                bucket['l'] += 1
            elif res == 'void':
                bucket['v'] += 1
            else:
                bucket['pending'] += 1
    for bucket in [out['all']] + list(out['byType'].values()) + list(out['bySport'].values()):
        bucket['decided'] = bucket['w'] + bucket['l']
        bucket['hit'] = round(bucket['w'] / bucket['decided'], 4) if bucket['decided'] else None
    out['updated'] = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ')
    return out


def selftest():
    fails = []

    def chk(name, cond, detail=''):
        print(('  ok   ' if cond else '  FAIL ') + name + ('  ' + str(detail) if detail and not cond else ''))
        if not cond:
            fails.append(name)

    res = [{'season': 2026, 'week': 15, 'home': 'CLE', 'away': 'ATL', 'hs': 24, 'as': 20, 'date': '2026-12-13'},
           {'season': 2026, 'week': 16, 'home': 'NE', 'away': 'MIN', 'date': '2026-12-20'}]
    rf = lambda root, sport: res
    leg = lambda **kw: dict({'kind': 'team', 'sport': 'nfl', 'home': 'CLE', 'away': 'ATL', 'date': '2026-12-13',
                             'matchId': '2026_15_ATL_CLE'}, **kw)
    rows = [{'type': 'run', 'sport': 'nfl', 'leg': leg(market='h2h', team='CLE'), 'result': None},
            {'type': 'line', 'sport': 'nfl', 'leg': leg(market='line', team='ATL', line=3.5), 'result': None},
            {'type': 'total', 'sport': 'nfl', 'leg': leg(market='total', line=44, side='over'), 'result': None},
            {'type': 'teamTotal', 'sport': 'nfl', 'leg': leg(market='teamTotal', team='CLE', line=20.5, side='over'), 'result': None},
            {'type': 'run', 'sport': 'nfl', 'leg': leg(market='h2h', team='NE', home='NE', away='MIN', date='2026-12-20', matchId='2026_16_MIN_NE'), 'result': None},
            {'type': 'run', 'sport': 'nfl', 'leg': leg(market='h2h', team='ATL'), 'result': 'win', 'actual': 99},
            {'type': 'line', 'sport': 'nfl', 'result': None}]
    n = grade('.', rows, rf)
    chk('a row is graded by the bet grader\'s own rule: winner, cover, push, team total', [r['result'] for r in rows[:4]] == ['win', 'loss', 'void', 'win'], [r['result'] for r in rows[:4]])
    chk('what happened is recorded beside it', rows[0]['actual'] == 4 and rows[2]['actual'] == 44)
    chk('a game with no score yet stays open', rows[4]['result'] is None)
    chk('a row already graded is never graded again', rows[5]['result'] == 'win' and rows[5]['actual'] == 99)
    chk('a row with no leg is left alone, not guessed', rows[6]['result'] is None)
    chk('only newly settled rows are counted as changed', n == 4, n)
    rep = report(rows)
    chk('the report counts by kind', rep['byType']['run'] == {'logged': 3, 'w': 2, 'l': 0, 'v': 0, 'decided': 2, 'hit': 1.0, 'pending': 1}, rep['byType']['run'])
    chk('a push is neither a hit nor a miss', rep['byType']['total']['decided'] == 0 and rep['byType']['total']['hit'] is None and rep['byType']['total']['v'] == 1)
    chk('and overall', (rep['all']['logged'], rep['all']['w'], rep['all']['l'], rep['all']['v'], rep['all']['pending']) == (7, 3, 1, 1, 2), rep['all'])
    print('\nselftest: ' + ('FAILED - ' + ', '.join(fails) if fails else 'ALL PASS ok'))
    return 1 if fails else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.')
    ap.add_argument('--log', default=None)
    ap.add_argument('--out', default=None)
    ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    log_path = a.log or os.path.join(a.root, 'data', 'game_log.json')
    out_path = a.out or os.path.join(a.root, 'data', 'game_report.json')
    try:
        with open(log_path, encoding='utf-8') as fh:
            log = json.load(fh)
    except (OSError, ValueError):
        print('no game-trend ledger at %s yet' % log_path)
        return 0
    rows = log.get('rows') if isinstance(log, dict) else log
    rows = rows or []
    n = grade(a.root, rows)
    if n:
        with open(log_path, 'w', encoding='utf-8') as fh:
            json.dump(log, fh, separators=(',', ':'))
    rep = report(rows)
    with open(out_path, 'w', encoding='utf-8') as fh:
        json.dump(rep, fh, separators=(',', ':'))
    al = rep['all']
    print('game trends: %d logged, %d newly graded - %d landed, %d lost, %d pushed, %d waiting' % (
        al['logged'], n, al['w'], al['l'], al['v'], al['pending']))
    return 0


if __name__ == '__main__':
    sys.exit(main())
