#!/usr/bin/env python3
"""Fetch player-prop odds from RapidOddsAPI and write a JTT-shaped odds.json.

Usage: fetch_odds.py <SPORT_ID> <output_path> [--force] [--window N]
  SPORT_ID: WNBA | MLB   (extend SPORTS below for more)
  --force     pull now regardless of timing (the pre-ladder run uses this)
  --window N  pull once when within N hours before the first game (default 3)
Reads the API key from the ROA_API_KEY environment variable.

Output matches the AFL odds.json shape the shell already parses:
  {updated, source, books, lines:[{player,market,line,over,under,book}],
   alt:[...X+ milestone ladders...], matchOdds:{...}}

Credits per run = len(market_types) * ceil(len(BOOKMAKERS)/5) + nothing on empty slates.
"""
import json
import math
import os
import sys
import datetime

from rapidoddsapi import RapidOddsAPI
from rapidoddsapi.helpers import group_games

def _load(path):
    try:
        with open(path) as fh:
            return json.load(fh)
    except Exception:
        return None


def _parse_dt(v):
    if not v:
        return None
    try:
        return datetime.datetime.fromisoformat(str(v).replace('Z', '').replace('+00:00', ''))
    except Exception:
        return None


def _first_game(fixture, now):
    times = []
    for g in (fixture or []):
        for k in ('gameTimeUTC', 'utc', 'commence_time', 'commence', 'start'):
            dt = _parse_dt(g.get(k))
            if dt:
                times.append(dt)
                break
    up = [t for t in times if t > now]
    return min(up) if up else None


def should_pull(out_path, force, window_hours, within_hours=None, every_mins=None):
    """Decide whether this run pulls.

    --force                     always (the daily sweep)
    --window N                  once, when the window opens N hours before the first game
    --within H --every M        REFRESH MODE: pull whenever the next game is within H hours and the
                                stored file is older than M minutes.

    Refresh mode is what keeps prices current through a slate. --window latches ("already pulled
    this window"), so extra crons under it do nothing; refresh mode re-pulls on a timer while games
    are near and spends nothing on days with none. _first_game only returns games still to start,
    so as a slate progresses the target moves to the next game and the refresh follows it.
    """
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    if force:
        return True, 'forced (sweep)'
    base = os.path.dirname(out_path) or '.'
    fg = _first_game(_load(os.path.join(base, 'fixture.json')) or [], now)
    if fg is None:
        return False, 'no upcoming games'
    prev = _load(out_path)
    upd = _parse_dt(prev.get('updated')) if isinstance(prev, dict) else None
    if within_hours is not None:
        if now < fg - datetime.timedelta(hours=within_hours):
            return False, 'next game %s UTC is more than %gh away' % (fg.strftime('%Y-%m-%d %H:%M'), within_hours)
        if every_mins and upd is not None:
            age = (now - upd).total_seconds() / 60.0
            if age < every_mins:
                return False, 'refreshed %.0f min ago (every %g)' % (age, every_mins)
        return True, 'refresh (next game %s UTC)' % fg.strftime('%Y-%m-%d %H:%M')
    window_start = fg - datetime.timedelta(hours=window_hours)
    if now < window_start:
        return False, 'before window (first game %s UTC)' % fg.strftime('%Y-%m-%d %H:%M')
    if upd and upd >= window_start:
        return False, 'already pulled this window'
    return True, 'window open (first game %s UTC)' % fg.strftime('%Y-%m-%d %H:%M')


BOOKMAKERS = ['Sportsbet', 'TAB', 'Pointsbet', 'Ladbrokes', 'Unibet', 'BetRight', 'Dabble', 'Bet365']

# REFERENCE BOOKS: asked for in the same request, but never a price a reader can take.
# Pinnacle is the sharpest book widely quoted, so its two-way price with the margin removed is the
# usual yardstick for what a line is really worth - which is what an expected-value figure needs.
# Australians cannot bet there, so its rows are kept OUT of books / lines / alt / matchOdds (every
# best-price, book list and signal on the site reads those) and written to a separate `ref` block
# that only the EV calculation opens. Nine books is still two batches of five, so this costs no
# extra credits.
REF_BOOKS = ['Pinnacle']

# EXCHANGE BOOKS: a peer-to-peer exchange, where the prices are other people's resting orders and
# each comes with the money standing behind it. Kept apart from everything else, in an `ex` block:
# not a price a reader here can take (Novig is a US exchange), and not a reference in the Pinnacle
# sense either - it is read differently. What the exchange will pay on the UNDER, and how much is
# resting there, is the yardstick for a bookmaker's OVER, and the other way about.
# One exchange is the tenth book and still two batches of five, so it costs no extra credits.
# Probed 6 Dec 2026: Novig sent 5,048 NBA and 8,370 NFL player prices, each with its depth.
EX_BOOKS = ['Novig']
EX_MIN_PRICE, EX_MAX_PRICE = 1.05, 15.0     # outside this a line is a longshot rung nobody compares with
def is_ex_book(name):
    n = str(name or '').strip().lower()
    return any(n == b.lower() for b in EX_BOOKS)

def exchange_block(resp, mkmap, sport):
    """Two-way player lines from the exchange books, with the money resting at each price.

    Per row: over / under are the best prices on offer; overLiq / underLiq the stake that can be
    matched at that price; overDeep / underDeep the stake across every price level the feed lists
    (the best price and up to three behind it). A row needs both sides: one side alone says
    nothing about the other."""
    acc, names = {}, set()
    for g in group_games(resp):
        for bk in g.get('bookmakers', []):
            book = bk.get('name', '')
            if not is_ex_book(book):
                continue
            names.add(book)
            for mkt in bk.get('markets', []):
                jm, is_alt = jtt_market(mkt.get('key', ''), mkmap)
                if not jm or is_alt:
                    continue
                for o in mkt.get('outcomes', []):
                    player, point, price = o.get('player_name'), o.get('point'), o.get('price')
                    side = (o.get('name') or '').lower()
                    if player is None or point is None or not price or side[:1] not in ('o', 'u'):
                        continue
                    try:
                        price = float(price); liq = float(o.get('liquidity') or 0)
                        deep = liq + sum(float(x.get('liquidity') or 0) for x in (o.get('alt_prices') or []))
                    except (TypeError, ValueError):
                        continue
                    rec = acc.setdefault((player, jm, float(point), book), {})
                    k = 'over' if side[0] == 'o' else 'under'
                    rec[k], rec[k + 'Liq'], rec[k + 'Deep'] = price, round(liq, 2), round(deep, 2)
    rows = []
    for (player, jm, line, book), r in acc.items():
        if 'over' not in r or 'under' not in r:
            continue
        if not (EX_MIN_PRICE <= r['over'] <= EX_MAX_PRICE and EX_MIN_PRICE <= r['under'] <= EX_MAX_PRICE):
            continue
        rows.append(dict(player=player, market=jm, line=line, book=book, **r))
    return {'bookNames': sorted(names), 'lines': rows}

# PROBE BOOKS: asked for on one run to see what a book sends, and nothing more. Named in the
# JTT_PROBE_BOOKS environment variable (comma separated) for that run only. Their rows are logged
# and thrown away - not prices, not reference - so a probe can never change what the site shows.
PROBE_BOOKS = [b.strip() for b in os.environ.get('JTT_PROBE_BOOKS', '').split(',') if b.strip()]
def is_probe_book(name):
    n = str(name or '').strip().lower()
    return any(n == b.lower() for b in PROBE_BOOKS)

