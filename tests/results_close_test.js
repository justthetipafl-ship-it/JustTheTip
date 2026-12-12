/* AGAINST THE CLOSING PRICE (Results page, bookmaker layout, staging) - 12 Dec 2026
 *
 *   node tests/results_close_test.js
 *
 * scripts/build_clv.py writes data/clv.json: each single tip's price against the best price on
 * file within three hours of its game. The Results page counts how many beat it. The builder has
 * its own self-test; this checks the page counts what it is given and nothing else.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, d = t.w.document;
  const mk = (i, sport) => ({ id: 'c' + i, date: '2026-11-' + String(10 + (i % 18)).padStart(2, '0'), sport, type: 'Prop', bet: 'Tip ' + i, units: 1, odds: 1.9, result: i % 2 ? 'win' : 'loss', returnedUnits: i % 2 ? 1.9 : 0 });
  const bets = []; for (let i = 0; i < 30; i++) bets.push(mk(i, i < 20 ? 'NFL' : 'NBA'));
  LAB.state.results = { unitSize: 1, updated: new Date().toISOString(), bets };
  // 12 beat it, 5 level, 7 worse; six tips have no closing price on file
  const rows = []; for (let i = 0; i < 24; i++) rows.push({ id: 'c' + i, sport: i < 20 ? 'nfl' : 'nba', tip: 1.9, close: 1.8, beat: i < 12 ? 0.05 : i < 17 ? 0 : -0.04, hoursBefore: 1 });
  const clv = { windowHours: 3, rows, left: { gonebyclose: 4, noline: 2, multi: 9 } };
  LAB.bkForce(true); LAB.focus(null); LAB.tab('results'); await t.wait(600);
  ok('no block until the file has arrived', !d.querySelector('.res-close'));
  LAB.clvSet(clv); await t.wait(400);
  const blk = d.querySelector('.res-close');
  ok('the block appears on the Results page', !!blk);
  const nums = blk ? [...blk.querySelectorAll('b')].map(b => b.textContent) : [];
  ok('it counts beat, level and worse from the rows', nums[0] === '12 of 24' && nums[1] === '5' && nums[2] === '7', nums.join(' | '));
  ok('and the average gap, signed', nums[3] === '+1.3%', nums[3]);
  const note = blk ? blk.nextElementSibling.textContent : '';
  ok('it says what was not counted, by reason', /Not counted: 4 whose line had left the board/.test(note) && /and 2 whose line was never on file/.test(note) && /Multis, game bets/.test(note));
  ok('it says the benchmark is the best price across every book', /best price at any bookmaker/.test(note) && /within 3 hours/.test(note));
  ok('no green or red: beating the close is not a result', blk && ![...blk.querySelectorAll('*')].some(e => /pos|neg|good|bad/.test(e.className)));
  LAB.resSport('NBA'); await t.wait(400);
  ok('a view with fewer than ten compared tips shows no figure', !d.querySelector('.res-close'));
  LAB.resSport('NFL'); await t.wait(400);
  const nfl = d.querySelector('.res-close');
  ok('a sport filter counts only that sport\'s tips, and drops the site-wide not-counted line', !!nfl && nfl.querySelector('b').textContent === '12 of 20' && !/Not counted/.test(nfl.nextElementSibling.textContent), nfl && nfl.querySelector('b').textContent);
  LAB.resSport('all'); LAB.bkForce(false); await t.wait(400);
  ok('the old layout is unchanged', !d.querySelector('.res-close'));
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
