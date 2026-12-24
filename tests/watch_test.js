/* WHICH GAME TO WATCH - 24 Dec 2026
 *
 *   node tests/watch_test.js
 *
 * The five orders on the fixture page. Six invented NBA games with prices and results made up here,
 * so the right order is known before the page is asked.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
const ok = (what, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + ' ' + String(extra === undefined ? '' : extra).slice(0, 400)); } };
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, d = t.w.document, q = (s) => d.querySelector(s), qa = (s) => [...d.querySelectorAll(s)];
  LAB.focus(null); LAB.bkForce(true); LAB.tab('fixture'); LAB.bkSport('nba'); await t.wait(200);
  ok('the buttons are live', qa('.fx-bar button').length === 5);
  LAB.stagedForce(false); await t.wait(50); ok('switched off, there are none', !q('.fx-bar') && qa('.mk-card').length > 0);
  LAB.stagedForce(true); await t.wait(50); ok('five, on Time', qa('.fx-bar button').length === 5 && q('.fx-bar .on').textContent === 'Time');
  const at = (h) => new Date(t.w.Date.now() + h * 36e5).toISOString().slice(0, 16) + 'Z';
  const G = [['BOS', 'NY', 5], ['LAL', 'DEN', 6], ['MIA', 'ORL', 7], ['CHI', 'IND', 8], ['SAC', 'PHX', 9]].map((x, i) => ({ gameId: 'w' + i, home: x[0], away: x[1], utc: at(x[2]) }));
  const mo = (g, sp, tot) => ({ home: g.home, away: g.away, start: g.utc, h2h: { home: 1.8, away: 2 }, line: { home: sp, away: -sp }, total: { points: tot } });
  S.data.fixture = G; S.data.odds = { updated: 'x', lines: [{ player: 'Star Back', market: 'points', line: 20.5, over: 1.9, under: 1.9 }], alt: [], books: [], matchOdds: [mo(G[0], -12.5, 210), mo(G[1], -1.5, 235), mo(G[2], 6, 228), mo(G[3], 3, 220)] };   // SAC v PHX has no prices
  const teams = { BOS: [20, 9, 220, 1], NY: [20, 7, 222, 2], LAL: [20, 2, 230, 9], DEN: [20, 3, 232, 6], MIA: [20, 0, 226, 14], ORL: [20, -1, 224, 16], CHI: [20, -5, 219, 25], IND: [20, -6, 221, 26], SAC: [20, 1, 240, 12], PHX: [20, 1.5, 238, 11] };
  for (let i = 0; i < 20; i++) teams['Z' + i] = [20, 0, 200, 15];
  const W = { sports: { nba: { teams, home: 2, hiTotal: 230, hiPair: 230, stars: { MIA: [['Star Back', 3]], BOS: [['Star Out', 0], ['Long Gone', 30]], CHI: [['Maybe Man', 2]] } } } };
  const inj = { nba: { rows: { starout: 'Out', longgone: 'Out', maybeman: 'Day-To-Day' } }, nfl: { rows: {} }, nhl: { rows: {} }, nbl: { rows: {} } };
  LAB.fxSetWatch(W, inj); await t.wait(50);
  const order = async (s) => { LAB.fxSort(s); await t.wait(60); return qa('.mk-card').map((c) => (/LAB\.focus\('nba',(\d)\)/.exec(c.getAttribute('onclick')) || [])[1]).join(''); };
  ok('Time is time', await order('time') === '01234', await order('time')); ok('and adds nothing to the cards', !q('.fx-why'));
  ok('Closest is by spread, either way round, with results where no price is up', await order('close') === '14320', await order('close'));
  ok('and says which it used', /Spread 1\.5/.test(q('.mk-card').textContent) && qa('.mk-card')[1].textContent.includes('On results, no prices yet'), qa('.mk-card').map((c) => c.textContent).join(' | '));
  ok('Highest scoring is by total', await order('total') === '41230', await order('total')); ok('with the total on the card', /Their games average 239/.test(q('.mk-card').textContent), q('.mk-card').textContent);
  ok('Top teams puts first v second first', await order('top') === '01423', await order('top')); ok('and names the ranks', /2nd v 1st of 30/.test(q('.mk-card').textContent), q('.mk-card').textContent);
  const r = (i) => LAB.fxProbe('nba', G[i]).reasons.map((x) => x[0] + (x[1] < 0 ? ' -' : '')).join('; ');
  ok('reasons: an even game with a high total', r(1) === 'Even on paper: spread 1.5; High total 235', r(1));
  ok('two top teams, and a star out against it', r(0) === 'Two top-6 teams: 2nd v 1st; Star Out out -', r(0));
  ok('a star with prices up after missing three is expected back', r(2) === 'Star Back expected back', r(2));
  ok('day-to-day is neither out nor back', r(3) === 'Even on paper: spread 3; Both near the bottom: 26th v 25th -', r(3));
  ok('Best to watch counts them, a star out and two poor teams against, then goes on how good the teams are', await order('watch') === '14203', await order('watch'));
  ok('no mark out of anything', !/\d+\s*\/\s*10|out of 10|%/.test(qa('.fx-why').map((x) => x.textContent).join(' ')));
  LAB.fxSetWatch({ missing: true }, inj); await t.wait(40); ok('with no season file it goes on prices and says so', await order('close') === '13204' && /uses prices only/.test(q('.fx-note').textContent), await order('close'));
  // the NHL has no ranking by total
  const N = LAB.state.sports.nhl, was = N && N.data.fixture; if (N) { LAB.fxSetWatch(W, inj); N.status = 'ready'; N.t2 = 'ready'; N.data.fixture = [{ home: 'BOS', away: 'NYI', utc: at(4) }, { home: 'TOR', away: 'MTL', utc: at(5) }]; N.data.odds = { matchOdds: [] }; N.data.players = N.data.players || []; LAB.state.view.active.nhl = true; LAB.bkSport('nhl'); LAB.fxSort('total'); await t.wait(80);
    ok('the NHL stays in time order under Highest scoring, and says why', /In time order\. NHL totals/.test(q('.mk-main').textContent), q('.mk-main').textContent.slice(0, 300)); N.data.fixture = was; }
  LAB.fxSort('time'); LAB.stagedForce(null);
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.stack); process.exit(1); });