def probe_report(resp, sport):
    """Print, per probe book, which markets it sent, how many prices, and raw examples - with
    every field, because the question is what the feed carries (a lay side? resting money?)."""
    seen = {}
    for g in group_games(resp):
        for bk in g.get('bookmakers', []):
            nm = bk.get('name', '')
            if not is_probe_book(nm):
                continue
            b = seen.setdefault(nm, {'games': 0, 'mk': {}, 'bkkeys': set(), 'mkkeys': set()})
            b['games'] += 1
            b['bkkeys'].update(k for k in bk if k != 'markets')
            for mkt in bk.get('markets', []):
                b['mkkeys'].update(k for k in mkt if k != 'outcomes')
                e = b['mk'].setdefault(mkt.get('key', '?'), [0, []])
                outs = mkt.get('outcomes', [])
                e[0] += len(outs)
                if len(e[1]) < 2:
                    e[1].extend(outs[:2 - len(e[1])])
    for want in PROBE_BOOKS:
        got = [k for k in seen if k.lower() == want.lower()]
        if not got:
            print('PROBE %s %s: sent nothing' % (sport, want)); continue
        b = seen[got[0]]
        print('PROBE %s %s: %d games | book fields %s | market fields %s' % (sport, got[0], b['games'], sorted(b['bkkeys']), sorted(b['mkkeys'])))
        for k, (n, ex) in sorted(b['mk'].items()):
            print('PROBE   %-34s %5d prices  e.g. %s' % (k, n, json.dumps(ex)[:330]))

# BETSLIP LINKS (17 Dec 2026). The feed now says every selection carries a link that opens the
# bookmaker with that selection in the slip. Before the page does anything with them, this counts
# what actually arrives: which field it is, for which books and markets, and how much it would add
# to the odds file. It is a report in the log and nothing else - no link is stored, and no price
# changes. The field name is not assumed: any string field that reads as a link is counted.
LINK_SEEN = {}
def link_fields(d):
    """(field, value) for every field of a feed row that reads as a link."""
    out = []
    for k, v in (d or {}).items():
        if not isinstance(v, str) or not v:
            continue
        kl = str(k).lower()
        if '://' in v[:40] or (('link' in kl or 'url' in kl) and len(v) > 8):
            out.append((k, v))
    return out

def link_tally(resp):
    """Per bookmaker we show: prices sent, prices with a link, by market, and the bytes of links."""
    seen = {}
    for g in group_games(resp):
        for bk in g.get('bookmakers', []):
            nm = bk.get('name', '')
            if is_ref_book(nm) or is_ex_book(nm) or is_probe_book(nm):
                continue
            b = seen.setdefault(nm, {'n': 0, 'with': 0, 'bytes': 0, 'fields': {}, 'keys': set(), 'mk': {}, 'eg': None,
                                     'bookLinks': [k for k, _ in link_fields({k: v for k, v in bk.items() if k != 'markets'})]})
            for mkt in bk.get('markets', []):
                m = b['mk'].setdefault(mkt.get('key', '?'), [0, 0])
                mlinks = link_fields({k: v for k, v in mkt.items() if k != 'outcomes'})
                for o in mkt.get('outcomes', []):
                    b['n'] += 1; m[0] += 1
                    b['keys'].update(o.keys())
                    links = link_fields(o) or mlinks      # a link on the market counts for its prices
                    if not links:
                        continue
                    b['with'] += 1; m[1] += 1
                    b['bytes'] += len(links[0][1])
                    for k, _ in links:
                        b['fields'][k] = b['fields'].get(k, 0) + 1
                    if b['eg'] is None:
                        b['eg'] = links[0][1]
    return seen

