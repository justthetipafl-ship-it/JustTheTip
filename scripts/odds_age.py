#!/usr/bin/env python3
"""How long each book's price has stood.

    python3 scripts/odds_age.py --selftest

The odds file held a price for every book and no time for any of them, so a book that stopped
updating a market looked exactly like one quoting a live price - and the tool's arb and middle
reads, which compare two books, could not tell a real gap from a stale one. In 58 days of NBA
prices that produced 3,567 "arbs", some of 30%.

The feed gives no per-price time that this pipeline keeps, so the age is worked out here from
what was held before: a row whose over and under are both unchanged since the previous file has
stood since that file's own start for it; anything new or repriced starts again at zero.

Each row in lines / alt / books gets "age": whole minutes unchanged. Zero is left off, which
keeps the file small - on a fresh pull most rows have not moved.
"""
import datetime
import sys

BLOCKS = ('lines', 'alt', 'books')


def _dt(v):
    if not v:
        return None
    try:
        return datetime.datetime.strptime(str(v)[:16], '%Y-%m-%dT%H:%M').replace(tzinfo=datetime.timezone.utc)
    except ValueError:
        return None


def _key(r):
    return (r.get('player'), r.get('market'), r.get('line'), r.get('book'))


def stamp_ages(data, prev):
    """Write an age onto every price row of `data`, from the file it replaces. Returns
    (rows, carried) - how many rows there were and how many kept a price from before."""
    now, was = _dt(data.get('updated')), _dt((prev or {}).get('updated'))
    held = {}
    if was and now and now >= was:
        for b in BLOCKS:
            for r in (prev.get(b) or []):
                if isinstance(r, dict):
                    held[_key(r)] = r
    gap = int((now - was).total_seconds() // 60) if (was and now and now >= was) else 0
    rows = carried = 0
    for b in BLOCKS:
        for r in (data.get(b) or []):
            rows += 1
            r.pop('age', None)
            h = held.get(_key(r))
            if h is not None and h.get('over') == r.get('over') and h.get('under') == r.get('under'):
                age = int(h.get('age') or 0) + gap
                if age > 0:
                    r['age'] = age
                carried += 1
    return rows, carried


def selftest():
    ok = [True]

    def check(name, cond, detail=''):
        print(('  ok   ' if cond else '  FAIL ') + name + (('  ' + detail) if detail else ''))
        if not cond:
            ok[0] = False

    def row(book, over, under=None, line=24.5, age=None):
        r = {'player': 'A Player', 'market': 'points', 'line': line, 'over': over, 'under': under, 'book': book}
        if age is not None:
            r['age'] = age
        return r

    prev = {'updated': '2026-12-12T00:00Z', 'lines': [row('Unibet', 1.9, 1.9), row('TAB', 1.85, 1.95, age=120)],
            'alt': [row('Unibet', 1.4, None, 19.5)], 'books': [row('Unibet', 1.9, 1.9)]}
    data = {'updated': '2026-12-12T00:45Z', 'lines': [row('Unibet', 1.9, 1.9), row('TAB', 1.87, 1.95), row('Bet365', 2.0, 1.8)],
            'alt': [row('Unibet', 1.4, None, 19.5)], 'books': [row('Unibet', 1.9, 1.9)]}
    n, c = stamp_ages(data, prev)
    L = {r['book']: r for r in data['lines']}
    check('an unchanged price is as old as the gap between the two files', L['Unibet'].get('age') == 45)
    check('a repriced row starts again, even if only one side moved', 'age' not in L['TAB'])
    check('a row that was not there before has no age', 'age' not in L['Bet365'])
    check('ladder rungs and the per-book copy are stamped too', data['alt'][0].get('age') == 45 and data['books'][0].get('age') == 45)
    check('the counts say how many rows kept a price', (n, c) == (5, 3), '(%d rows, %d carried)' % (n, c))

    # ages add up across pulls
    nxt = {'updated': '2026-12-12T01:15Z', 'lines': [row('Unibet', 1.9, 1.9)], 'alt': [], 'books': []}
    stamp_ages(nxt, data)
    check('and it keeps adding across pulls', nxt['lines'][0].get('age') == 75)
    prev2 = {'updated': '2026-12-12T00:00Z', 'lines': [row('TAB', 1.85, 1.95, age=120)], 'alt': [], 'books': []}
    d2 = {'updated': '2026-12-12T00:30Z', 'lines': [row('TAB', 1.85, 1.95)], 'alt': [], 'books': []}
    stamp_ages(d2, prev2)
    check('an age already held is carried forward', d2['lines'][0].get('age') == 150)

    # nothing to compare with: no ages, no crash
    d3 = {'updated': '2026-12-12T00:30Z', 'lines': [row('TAB', 1.85, 1.95)], 'alt': [], 'books': []}
    check('a first file has no ages', stamp_ages(d3, None) == (1, 0) and 'age' not in d3['lines'][0])
    d4 = {'updated': '2026-12-12T00:30Z', 'lines': [row('TAB', 1.85, 1.95)], 'alt': [], 'books': []}
    stamp_ages(d4, {'updated': 'not a time', 'lines': [row('TAB', 1.85, 1.95)]})
    check('a previous file with no readable time is ignored', 'age' not in d4['lines'][0])
    d5 = {'updated': '2026-12-12T00:30Z', 'lines': [row('TAB', 1.85, 1.95)], 'alt': [], 'books': []}
    stamp_ages(d5, {'updated': '2026-12-13T00:30Z', 'lines': [row('TAB', 1.85, 1.95)]})
    check('nor is one dated after this pull', 'age' not in d5['lines'][0])
    # a stale age on the incoming row is never trusted
    d6 = {'updated': '2026-12-12T00:30Z', 'lines': [row('TAB', 1.85, 1.95, age=999)], 'alt': [], 'books': []}
    stamp_ages(d6, None)
    check('an age already on an incoming row is cleared, not kept', 'age' not in d6['lines'][0])
    # same player and line at another book is a different price
    d7 = {'updated': '2026-12-12T00:45Z', 'lines': [row('Ladbrokes', 1.9, 1.9)], 'alt': [], 'books': []}
    stamp_ages(d7, prev)
    check('another book at the same line and price does not inherit an age', 'age' not in d7['lines'][0])

    print('\n' + ('ALL GREEN' if ok[0] else 'FAILED'))
    return 0 if ok[0] else 1


if __name__ == '__main__':
    sys.exit(selftest() if '--selftest' in sys.argv else 0)
