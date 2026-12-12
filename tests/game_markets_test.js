/* GAME MARKETS AGAINST THE RECORD (bookmaker layout, staging) - 12 Dec 2026
 *
 *   node tests/game_markets_test.js
 *
 * The head-to-head, line, total and team totals were a strip of prices. On the new layout's Game
 * tab each side now sits beside how often it would have landed in the two teams' past games, and
 * opens a panel with the full record and every book's price. No model figure, no edge.
 * The live layout keeps its match-odds strip.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, d = t.w.document, V = LAB.state.view;

  // ---- the rule for one past game, on its own
  const L = (kind, side, point, f, a, opp) => LAB.gmLandsProbe({ kind, side, point }, { f, a }, opp);
  ok('head to head: the higher score wins, a draw is neither', L('h2h', 'home', null, 110, 100) === true && L('h2h', 'home', null, 90, 100) === false && L('h2h', 'home', null, 3, 3) === null);
  ok('line -4.5: wins by five, not by four', L('line', 'home', -4.5, 105, 100) === true && L('line', 'home', -4.5, 104, 100) === false);
  ok('line +4.5: loses by four and still lands', L('line', 'away', 4.5, 100, 104) === true && L('line', 'away', 4.5, 100, 105) === false);
  ok('line -3: winning by exactly three is a push', L('line', 'home', -3, 24, 21) === null);
  ok('total 221.5: both scores added, over and under', L('total', 'over', 221.5, 112, 110) === true && L('total', 'under', 221.5, 112, 110) === false && L('total', 'under', 221.5, 100, 110) === true);
  ok('total 44: landing on the number is a push for both sides', L('total', 'over', 44, 24, 20) === null && L('total', 'under', 44, 24, 20) === null);
  ok('team total: the team\'s own score, and what the opponent let in', L('teamTotal', 'homeOver', 113.5, 120, 99) === true && L('teamTotal', 'homeOver', 113.5, 120, 99, true) === false
    && L('teamTotal', 'awayUnder', 109.5, 101, 130) === true);

  // ---- a game with match markets, given the every-book shape the fetcher now writes
  let gi = -1; const fx = S.data.fixture || [];
  for (let i = 0; i < Math.min(fx.length, 14) && gi < 0; i++) { LAB.focus('nba', i); if (V.focus && LAB.gmProbe('nba', V.focus.g).length) gi = i; }
  if (gi < 0) { console.log('  skip - no NBA game in the frozen data has match markets'); }
  else {
    const g = V.focus.g;
    const m = (S.data.odds.matchOdds || []).filter(x => LAB.gmProbe('nba', g).length && (x.home === g.home || x.away === g.away))[0] || S.data.odds.matchOdds[0];
    m.line = { home: -4.5, homeOdds: 1.90, away: 4.5, awayOdds: 1.90, book: 'TAB' };
    m.lineBooks = [{ book: 'Bet365', homeOdds: 1.86, awayOdds: 1.94 }, { book: 'TAB', homeOdds: 1.90, awayOdds: 1.90 }, { book: 'Sportsbet', homeOdds: 1.93, awayOdds: 1.87 }];
    m.total = { points: 221.5, over: 1.90, under: 1.90, book: 'TAB' };
    m.totalBooks = [{ book: 'Bet365', over: 1.88, under: 1.92 }, { book: 'TAB', over: 1.90, under: 1.90 }];
    m.teamTotal = { home: { points: 112.5, over: 1.87, under: 1.87, book: 'TAB' }, away: { points: 108.5, over: 1.87, under: 1.87, book: 'TAB' } };
    m.teamTotalBooks = { home: [{ book: 'TAB', over: 1.87, under: 1.87 }], away: [{ book: 'TAB', over: 1.87, under: 1.87 }] };
    const sides = LAB.gmProbe('nba', g), by = {}; sides.forEach(s => by[s.id] = s);
    ok('every side of every market is offered', ['h2h:home', 'h2h:away', 'line:home', 'line:away', 'total:over', 'total:under', 'teamTotal:homeOver', 'teamTotal:homeUnder', 'teamTotal:awayOver', 'teamTotal:awayUnder'].every(k => by[k]), Object.keys(by).join(' '));
    ok('the price shown is the best across the books, with its book', by['line:home'].price === 1.93 && by['line:home'].book === 'Sportsbet' && by['line:away'].price === 1.94 && by['line:away'].book === 'Bet365', JSON.stringify([by['line:home'].price, by['line:home'].book]));
    ok('every book at the number is listed, best first, with the other side', by['line:home'].books.map(b => b.book).join() === 'Sportsbet,TAB,Bet365' && by['line:home'].books[0].other === 1.87);
    // the two sides of a market cannot both land in one game, so over + under counts never exceed the games
    const o = by['total:over'].rec.filter(r => r.label === 'This season'), u = by['total:under'].rec.filter(r => r.label === 'This season');
    ok('over and under are counted over the same games and never both land', o.length === 2 && u.length === 2 && o.every((r, i) => r.n === u[i].n && r.hit + u[i].hit === r.n), JSON.stringify([o, u]));
    const lh = by['line:home'].rec.find(r => r.label === 'This season'), la = by['line:away'].rec.find(r => r.label === 'This season');
    ok('a line record is that team\'s own games', !!lh && !!la && lh.who !== la.who && lh.hit <= lh.n);
    const tt = by['teamTotal:homeOver'].rec.map(r => r.who).filter((v, i, a) => a.indexOf(v) === i);
    ok('a team total shows the team scoring and the opponent conceding', tt.length === 2 && / score$/.test(tt[0]) && / concede$/.test(tt[1]), tt.join(' | '));

    // ---- the page
    LAB.bkForce(true); LAB.bkMode('markets'); LAB.bkTab('game'); await t.wait(500);
    const sec = d.querySelector('.mk-sec.gm');
    ok('the Game tab leads with the game markets', !!sec && sec.querySelectorAll('.gm-row').length === 10);
    ok('each row carries a count from the record', !!sec && [...sec.querySelectorAll('.gm-r')].every(e => /\d+ of \d+/.test(e.textContent)));
    ok('no model figure or edge on a game market', !!sec && !/model|edge|\+EV|value/i.test(sec.textContent));
    LAB.gmOpen('nba', 'line:home'); await t.wait(400);
    const pan = d.querySelector('.gm-modal');
    ok('a row opens the check, with what the price implies', !!pan && /the price implies/i.test(pan.textContent) && /52%/.test(pan.querySelector('.rd-t b').textContent), pan && pan.querySelector('.rd-t b').textContent);
    ok('it says the count is not a record against the spread', !!pan && /not a record against the spread/.test(pan.textContent) && /today’s number/.test(pan.textContent));
    ok('and lists every book at the number', !!pan && pan.querySelectorAll('.gm-bk:not(.gm-bkh)').length === 3);
    t.w.document.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: 'Escape' })); await t.wait(300);
    ok('Escape closes it', !d.querySelector('.gm-modal'));
    LAB.bkForce(false); LAB.bkTab && 0; await t.wait(400);
    ok('live layout: no game-markets section, the match-odds strip is unchanged', !d.querySelector('.mk-sec.gm'));
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