def link_report(resp, sport, file_bytes=0, secret=''):
    seen = link_tally(resp)
    LINK_SEEN[sport] = seen
    if not seen:
        print('%s betslip links: no bookmaker rows to count' % sport); return seen
    tot_n = sum(b['n'] for b in seen.values()); tot_w = sum(b['with'] for b in seen.values()); tot_b = sum(b['bytes'] for b in seen.values())
    print('%s betslip links: %d of %d prices carry one (%d%%) | %s of link text%s' % (
        sport, tot_w, tot_n, round(100.0 * tot_w / tot_n) if tot_n else 0, '%.0f kB' % (tot_b / 1024.0),
        (' against an odds file of %.0f kB' % (file_bytes / 1024.0)) if file_bytes else ''))
    for nm in sorted(seen):
        b = seen[nm]
        print('  %-10s %5d of %5d (%3d%%)  fields %s%s' % (nm, b['with'], b['n'], round(100.0 * b['with'] / b['n']) if b['n'] else 0,
              sorted(b['fields']) or 'none', (' | on the book row: %s' % b['bookLinks']) if b['bookLinks'] else ''))
        if b['eg']:
            eg = b['eg'].replace(secret, '***') if secret else b['eg']
            print('             avg %d chars, e.g. %s' % (b['bytes'] // max(1, b['with']), eg[:260]))
        part = sorted((k, v) for k, v in b['mk'].items() if v[1] < v[0])
        if b['with'] and part:
            print('             markets short of links: ' + ', '.join('%s %d/%d' % (k, v[1], v[0]) for k, v in part[:12]) + (' ...' if len(part) > 12 else ''))
    if not tot_w:
        keys = sorted(set().union(*[b['keys'] for b in seen.values()]))
        print('  no link found on any price. Fields the prices carry: %s' % keys)
    return seen

def is_ref_book(name):
    n = str(name or '').strip().lower()
    return any(n == r.lower() for r in REF_BOOKS)

# per-sport: rapidoddsapi main market key -> JTT market key (config.js uses the JTT keys).
# milestone (X+) ladders are the same base key + '_milestones'; they feed the `alt` array.
SPORTS = {
    # NBA. Keys are the gamelog field names in nba/data/gamelogs*.json, so each market joins
    # straight to its stat. Every one of these also posts a milestone ladder (15+ points, 10+
    # rebounds), which is what Streakers and the multi legs are built on - the loop below asks for
    # both the flat line and the ladder for each.
    'NBA': {
        'player_points': 'points', 'player_rebounds': 'rebounds', 'player_assists': 'assists',
        'player_made_threes': 'threes', 'player_steals': 'steals', 'player_blocks': 'blocks',
        'player_points_rebounds_assists': 'pra', 'player_points_rebounds': 'pr',
        'player_points_assists': 'pa', 'player_rebounds_assists': 'ra',
    },
    # NHL: keys are the gamelog fields in nhl/data/gamelogs_*.json. Only four player props exist
    # for hockey - no saves, blocks, hits or PP points - so those config markets stay unpriced.
    'NHL': {
        'player_goals': 'goals', 'player_points': 'points',
        'player_shots_on_goal': 'shots', 'player_assists': 'assists',
    },
    # Keys are the gamelog field names in nbl/data/gamelogs_*.json, so every market joins to its
    # stat with no mapping in the shell. pr/pa/ra/pra are pre-summed on each gamelog row.
    'NBL': {
        'player_points': 'points', 'player_rebounds': 'rebounds', 'player_assists': 'assists',
        'player_made_threes': 'threes', 'player_steals': 'steals', 'player_blocks': 'blocks',
        'player_points_rebounds_assists': 'pra', 'player_points_rebounds': 'pr',
        'player_points_assists': 'pa', 'player_rebounds_assists': 'ra',
    },
    'WNBA': {
        'player_points': 'points', 'player_rebounds': 'rebounds', 'player_assists': 'assists',
        'player_made_threes': 'threes', 'player_points_rebounds_assists': 'pra',
        'player_steals': 'steals', 'player_blocks': 'blocks',
    },
    'MLB': {
        'batter_hits': 'H', 'batter_total_bases': 'TB', 'batter_home_runs': 'HR',
        'batter_rbis': 'RBI', 'batter_runs': 'R', 'batter_walks': 'BB',
        'pitcher_strikeouts': 'K',
    },
    'EPL': {
        'player_goals': 'goals', 'player_shots': 'shots', 'player_shots_on_target': 'shotsOn',
        'player_assists': 'assists', 'player_tackles': 'tackles',
        'player_fouls_committed': 'foulsCommitted', 'player_cards': 'cards',
        'goalkeeper_saves': 'saves',
    },
    'NFL': {
        'player_passing_yds': 'passYds', 'player_passing_tds': 'passTds',
        'player_passing_attempts': 'passAtt', 'player_rushing_yds': 'rushYds',
        # 13 Dec 2026: the feed has carried completions all along and the game logs have the
        # column (passComp); it was simply never asked for. About 4 credits on an 84-credit pull.
        # Its sibling, pass + rush yards, is NOT asked for: the logs have no such column, so a
        # price for it could not be joined to a stat or graded.
        'player_passing_completions': 'passComp',
        'player_rushing_attempts': 'rushAtt', 'player_receptions': 'receptions',
        'player_receiving_yds': 'recYds', 'player_rushing_receiving_yds': 'rushRecYds',
        'player_touchdowns': 'anytimeTd', 'player_tackles_assists': 'tackles',
        'player_sacks': 'sacks', 'player_kicking_points': 'kickingPts', 'player_field_goals_made': 'fgMade',
        'player_passing_interceptions': 'passInt',
        # keys match CHUNK_DEFS in nfl/signals.js exactly so Chunk Plays' existing oddsFor()
        # hook picks up a real posted line instead of its estimated threshold
        'player_longest_reception': 'longRec', 'player_longest_rush': 'longRush', 'player_longest_pass': 'longComp',
    },
}

# some props only exist as ONE of {flat over/under, milestone ladder} -> requesting the
# other side just wastes a credit for zero rows, so handle these two shapes explicitly
MILESTONE_ONLY_MARKETS = {'player_touchdowns'}        # anytime/2+/3+ has no flat market
BASE_ONLY_MARKETS      = {'player_tackles_assists'}   # no milestones ladder is offered for this one

# soccer props are milestone-only (X+) ladders -> skip the base-market request to halve credits
MILESTONES_ONLY = {'EPL'}

# game-level markets to also request per sport (feed the matchOdds h2h/total the shell renders)
GAME_MARKETS = {
    'EPL': ['head_to_head_3_way', 'alternate_lines',
            'alternate_total_goals', 'alternate_total_corners', 'alternate_total_cards',
            'alternate_total_shots', 'alternate_total_shots_on_target',
            'alternate_team_total_goals',
            'head_to_head_3_way_1st_half', 'alternate_total_goals_1st_half'],
    'NFL': ['head_to_head', 'alternate_lines', 'alternate_total_points', 'alternate_total_touchdowns',
            'alternate_team_total_points', 'head_to_head_1st_half', 'alternate_lines_1st_half',
            'alternate_total_points_1st_half', 'alternate_team_total_points_1st_half'],
    # period splits exist too, but transform() only knows full-game and first-half keys, so
    # requesting them would spend credits on rows that get thrown away
    'NHL': ['head_to_head', 'alternate_lines', 'alternate_total_goals', 'alternate_team_total_goals'],
    'NBL': ['head_to_head', 'alternate_lines', 'alternate_total_points', 'alternate_team_total_points',
            'head_to_head_1st_half', 'alternate_lines_1st_half', 'alternate_total_points_1st_half',
            'alternate_team_total_points_1st_half'],
    # NBA was missing from this table altogether, so basketball never had a moneyline, a spread or
    # a total requested - matchOdds came back empty for every game. That is not only the match-odds
    # strip: Bet DNA reads the game total, both implied team totals, the margin and the moneyline
    # off matchOdds, so all five of its most checkable strands were dark for the entire sport.
    # Same market shape as the NBL - it is the same game.
    'NBA': ['head_to_head', 'alternate_lines', 'alternate_total_points', 'alternate_team_total_points',
            'head_to_head_1st_half', 'alternate_lines_1st_half', 'alternate_total_points_1st_half',
            'alternate_team_total_points_1st_half'],
    # MLB had no game markets at all, so the shell showed no match odds for it: no moneyline, no
    # run line, no total. Same shape as the other two-way sports; "lines" is the run line.
    'MLB': ['head_to_head', 'alternate_lines', 'alternate_total_runs', 'alternate_team_total_runs'],
}
H2H_2WAY = {'NFL', 'NBL', 'NHL', 'MLB', 'NBA'}   # 2-way moneyline (no draw) vs soccer's 3-way

# matchOdds must use the same team codes as fixture.json / teams.json, or the shell can't
# join them (it keys on [home,away]). ROA returns full names for NFL, so map them here.
NFL_ABBR = {
    'arizona cardinals':'ARI','atlanta falcons':'ATL','baltimore ravens':'BAL','buffalo bills':'BUF',
    'carolina panthers':'CAR','chicago bears':'CHI','cincinnati bengals':'CIN','cleveland browns':'CLE',
    'dallas cowboys':'DAL','denver broncos':'DEN','detroit lions':'DET','green bay packers':'GB',
    'houston texans':'HOU','indianapolis colts':'IND','jacksonville jaguars':'JAX','kansas city chiefs':'KC',
    'las vegas raiders':'LV','los angeles chargers':'LAC','los angeles rams':'LA','miami dolphins':'MIA',
    'minnesota vikings':'MIN','new england patriots':'NE','new orleans saints':'NO','new york giants':'NYG',
    'new york jets':'NYJ','philadelphia eagles':'PHI','pittsburgh steelers':'PIT','san francisco 49ers':'SF',
    'seattle seahawks':'SEA','tampa bay buccaneers':'TB','tennessee titans':'TEN','washington commanders':'WAS',
}

# NBL fixture.json / teams.json use three-letter codes; books use full names, and the Breakers
# appear as both "New Zealand Breakers" and "NZ Breakers" - both have to land on NZL.
NBL_ABBR = {
    'adelaide 36ers':'ADL','brisbane bullets':'BRI','cairns taipans':'CNS','illawarra hawks':'ILL',
    'melbourne united':'MEL','new zealand breakers':'NZL','nz breakers':'NZL','perth wildcats':'PER',
    'south east melbourne phoenix':'SEM','s.e. melbourne phoenix':'SEM','se melbourne phoenix':'SEM',
    'sydney kings':'SYD','tasmania jackjumpers':'TAS','tasmania jack jumpers':'TAS',
}

# NHL fixture.json / teams.json use tricodes; books use full names. Utah has had two names.
NHL_ABBR = {
    'anaheim ducks':'ANA','boston bruins':'BOS','buffalo sabres':'BUF','calgary flames':'CGY',
    'carolina hurricanes':'CAR','chicago blackhawks':'CHI','colorado avalanche':'COL',
    'columbus blue jackets':'CBJ','dallas stars':'DAL','detroit red wings':'DET',
    'edmonton oilers':'EDM','florida panthers':'FLA','los angeles kings':'LAK','minnesota wild':'MIN',
    'montreal canadiens':'MTL','montréal canadiens':'MTL','nashville predators':'NSH',
    'new jersey devils':'NJD','new york islanders':'NYI','new york rangers':'NYR',
    'ottawa senators':'OTT','philadelphia flyers':'PHI','pittsburgh penguins':'PIT',
    'san jose sharks':'SJS','seattle kraken':'SEA','st louis blues':'STL','st. louis blues':'STL',
    'tampa bay lightning':'TBL','toronto maple leafs':'TOR','utah mammoth':'UTA',
    'utah hockey club':'UTA','vancouver canucks':'VAN','vegas golden knights':'VGK',
    'washington capitals':'WSH','winnipeg jets':'WPG',
}

# NBA codes are ESPN-style and NOT the conventional ones - NY not NYK, SA not SAS, GS not GSW,
# UTAH not UTA, NO not NOP, WSH not WAS - so this is generated from fixture.json's own
# home/homeFull pairs rather than typed out, which is how the wrong ones get in.
NBA_ABBR = {
    'atlanta hawks':'ATL','boston celtics':'BOS','brooklyn nets':'BKN','charlotte hornets':'CHA',
    'chicago bulls':'CHI','cleveland cavaliers':'CLE','dallas mavericks':'DAL',
    'denver nuggets':'DEN','detroit pistons':'DET','golden state warriors':'GS',
    'houston rockets':'HOU','indiana pacers':'IND','la clippers':'LAC','la lakers':'LAL',
    'los angeles clippers':'LAC','los angeles lakers':'LAL','memphis grizzlies':'MEM',
    'miami heat':'MIA','milwaukee bucks':'MIL','minnesota timberwolves':'MIN',
    'new orleans pelicans':'NO','new york knicks':'NY','oklahoma city thunder':'OKC',
    'orlando magic':'ORL','philadelphia 76ers':'PHI','phoenix suns':'PHX',
    'portland trail blazers':'POR','sacramento kings':'SAC','san antonio spurs':'SA',
    'toronto raptors':'TOR','utah jazz':'UTAH','washington wizards':'WSH',
}

def team_code(name, sport):
    if sport == 'NFL':
        return NFL_ABBR.get((name or '').strip().lower(), name)
    if sport == 'NBL':
        return NBL_ABBR.get((name or '').strip().lower(), name)
    if sport == 'NHL':
        return NHL_ABBR.get((name or '').strip().lower(), name)
    if sport == 'NBA':
        return NBA_ABBR.get((name or '').strip().lower(), name)
    return name

# NOTE on the markets below `alternate_total_points` in NFL's list: team totals and the
# 1st-half splits are a market shape we haven't seen a real ROA payload for yet (unlike
# everything above, which was verified against actual returned data). They're wired using
# the same outcome-naming convention that h2h/spread/totals turned out to use - but if they
# come back empty or wrong after the first run, send a sample matchOdds/game entry and it's
# a quick fix, same as every other market so far.
H2H_1H_KEYS  = ('head_to_head_1st_half', 'head_to_head_3_way_1st_half')
LINE_1H_KEY  = 'alternate_lines_1st_half'
TEAM_TOTAL_KEYS = {'alternate_team_total_points': 'teamTotal', 'alternate_team_total_points_1st_half': 'teamTotal1H',
                   'alternate_team_total_goals': 'teamTotal', 'alternate_team_total_runs': 'teamTotal'}
FIELD_MARKETS = {'player_1st_touchdown_scorer': 'firstScorer',   # "player X to do Y": no line, one price per player
                 'player_1st_goalscorer': 'firstScorer',
                 # the NBA's version of the same bet. Found by listing what the feed carries
                 # (data/odds_markets.json): it was on offer all along and never asked for.
                 'player_1st_basket': 'firstScorer'}
FIELD_BY_SPORT = {'NFL': ['player_1st_touchdown_scorer'], 'EPL': ['player_1st_goalscorer'],
                  'NBA': ['player_1st_basket']}
TOTAL_KEYS = {
    'alternate_total_goals': 'total', 'alternate_total_corners': 'totalCorners', 'alternate_total_cards': 'totalCards',
    'alternate_total_points': 'total', 'alternate_total_touchdowns': 'totalTds',
    'alternate_total_runs': 'total',                      # MLB's total is runs
    'alternate_total_points_1st_half': 'total1H',
    'alternate_total_shots': 'totalShots', 'alternate_total_shots_on_target': 'totalSOT',
    'alternate_total_goals_1st_half': 'total1H',
}


def jtt_market(key, mkmap):
    base = key[:-len('_milestones')] if key.endswith('_milestones') else key
    return mkmap.get(base), key.endswith('_milestones')


# ---- GAME MARKETS: ONE MAIN LINE, EVERY BOOK'S PRICE AT IT (12 Dec 2026) -----------------------
# The feed sends each book's whole ladder of alternate lines. Three things went wrong with that:
#   - the line kept the LAST home outcome and the LAST away outcome a book sent, whichever
#     alternates those happened to be, so the two sides did not belong to the same bet:
#     "CLE -4.5 / ATL -1.5" - both teams giving a start. 3 of 15 NFL games, 1 of 8 NBA.
#   - "main" meant the over price nearest $1.90 at any book, which can be an alternate
#     ($1.90 over / $1.76 under) and is one book's opinion.
#   - only that one book's price was kept, so a line or a total could not be compared across books.
# Now: each book's main line is its most evenly priced pair; the game's main line is the one most
# books agree on; and every book's price AT that line is kept alongside it. The single-book
# shape the page already reads (line / total / teamTotal) is unchanged.
def _even(a, b):
    return abs(a - b)

def main_pairs(by_book):
    """by_book: {book: {point: (priceA, priceB)}} with both sides priced.
    Returns (point, [(book, priceA, priceB)] at that point, most even first), or None."""
    votes, best_gap = {}, {}
    for book, pts in by_book.items():
        if not pts:
            continue
        pt = min(pts, key=lambda k: (_even(*pts[k]), abs(k)))
        votes[pt] = votes.get(pt, 0) + 1
        best_gap[pt] = min(best_gap.get(pt, 9e9), _even(*pts[pt]))
    if not votes:
        return None
    point = min(votes, key=lambda k: (-votes[k], best_gap[k], abs(k)))
    rows = [(book, pts[point][0], pts[point][1]) for book, pts in by_book.items() if point in pts]
    rows.sort(key=lambda r: (_even(r[1], r[2]), r[0]))
    return point, rows

def pair_spreads(rec):
    """rec: {'home': {point: price}, 'away': {point: price}} for one book. A home side at -4.5
    belongs with the away side at +4.5 and no other. Returns {home_point: (homePrice, awayPrice)}."""
    out = {}
    for pt, pr in (rec.get('home') or {}).items():
        other = (rec.get('away') or {}).get(-pt)
        if other:
            out[pt] = (pr, other)
    return out

def spread_block(spreads, with_books=True):
    got = main_pairs({b: pair_spreads(r) for b, r in spreads.items()})
    if not got:
        return None, None
    pt, rows = got
    b, hp, ap = rows[0]
    main = {'home': pt, 'homeOdds': hp, 'away': -pt, 'awayOdds': ap, 'book': b}
    books = [{'book': bk, 'homeOdds': h, 'awayOdds': a} for bk, h, a in sorted(rows, key=lambda r: r[0])]
    return main, (books if with_books else None)

def total_block(tl):
    """tl: {(point, book): {'over','under'}} as the feed is read. Same rule as the line."""
    by_book = {}
    for (pt, book), rec in tl.items():
        if rec.get('over') and rec.get('under'):
            by_book.setdefault(book, {})[pt] = (rec['over'], rec['under'])
    got = main_pairs(by_book)
    if not got:
        return None, None
    pt, rows = got
    b, o, u = rows[0]
    return ({'points': pt, 'over': o, 'under': u, 'book': b},
            [{'book': bk, 'over': ov, 'under': un} for bk, ov, un in sorted(rows, key=lambda r: r[0])])

# What the team-total markets actually sent on the last transform: they have been asked for (and
# paid for) in four sports and not one has ever reached the output, and no real payload for them
# has been seen. main() prints this so the next run's log says why.
TEAM_TOTAL_SEEN = {'outcomes': 0, 'placed': 0, 'sample': None}

def transform(resp, mkmap, sport, ref=False):
    if not ref:
        TEAM_TOTAL_SEEN.update({'outcomes': 0, 'placed': 0, 'sample': None})
    games = group_games(resp)
    lines_map, alt_map, books, match_odds = {}, {}, set(), []
    for g in games:
        game = g.get('game', {})
        home_raw, away_raw = game.get('home_team', ''), game.get('away_team', '')
        # NOTE: outcome names in h2h / spread markets use the API's FULL team names, so keep
        # them for matching. The abbreviations are only for the output (they must line up with
        # fixture.json). Converting before matching silently killed h2h and spreads.
        home, away = team_code(home_raw, sport), team_code(away_raw, sport)
        mo = {'home': home, 'away': away}
        # when the game starts, so the page can tell this game from the same two teams' next one
        if game.get('commence_time'):
            mo['start'] = str(game.get('commence_time'))
        totals = {}
        spreads = {}       # (book) -> {'home':{point,price}, 'away':{point,price}}
        spreads1h = {}     # same shape, for the 1st-half line
        team_totals = {}   # (jk, side, book, point) -> {'over','under'}
        h2h1h = {}
        h2h_books = []     # every book's head-to-head, not only the first
        for bk in g.get('bookmakers', []):
            book = bk.get('name', '')
            if is_probe_book(book) or is_ex_book(book):   # a probe is never used; an exchange has its own block
                continue
            if is_ref_book(book) != ref:       # one pass for the books a reader can use, one for the reference
                continue
            books.add(book)
            for mkt in bk.get('markets', []):
                key = mkt.get('key', '')
                outs = mkt.get('outcomes', [])
                if key in FIELD_MARKETS:
                    jk = FIELD_MARKETS[key]
                    for o in outs:
                        player, price = o.get('player_name') or o.get('name'), o.get('price')
                        if not player or not price:
                            continue
                        rec = alt_map.setdefault((player, jk, 0.0, book), {'over': None, 'under': None})
                        rec['over'] = price   # a field bet: one price per player, no line
                    continue
                if key in H2H_1H_KEYS:
                    if 'h2h1H' not in mo:
                        h = {}
                        for o in outs:
                            nm, pr = (o.get('name') or ''), o.get('price')
                            if not pr:
                                continue
                            low = nm.lower()
                            if low == 'home' or nm == home_raw or nm == home:
                                h['home'] = pr
                            elif low == 'away' or nm == away_raw or nm == away:
                                h['away'] = pr
                            elif low == 'draw':
                                h['draw'] = pr
                        if h.get('home') and h.get('away'):
                            h['book'] = book
                            mo['h2h1H'] = h
                    continue
                if key == LINE_1H_KEY:
                    rec = spreads1h.setdefault(book, {'home': {}, 'away': {}})
                    for o in outs:
                        pt, pr = o.get('point'), o.get('price')
                        nm = (o.get('name') or '')
                        if pt is None or not pr:
                            continue
                        if nm in (home_raw, home) or nm.lower() == 'home':
                            rec['home'][float(pt)] = pr
                        elif nm in (away_raw, away) or nm.lower() == 'away':
                            rec['away'][float(pt)] = pr
                    continue
                if key in TEAM_TOTAL_KEYS:
                    jk = TEAM_TOTAL_KEYS[key]
                    for o in outs:
                        pt, pr = o.get('point'), o.get('price')
                        nm = (o.get('name') or '')
                        side_src = o.get('team') or o.get('description') or nm
                        low_side = (side_src or '').lower()
                        if not ref:
                            TEAM_TOTAL_SEEN['outcomes'] += 1
                            if TEAM_TOTAL_SEEN['sample'] is None:    # field names and one outcome, no prices needed
                                TEAM_TOTAL_SEEN['sample'] = {'market': key, 'home': home_raw, 'away': away_raw,
                                                             'outcome': {k: o.get(k) for k in sorted(o) if k != 'price'}}
                        if pt is None or not pr:
                            continue
                        # the team can arrive as its own field, in a description, or inside the outcome
                        # name ("Miami Dolphins Over"); try each before giving the outcome up
                        hay = ' '.join(str(o.get(k) or '') for k in ('team', 'team_name', 'participant', 'description', 'name')).lower()
                        if side_src in (home_raw, home) or (home_raw and home_raw.lower() in hay) or ' home' in ' ' + hay:
                            side = 'home'
                        elif side_src in (away_raw, away) or (away_raw and away_raw.lower() in hay) or ' away' in ' ' + hay:
                            side = 'away'
                        else:
                            continue
                        uo = nm.lower()
                        is_under = uo.startswith('u') or ' under' in ' ' + uo
                        rec = team_totals.setdefault((jk, side, book, float(pt)), {'over': None, 'under': None})
                        rec['under' if is_under else 'over'] = pr
                        if not ref:
                            TEAM_TOTAL_SEEN['placed'] += 1
                    continue
                if key in ('head_to_head', 'head_to_head_3_way'):
                    if 'h2h' not in mo:                       # first book that carries it
                        h = {}
                        for o in outs:
                            nm, pr = (o.get('name') or ''), o.get('price')
                            if not pr:
                                continue
                            low = nm.lower()
                            if low == 'home' or nm == home_raw or nm == home:
                                h['home'] = pr
                            elif low == 'away' or nm == away_raw or nm == away:
                                h['away'] = pr
                            elif low == 'draw':
                                h['draw'] = pr
                        if h.get('home') and h.get('away'):
                            h['book'] = book
                            mo['h2h'] = h
                    hb = {'book': book}
                    for o in outs:
                        nm, pr = (o.get('name') or ''), o.get('price')
                        if not pr:
                            continue
                        low = nm.lower()
                        if low == 'home' or nm == home_raw or nm == home:
                            hb['home'] = pr
                        elif low == 'away' or nm == away_raw or nm == away:
                            hb['away'] = pr
                        elif low == 'draw':
                            hb['draw'] = pr
                    if hb.get('home') and hb.get('away'):
                        h2h_books.append(hb)
                    continue
                if key == 'alternate_lines':
                    rec = spreads.setdefault(book, {'home': {}, 'away': {}})
                    for o in outs:
                        pt, pr = o.get('point'), o.get('price')
                        nm = (o.get('name') or '')
                        if pt is None or not pr:
                            continue
                        if nm in (home_raw, home) or nm.lower() == 'home':
                            rec['home'][float(pt)] = pr
                        elif nm in (away_raw, away) or nm.lower() == 'away':
                            rec['away'][float(pt)] = pr
                    continue
                if key in TOTAL_KEYS:
                    tl = totals.setdefault(TOTAL_KEYS[key], {})
                    for o in outs:
                        pt, pr, nm = o.get('point'), o.get('price'), (o.get('name') or '').lower()
                        if pt is None or not pr:
                            continue
                        rec = tl.setdefault((float(pt), book), {'over': None, 'under': None})
                        if nm.startswith('u'):
                            rec['under'] = pr
                        else:
                            rec['over'] = pr
                    continue
                jm, is_alt = jtt_market(key, mkmap)
                if not jm:
                    continue
                for o in mkt.get('outcomes', []):
                    player, point, price = o.get('player_name'), o.get('point'), o.get('price')
                    name = (o.get('name') or '').lower()
                    if player is None or point is None or not price:
                        continue
                    line = float(point)
                    if is_alt and line == int(line):     # "5+" milestone -> over 4.5
                        line -= 0.5
                    target = alt_map if is_alt else lines_map
                    rec = target.setdefault((player, jm, line, book), {'over': None, 'under': None})
                    if name.startswith('u'):
                        rec['under'] = price
                    else:
                        rec['over'] = price
        line, line_books = spread_block(spreads)
        if line:
            mo['line'] = line
            mo['lineBooks'] = line_books
        line1h, _ = spread_block(spreads1h, with_books=False)
        if line1h:
            mo['line1H'] = line1h
        if h2h_books:
            mo['h2hBooks'] = sorted(h2h_books, key=lambda r: r['book'])
        tt = {}   # jk -> side -> {(point, book): {'over','under'}}
        for (jk, side, book, pt), rec in team_totals.items():
            tt.setdefault(jk, {}).setdefault(side, {})[(pt, book)] = rec
        for jk, sides in tt.items():
            hm, hb = total_block(sides.get('home') or {})
            aw, ab = total_block(sides.get('away') or {})
            if hm and aw:
                mo[jk] = {'home': hm, 'away': aw}
                mo[jk + 'Books'] = {'home': hb, 'away': ab}
        for tk, tl in totals.items():
            main, tbooks = total_block(tl)
            if main:
                mo[tk] = main
                if tk == 'total':                 # every book's price at the main game total
                    mo['totalBooks'] = tbooks
        if mo.get('h2h') or mo.get('line') or mo.get('total') or mo.get('totalCorners') or mo.get('totalCards') or mo.get('h2h1H') or mo.get('line1H') or mo.get('total1H') or mo.get('totalTds') or mo.get('teamTotal') or mo.get('teamTotal1H') or mo.get('totalShots') or mo.get('totalSOT'):
            match_odds.append(mo)

    def emit(m):
        return [{'player': p, 'market': mk, 'line': ln, 'over': pr['over'],
                 'under': pr['under'], 'book': bk} for (p, mk, ln, bk), pr in m.items()]

    # `books` must be per-book PRICE ROWS, not bookmaker names: the shell builds bookIdx from
    # it, and bookIdx is what the Radar (_radarTwoWayLines) and the arb/middle/EV tools read.
    # Emitting a bare name list left bookIdx empty, so the Radar saw no each-way markets at all.
    # Two-way rows only (both sides priced) - that's what those tools need.
    book_rows = [r for r in emit(lines_map)
                 if r.get('over') is not None and r.get('under') is not None]

    return {
        'updated': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
        'source': 'rapidoddsapi (%s fetcher)' % sport,
        'bookNames': sorted(books),
        'books': book_rows, 'lines': emit(lines_map), 'alt': emit(alt_map),
        'matchOdds': match_odds,
    }



def ref_block(resp, mkmap, sport):
    """The reference books' player prices, apart from everything a reader can bet. Two-way lines
    are what an EV figure is worked from (both sides are needed to take the margin out); ladder
    rungs are kept too so coverage can be seen, but nothing reads them yet."""
    r = transform(resp, mkmap, sport, ref=True)
    two = [x for x in r['lines'] if x.get('over') is not None and x.get('under') is not None]
    return {'bookNames': r['bookNames'], 'lines': two, 'alt': r['alt']}


def player_games(resp):
    """{player: (teams, kickoff)} - which game each priced player belongs to in this pull.
    Used only to tell one game's prices from the next game's for the same player."""
    out = {}
    for g in group_games(resp):
        game = g.get('game', {})
        teams = '%s@%s' % (game.get('away_team', ''), game.get('home_team', ''))
        when = str(game.get('commence_time') or '')
        for bk in g.get('bookmakers', []):
            if is_ref_book(bk.get('name', '')) or is_probe_book(bk.get('name', '')) or is_ex_book(bk.get('name', '')):
                continue
            for mkt in bk.get('markets', []):
                for o in mkt.get('outcomes', []):
                    pl = o.get('player_name')
                    if pl:
                        out[pl] = (teams, when)
    return out


def _same_game(a_teams, a_when, b_teams, b_when):
    """Two sightings are the same game when the teams match and the kick-offs are within half a
    day. Books disagree on a start time by minutes, and a time near midnight UTC would otherwise
    read as two dates - and throw the opening price away for no reason."""
    if a_teams != b_teams:
        return False
    try:
        import datetime
        f = lambda x: datetime.datetime.fromisoformat(str(x).replace('Z', '+00:00'))
        return abs((f(a_when) - f(b_when)).total_seconds()) < 12 * 3600
    except Exception:
        return str(a_when)[:10] == str(b_when)[:10]


OPEN_KEEP_DAYS = 9      # an opening price outlives a week of NFL build-up, and not much more


def write_opening(out_path, data, pg=None):
    """Keep the FIRST price we saw for each player-market-line-book, FOR THE GAME IT BELONGS TO.

    Odds are overwritten every run, so movement was being thrown away and could never be
    backfilled. This writes a sibling odds_open.json holding the opening price and the time it was
    taken, keyed by player|market|line|book.

    It used to start again every day (UTC), which made "opened" mean "first price today": an NFL
    line posted on Tuesday showed Sunday morning's price as its opening, and five days of movement
    were gone. Now an opening price is kept until the player's GAME changes - the same teams and
    kick-off mean the same game, so the price stands; a different game means a new opening.

    `pg` is {player: (teams, kickoff)} from this pull. A player the pull cannot place in a game
    falls back to the old rule for his rows (a new opening each day), so nothing is ever compared
    across games by accident. Rows no longer in the feed are kept while their game is still the
    player's current one - a line a book has moved off is exactly the "opened at 22.5" a reader
    wants - and dropped after OPEN_KEEP_DAYS.
    `day` is the date this file was last brought up to date; the page checks it against the odds.
    """
    import datetime
    pg = pg or {}
    base = os.path.dirname(out_path) or '.'
    path = os.path.join(base, 'odds_open.json')
    now = datetime.datetime.utcnow()
    today = now.strftime('%Y-%m-%d')
    prev = {}
    if os.path.exists(path):
        try:
            with open(path) as fh:
                prev = json.load(fh) or {}
        except (json.JSONDecodeError, OSError):
            prev = {}
    opened = prev.get('opened') if isinstance(prev.get('opened'), dict) else {}
    stamp = now.strftime('%Y-%m-%dT%H:%MZ')

    def game_of(player):
        g = pg.get(player)
        return (g[0], g[1]) if g else ('day', today)

    def still(entry, player):
        """Does this stored opening belong to the game the player is in now?"""
        teams, when = game_of(player)
        if 'g' not in entry:                         # written by the old daily rule
            return prev.get('day') == today
        if teams == 'day' or entry['g'] == 'day':
            return entry['g'] == teams and entry.get('gt') == when
        return _same_game(entry['g'], entry.get('gt'), teams, when)

    added = 0
    live = set()
    for row in (data.get('lines') or []) + (data.get('alt') or []):
        pl, mk, ln, bk = row.get('player'), row.get('market'), row.get('line'), row.get('book')
        if pl is None or mk is None or ln is None or bk is None:
            continue
        k = '%s|%s|%s|%s' % (pl, mk, ln, bk)
        live.add(k)
        if k in opened and still(opened[k], pl):
            if 'g' not in opened[k]:                 # carry an old-format row forward under its game
                opened[k]['g'], opened[k]['gt'] = game_of(pl)
            continue
        teams, when = game_of(pl)
        opened[k] = {'o': row.get('over'), 'u': row.get('under'), 't': stamp, 'g': teams, 'gt': when}
        added += 1

    # rows not in this pull: keep while they are still about the player's current game, then let go
    cutoff = (now - datetime.timedelta(days=OPEN_KEEP_DAYS)).strftime('%Y-%m-%dT%H:%MZ')
    for k in list(opened):
        e = opened[k]
        pl = k.split('|', 1)[0]
        if str(e.get('t') or '') < cutoff:
            del opened[k]
        elif k not in live and e.get('u') is None:
            del opened[k]                            # a ladder rung the books dropped: nothing reads it, and
                                                     # there are tens of thousands - only two-way lines are kept
        elif pl in pg and not still(e, pl):
            del opened[k]                            # his next game is on the board: the old one is over
        elif pl not in pg and 'g' in e and e['g'] == 'day' and e.get('gt') != today:
            del opened[k]
    with open(path, 'w') as fh:
        json.dump({'day': today, 'opened': opened}, fh, separators=(',', ':'))
    return added, len(opened)


def selftest():
    """Game markets, on a made-up game shaped like the feed. No network, no key."""
    def mk(key, outs): return {'key': key, 'outcomes': outs}
    def o(name, point, price, **kw):
        d = {'name': name, 'price': price}
        if point is not None: d['point'] = point
        d.update(kw); return d
    H, A = 'Cleveland Browns', 'Atlanta Falcons'
    def book(name, lines, totals, h2h, tts=None):
        ms = [mk('head_to_head', [o(H, None, h2h[0]), o(A, None, h2h[1])]),
              mk('alternate_lines', [x for pt, hp, ap in lines for x in (o(H, pt, hp), o(A, -pt, ap))]),
              mk('alternate_total_points', [x for pt, ov, un in totals for x in (o('Over', pt, ov), o('Under', pt, un))])]
        if tts:
            ms.append(mk('alternate_team_total_points', tts))
        return {'name': name, 'markets': ms}
    resp = {'sport': 'NFL', 'games': [{'game': {'home_team': H, 'away_team': A, 'commence_time': '2026-12-13T18:00:00Z'},
      'bookmakers': [
        # the alternates are listed AFTER the main line, which is what used to be kept
        book('Bet365',    [(-2.5, 1.91, 1.91), (-4.5, 2.40, 1.55), (-1.5, 1.70, 2.15)], [(41.5, 1.90, 1.90), (36.0, 1.40, 2.90)], (1.58, 2.46),
             [o('Over', 21.5, 1.87, description=H), o('Under', 21.5, 1.87, description=H),
              o('Over', 19.5, 1.90, description=A), o('Under', 19.5, 1.84, description=A), o('Over', 23.5, 2.60, description=A)]),
        book('Sportsbet', [(-2.5, 1.88, 1.92), (-3.5, 2.10, 1.72)], [(41.5, 1.87, 1.93), (42.5, 2.00, 1.80)], (1.60, 2.40),
             [o(H + ' Over', 21.5, 1.85), o(H + ' Under', 21.5, 1.90), o(A + ' Over', 19.5, 1.88), o(A + ' Under', 19.5, 1.88)]),
        book('TAB',       [(-3.0, 1.90, 1.90), (-2.5, 1.80, 2.00)], [(42.0, 1.90, 1.90)], (1.57, 2.45)),
      ]}]}
    got = transform(resp, {}, 'NFL')
    mo = got['matchOdds'][0]
    fails = []
    def ok(what, cond, extra=''):
        print(('  ok   ' if cond else '  FAIL ') + what + (' ' + str(extra) if extra and not cond else ''))
        if not cond: fails.append(what)
    ln = mo.get('line') or {}
    ok('the two sides of the line belong to the same bet', ln.get('home') == -ln.get('away'), ln)
    ok('the main line is the one most books price evenly (-2.5), not a trailing alternate', ln.get('home') == -2.5, ln)
    ok('its price is from the most evenly priced book', (ln.get('homeOdds'), ln.get('awayOdds'), ln.get('book')) == (1.91, 1.91, 'Bet365'), ln)
    lb = mo.get('lineBooks') or []
    ok('every book that prices the main line is kept, with both sides', [b['book'] for b in lb] == ['Bet365', 'Sportsbet', 'TAB']
       and lb[2] == {'book': 'TAB', 'homeOdds': 1.80, 'awayOdds': 2.00}, lb)
    tot = mo.get('total') or {}
    ok('the main total is the evenly priced one most books post (41.5), not the alternate at 36', tot.get('points') == 41.5 and tot.get('over') == 1.90 and tot.get('under') == 1.90, tot)
    ok('a book that does not post the main total is left out of its list, not shown at another line',
       [b['book'] for b in (mo.get('totalBooks') or [])] == ['Bet365', 'Sportsbet'], mo.get('totalBooks'))
    ok('the first book\'s head-to-head is still the one the page reads', mo.get('h2h') == {'home': 1.58, 'away': 2.46, 'book': 'Bet365'}, mo.get('h2h'))
    ok('and every book\'s head-to-head is kept beside it', [(b['book'], b['home'], b['away']) for b in (mo.get('h2hBooks') or [])]
       == [('Bet365', 1.58, 2.46), ('Sportsbet', 1.60, 2.40), ('TAB', 1.57, 2.45)], mo.get('h2hBooks'))
    tt = mo.get('teamTotal') or {}
    ok('a team total is read whether the team is in a description or in the outcome name',
       (tt.get('home') or {}).get('points') == 21.5 and (tt.get('away') or {}).get('points') == 19.5, tt)
    ok('a team total with only one side priced (23.5 over) is never a main line', (tt.get('away') or {}).get('over') == 1.88, tt)
    ok('what the team-total markets sent is counted for the log', TEAM_TOTAL_SEEN['outcomes'] == 9 and TEAM_TOTAL_SEEN['placed'] == 9
       and TEAM_TOTAL_SEEN['sample'] and 'price' not in TEAM_TOTAL_SEEN['sample']['outcome'], TEAM_TOTAL_SEEN)
    ok('pair_spreads drops a side with no mirror', pair_spreads({'home': {-4.5: 1.9, -1.5: 2.5}, 'away': {4.5: 1.9}}) == {-4.5: (1.9, 1.9)})
    ok('no game markets, no block', main_pairs({}) is None and total_block({})[0] is None and spread_block({})[0] is None)
    # betslip links: counted whatever the field is called, on the price or on its market
    lr = {'sport': 'NFL', 'games': [{'game': {'home_team': H, 'away_team': A, 'commence_time': '2026-12-13T18:00:00Z'}, 'bookmakers': [
        {'name': 'Sportsbet', 'markets': [mk('player_points', [o('Over', 20.5, 1.9, deeplink='https://sb.example/slip?s=1'), o('Under', 20.5, 1.9)])]},
        {'name': 'TAB', 'markets': [dict(mk('player_points', [o('Over', 20.5, 1.9), o('Under', 20.5, 1.9)]), link='tab://bet/123')]},
        {'name': 'Dabble', 'markets': [mk('player_points', [o('Over', 20.5, 1.9, description='https is not here')])]},
        {'name': 'Pinnacle', 'markets': [mk('player_points', [o('Over', 20.5, 1.9, deeplink='https://p.example/1')])]}]}]}
    lt = link_tally(lr)
    ok('a link on a price is counted under its own field name', lt['Sportsbet']['with'] == 1 and lt['Sportsbet']['n'] == 2 and lt['Sportsbet']['fields'] == {'deeplink': 1}, lt.get('Sportsbet'))
    ok('a link on the market counts for every price in it, app links included', lt['TAB']['with'] == 2 and lt['TAB']['eg'] == 'tab://bet/123', lt.get('TAB'))
    ok('ordinary text is not taken for a link, and the reference book is not counted', lt['Dabble']['with'] == 0 and 'Pinnacle' not in lt, sorted(lt))
    print('\n%d checks, %d failed' % (16, len(fails)))
    return 1 if fails else 0


def main():
    argv = sys.argv[1:]
    if '--selftest' in argv:
        sys.exit(selftest())
    force, window, pos, i = False, 3, [], 0
    within, every = None, None
    while i < len(argv):
        a = argv[i]
        if a == '--force':
            force = True
        elif a == '--window':
            window = int(argv[i + 1]); i += 1
        elif a == '--within':
            within = float(argv[i + 1]); i += 1
        elif a == '--every':
            every = float(argv[i + 1]); i += 1
        else:
            pos.append(a)
        i += 1
    if len(pos) < 2:
        print('usage: fetch_odds.py <SPORT_ID> <output_path> [--force] [--window N] '
              '[--within HOURS --every MINUTES]'); sys.exit(1)
    sport, out_path = pos[0].upper(), pos[1]
    if sport not in SPORTS:
        print('unknown sport:', sport); sys.exit(1)
    go, why = should_pull(out_path, force, window, within, every)
    if not go:
        print('%s skip: %s' % (sport, why)); return
    print('%s pull: %s' % (sport, why))
    key = os.environ.get('ROA_API_KEY', '')
    if not key:
        print('ROA_API_KEY not set'); sys.exit(1)
    mkmap = SPORTS[sport]
    if sport in MILESTONES_ONLY:
        markets = [k + '_milestones' for k in mkmap]
    else:
        markets = []
        for k in mkmap:
            if k in MILESTONE_ONLY_MARKETS:
                markets.append(k + '_milestones')
            elif k in BASE_ONLY_MARKETS:
                markets.append(k)
            else:
                markets.append(k)
                markets.append(k + '_milestones')
    markets += GAME_MARKETS.get(sport, [])   # game markets requested for every sport that defines them, not just milestones-only ones
    markets += FIELD_BY_SPORT.get(sport, [])  # first-scorer style field bets
    client = RapidOddsAPI(api_key=key)
    # The reference book must never be able to stop the real pull: if the request is refused with
    # it in (a name the plan does not carry, say), ask again for the usual eight alone.
    try:
        resp = client.get_odds(sport, markets, BOOKMAKERS + REF_BOOKS + EX_BOOKS + PROBE_BOOKS)
        if PROBE_BOOKS:
            probe_report(resp, sport)
    except Exception as e:
        print('%s: request with reference books failed (%s) - pulling without them' % (sport, str(e)[:200]))
        resp = client.get_odds(sport, markets, BOOKMAKERS)
    data = transform(resp, mkmap, sport)
    data['ref'] = ref_block(resp, mkmap, sport)
    data['ex'] = exchange_block(resp, mkmap, sport)
    if data['ex']['lines']:
        liq = sorted(min(r['overLiq'], r['underLiq']) for r in data['ex']['lines'])
        print('%s exchange: %s - %d two-way lines | money resting on the thinner side: median $%.0f, %d lines with $250 or more' % (
            sport, ', '.join(data['ex']['bookNames']), len(liq), liq[len(liq) // 2], sum(1 for x in liq if x >= 250)))
    else:
        print('%s exchange: %s' % (sport, 'no two-way player lines' if data['ex']['bookNames'] else 'none returned'))
    print('%s reference books: %s - %d two-way lines, %d ladder rungs' % (
        sport, ', '.join(data['ref']['bookNames']) or 'none returned',
        len(data['ref']['lines']), len(data['ref']['alt'])))
    by_mkt = {}
    for r in data['ref']['lines']:
        by_mkt[r['market']] = by_mkt.get(r['market'], 0) + 1
    if by_mkt:
        print('  by market: ' + ', '.join('%s %d' % kv for kv in sorted(by_mkt.items())))
    # What the reference book actually sent, before any of it is interpreted: which market keys,
    # how many prices under each, and one raw price. "0 two-way lines" on its own cannot tell a
    # book that posted nothing from one whose rows this script does not know how to read.
    raw = {}
    for g in group_games(resp):
        for bk in g.get('bookmakers', []):
            if not is_ref_book(bk.get('name', '')):
                continue
            for mkt in bk.get('markets', []):
                e = raw.setdefault(mkt.get('key', '?'), [0, None])
                outs = mkt.get('outcomes', [])
                e[0] += len(outs)
                if e[1] is None and outs:
                    e[1] = outs[0]
    if raw:
        print('  reference book sent: ' + ', '.join('%s %d' % (k, v[0]) for k, v in sorted(raw.items())))
        for k, v in sorted(raw.items())[:6]:
            print('    e.g. %s: %s' % (k, json.dumps(v[1])[:240]))
    else:
        print('  reference book sent nothing at all for this sport')
    os.makedirs(os.path.dirname(out_path) or '.', exist_ok=True)
    # how long each book's price has stood, worked out against the file this one replaces: the
    # arb and middle reads compare two books and could not tell a live price from a stale one
    try:
        import odds_age
        n_rows, n_held = odds_age.stamp_ages(data, _load(out_path))
        print('%s price ages: %d of %d rows unchanged since the last pull' % (sport, n_held, n_rows))
    except Exception as e:                                  # never let this stop the prices being written
        print('%s price ages skipped: %s' % (sport, str(e)[:160]))
    with open(out_path, 'w') as fh:
        json.dump(data, fh, separators=(',', ':'))
    try:                                                    # a count for the log; it must never stop the pull
        link_report(resp, sport, os.path.getsize(out_path), key)
    except Exception as e:
        print('%s betslip links: count skipped (%s)' % (sport, str(e)[:160]))
    added, held = write_opening(out_path, data, player_games(resp))
    print('%s opening lines: +%d new, %d held' % (sport, added, held))
    tts = TEAM_TOTAL_SEEN
    if any(k in TEAM_TOTAL_KEYS for k in markets):
        n_tt = sum(1 for m in data['matchOdds'] if m.get('teamTotal'))
        print('%s team totals: %d outcomes received, %d matched to a side, %d of %d games with one%s' % (
            sport, tts['outcomes'], tts['placed'], n_tt, len(data['matchOdds']),
            '' if tts['sample'] is None else ' | first outcome: ' + json.dumps(tts['sample'])[:400]))
    print('%s odds: %d lines, %d alt, %d books, %d games (credits ~%d)' % (
        sport, len(data['lines']), len(data['alt']), len(data['bookNames']), len(data['matchOdds']),
        len(markets) * math.ceil(len(BOOKMAKERS + REF_BOOKS + EX_BOOKS + PROBE_BOOKS) / 5)))


if __name__ == '__main__':
    main()
