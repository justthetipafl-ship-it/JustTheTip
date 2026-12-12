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
    // ---- game legs in the slip (13 Dec 2026)
    V.cmbLegs = []; V.gmLegs = [];
    LAB.gmLeg('nba', 'line:home'); await t.wait(300);
    let slip = LAB.gmSlipProbe();
    ok('Add puts the game leg in the slip with its price, book and record', slip.length === 1 && slip[0].id === 'line:home' && slip[0].price === 1.93 && slip[0].book === 'Sportsbet' && slip[0].rec && slip[0].rec.n > 0, JSON.stringify(slip[0]));
    ok('the row shows it is in the slip', /In slip/.test((d.querySelector('.gm-add.on') || {}).textContent || ''));
    ok('the slip on the page lists it and counts it', /1 leg/.test(d.querySelector('.mk-box .mk-bh').textContent) && d.querySelector('.mk-box').textContent.indexOf(slip[0].label) >= 0);
    LAB.bkCheck(); await t.wait(300);
    ok('one game leg on its own is checked as a single game bet', !!d.querySelector('.gm-modal') && !d.querySelector('.cmb-modal:not(.gm-modal)'));
    LAB.gmOpen(null);
    LAB.gmLeg('nba', 'line:away'); await t.wait(200);
    slip = LAB.gmSlipProbe();
    ok('the other side of the same market replaces it, never both', slip.length === 1 && slip[0].id === 'line:away');
    LAB.gmLeg('nba', 'total:over'); LAB.gmLeg('nba', 'teamTotal:homeOver'); LAB.gmLeg('nba', 'teamTotal:awayUnder'); await t.wait(200);
    ok('different markets, and the two teams\' totals, sit together', LAB.gmSlipProbe().length === 4);
    LAB.gmLeg('nba', 'total:over'); await t.wait(200);
    ok('tapping a leg that is in the slip takes it out', LAB.gmSlipProbe().length === 3 && !LAB.gmSlipProbe().some(l => l.id === 'total:over'));
    V.gmLegs = LAB.gmSlipProbe().slice(0, 1);                 // one game leg: the away line at 1.94
    const pr = LAB.bkProbe('nba', g, 'points').rows.filter(x => x.ln && x.ln.over && x.ln.under)[0];
    if (!pr) console.log('  skip - no two-way points line to put beside the game leg');
    else {
      LAB.bkLeg('nba', pr.name, 'points', Math.ceil(pr.ln.line)); await t.wait(400);
      const pl = V.cmbLegs[0], want = (pl.price * 1.94);
      ok('a player leg and a game leg share one slip', V.cmbLegs.length === 1 && /2 legs/.test(d.querySelector('.mk-box .mk-bh').textContent));
      ok('the slip multiplies both prices', Math.abs(parseFloat(d.querySelector('.mk-box .mk-tot b').textContent) - want) < 0.011, d.querySelector('.mk-box .mk-tot b').textContent + ' v ' + want.toFixed(2));
      LAB.bkCheck(); await t.wait(500);
      const sec = d.querySelector('.cmb-modal .gm-slip');
      ok('the multi check shows the game leg under the player leg', !!sec && sec.querySelectorAll('.cmb-leg').length === 1 && /implied/.test(sec.textContent));
      ok('with the legs multiplied and what that implies', !!sec && /All 2 legs multiplied/.test(sec.textContent) && sec.textContent.indexOf('$' + want.toFixed(2)) >= 0 && /That price implies/.test(sec.textContent));
      ok('and says there is no model chance for it rather than making one up', !!sec && /no model chance for a multi with a game leg/.test(sec.textContent) && /player legs on their own/.test(sec.textContent));
      ok('it warns that legs from one game move together', !!sec && /same-game multi as a bundle/.test(sec.textContent));
      LAB.gmUnleg(0); await t.wait(300);
      ok('removing the game leg takes the section away', !d.querySelector('.gm-slip') && LAB.gmSlipProbe().length === 0);
      V.cmbOpen = false; V.cmbLegs = [];
    }
    // ---- Game Trends, the take-note tile (13 Dec 2026)
    {
      const base = LAB.gmRunProbe('nba');
      ok('every game on file is replayed for what a run led to', base.win.n > 100 && base.loss.n > 100 && base.win.hit <= base.win.n, JSON.stringify(base));
      // a made-up league where the pattern is certain: A has won six straight, B has lost six
      const mkGame = (i, home, away, hs, as) => ({ season: 2099, date: '2099-01-' + String(i + 1).padStart(2, '0'), home, away, hs, as, gameId: 'x' + i });
      const real = S.data.results;
      const fake = []; for (let i = 0; i < 10; i++) { fake.push(mkGame(i, 'AAA', 'CCC', 120, 100)); fake.push(mkGame(i, 'BBB', 'DDD', 90, 115)); }
      S.data.results = fake; S.idx.gmRun = null; S.idx.teamRes = null;
      const fg = Object.assign({}, g, { home: 'AAA', away: 'BBB' }), fm = S.data.odds.matchOdds;
      S.data.odds.matchOdds = [Object.assign({}, m, { home: 'AAA', away: 'BBB',
        total: { points: 215.5, over: 1.9, under: 1.9, book: 'TAB' }, totalBooks: null,
        line: { home: -9.5, homeOdds: 1.9, away: 9.5, awayOdds: 1.9, book: 'TAB' }, lineBooks: null, h2hBooks: null,
        teamTotal: { home: { points: 110.5, over: 1.87, under: 1.87, book: 'TAB' }, away: { points: 100.5, over: 1.87, under: 1.87, book: 'TAB' } }, teamTotalBooks: null })];
      let tr = []; try { tr = LAB.gmTrendProbe('nba', fg); } catch (e) { console.log('  trend probe threw: ' + e.message); }
      const typ = k => tr.filter(r => r.type === k);
      ok('a team that has won ten straight is a run, on that team to win', typ('run').length === 1 && typ('run')[0].id === 'h2h:home' && /AAA have won 10 straight/.test(typ('run')[0].text), JSON.stringify(typ('run').map(r => [r.id, r.text])));
      ok('the run carries how often such a run was followed by a win', typ('run')[0] && typ('run')[0].base && typ('run')[0].base.n > 0 && typ('run')[0].base.hit === typ('run')[0].base.n);
      ok('a team that won every game by 20 would have covered -9.5 in all ten', typ('line').some(r => r.id === 'line:home' && /10 of their last 10/.test(r.text)));
      ok('220 and 205 points a game: no total trend, because the two teams point different ways', typ('total').length === 0, JSON.stringify(typ('total').map(r => r.label)));
      ok('a team total needs the team AND its opponent to agree', typ('teamTotal').every(r => /let teams go/.test(r.text)));
      ok('every row carries a game leg the bet grader can settle', tr.length > 0 && tr.every(r => r.leg && r.leg.kind === 'team' && r.leg.home === 'AAA' && r.leg.away === 'BBB' && r.leg.market && r.price > 1), JSON.stringify(tr[0] && tr[0].leg));
      ok('a total leg has no team, a head to head has no line', tr.filter(r => r.leg.market === 'total').every(r => r.leg.team === undefined) && tr.filter(r => r.leg.market === 'h2h').every(r => r.leg.line === undefined));
      // two teams on the same kind of run cancel
      S.data.results = fake.map(r => r.home === 'BBB' ? Object.assign({}, r, { hs: 130, as: 100 }) : r); S.idx.gmRun = null; S.idx.teamRes = null;
      let tr2 = []; try { tr2 = LAB.gmTrendProbe('nba', fg); } catch (e) {}
      ok('two teams both on winning runs do not point at both sides of one game', tr2.filter(r => r.type === 'run').length === 0);
      S.data.results = real; S.data.odds.matchOdds = fm; S.idx.gmRun = null; S.idx.teamRes = null;
      LAB.gmRecSet({ bySport: { nba: { w: 21, l: 14, v: 2 } } });
      const rec = LAB.tileRecProbe('nba', 'Game Trends');
      ok('the tile is a take-note tile and takes its record from its own ledger: 21 of 35', /Take note/.test(rec) && /21 of 35 settled/.test(rec) && /60%/.test(rec), rec);
      LAB.gmRecSet({ bySport: { nba: { w: 5, l: 4, v: 0 } } });
      ok('and shows no rate until thirty have settled', /Take note/.test(LAB.tileRecProbe('nba', 'Game Trends')) && !/%/.test(LAB.tileRecProbe('nba', 'Game Trends')));
    }
    // ---- the prices belong to THIS game only (13 Dec 2026)
    {
      const fm = S.data.odds.matchOdds, fx = S.data.fixture, t0 = t.w.Date.now(), iso = ms => new Date(ms).toISOString();
      const row = { home: 'AAA', away: 'BBB', h2h: { home: 1.5, away: 2.6, book: 'TAB' }, line: { home: -4.5, homeOdds: 1.9, away: 4.5, awayOdds: 1.92, book: 'TAB' },
        total: { points: 200.5, over: 1.9, under: 1.9, book: 'TAB' }, h2hBooks: [{ book: 'TAB', home: 1.5, away: 2.6 }] };
      const soon = { gameId: 's1', utc: iso(t0 + 5 * 3600e3), home: 'AAA', away: 'BBB' }, later = { gameId: 's2', utc: iso(t0 + 2 * 86400e3), home: 'AAA', away: 'BBB' },
        far = { gameId: 's3', utc: iso(t0 + 90 * 86400e3), home: 'BBB', away: 'AAA' }, back = { gameId: 's4', utc: iso(t0 + 5 * 3600e3), home: 'BBB', away: 'AAA' };
      S.data.fixture = [soon, later, far]; S.data.odds.matchOdds = [row];
      const P = g2 => LAB.gmProbe('nba', g2), side = (g2, id) => P(g2).find(x => x.id === id);
      ok('the next game those teams play gets the prices', P(soon).length >= 5 && side(soon, 'h2h:home').price === 1.5);
      ok('their game after that does not borrow them', P(later).length === 0);
      ok('nor does a game months away', P(far).length === 0);
      S.data.fixture = [back];
      ok('a feed row listed the other way round is turned over: each team keeps its own price', side(back, 'h2h:home').price === 2.6 && side(back, 'h2h:away').price === 1.5
        && side(back, 'line:home').point === 4.5 && side(back, 'line:home').price === 1.92, JSON.stringify(P(back).map(x => [x.id, x.point, x.price])));
      ok('and the total is the same either way round', side(back, 'total:over').point === 200.5);
      S.data.fixture = [soon, later];
      S.data.odds.matchOdds = [Object.assign({}, row, { start: later.utc, h2h: { home: 1.7, away: 2.2, book: 'TAB' }, h2hBooks: null }), Object.assign({}, row, { start: soon.utc })];
      ok('rows that carry a start time go to the game that starts then', side(soon, 'h2h:home').price === 1.5 && side(later, 'h2h:home').price === 1.7);
      S.data.odds.matchOdds = [Object.assign({}, row, { start: iso(t0 + 9 * 86400e3) })];
      ok('and to no game when none starts near that time', P(soon).length === 0 && P(later).length === 0);
      S.data.fixture = fx; S.data.odds.matchOdds = fm;
    }
    LAB.bkForce(false); LAB.bkTab && 0; await t.wait(400);
    ok('live layout: no game-markets section, the match-odds strip is unchanged', !d.querySelector('.mk-sec.gm'));
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
