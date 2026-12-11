/* THE RESULTS PAGE (staging, 11 Dec 2026)
 *
 *   node tests/results_page_test.js
 *
 * The arithmetic is unchanged and is held here against sums done by hand. What is new is time: the
 * month table, the peak and the fall from it, a void that says "void", small samples greyed.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
const near = (a, b) => Math.abs(a - b) < 1e-6;
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB; LAB.bkForce(true); LAB.focus(null);
  let id = 0;
  const bet = (date, result, units, odds, extra) => Object.assign({ id: 'b' + (++id), date, sport: 'NFL', type: 'Prop', bet: 'Some Player 50+ Rec Yds', units, odds, result }, extra || {});
  // +1, +1, then four losses, a void, then +2: peak +2 on the 2nd, low -2, ends at 0
  const bets = [
    bet('2026-10-01', 'win', 1, 2.0), bet('2026-10-02', 'win', 1, 2.0),
    bet('2026-11-03', 'loss', 1, 2.0), bet('2026-11-04', 'loss', 1, 2.0), bet('2026-11-05', 'loss', 1, 1.5), bet('2026-11-06', 'loss', 1, 4.0),
    bet('2026-11-07', 'void', 1, 2.0), bet('2026-12-01', 'win', 1, 3.0, { type: 'Multi', bet: 'A / B', legs: [{ player: 'A', line: 50, label: 'Rec Yds', side: 'over', game: 'X @ Y' }, { player: 'B', line: 3.5, label: 'Receptions', side: 'under', game: 'X @ Y' }] })];
  const F = LAB.resFactsProbe(bets, 1);
  ok('profit is returns less stakes, voids at nothing', near(F.profit, 0) && F.n === 8, 'profit ' + F.profit);
  ok('the highest point is +2 on 2 October', near(F.peak.v, 2) && F.peak.d === '2026-10-02');
  ok('the record now sits 2 below it', near(F.below, 2));
  ok('the deepest fall from a high is 4', near(F.maxDrop, 4));
  ok('the longest losing run is 4, and a void does not extend it', F.losingRun === 4);
  ok('the strike rate the prices asked for is the average of 1/price, voids left out', near(F.needs, (0.5 + 0.5 + 0.5 + 0.5 + 1 / 1.5 + 0.25 + 1 / 3) / 7), String(F.needs));
  ok('three months, in order, that add up to the total', F.months.map(m => m.m).join() === '2026-10,2026-11,2026-12' && near(F.months.reduce((a, m) => a + m.profit, 0), F.profit)
     && near(F.months[1].profit, -4));
  ok('a market is read from the bet text and the same market typed two ways is one',
     LAB.resMarketProbe({ type: 'Prop', bet: 'A B 50+ Rec Yds' }) === LAB.resMarketProbe({ type: 'Prop', bet: 'A B u49.5 receiving yards' })
     && LAB.resMarketProbe({ type: 'Prop', bet: 'Josh Allen TD' }) === 'Anytime TD' && LAB.resMarketProbe({ type: 'Multi', bet: 'x' }) === null,
     LAB.resMarketProbe({ type: 'Prop', bet: 'A B 50+ Rec Yds' }) + ' / ' + LAB.resMarketProbe({ type: 'Prop', bet: 'A B u49.5 receiving yards' }));

  const NOW = (t.w && t.w.Date ? t.w.Date.now() : Date.now());      // the page's clock, which the harness freezes
  const old = new Date(NOW - 5 * 864e5).toISOString();
  LAB.tab('results');
  const h = LAB.resPageProbe({ unitSize: 1, updated: old, bets });
  ok('no bet slip on the Results page', !/aria-label="Bet slip"/.test(h) && /mk-two/.test(h));
  ok('a record five days old says so', /last updated 5 days ago/.test(h));
  ok('a void reads "void", not +0.00u', /class="res-out mid">void</.test(h) && !/class="res-out[^"]*">\+0\.00u/.test(h));
  ok('the month table is on the page, newest first', /Month by month/.test(h) && h.indexOf('December 2026') < h.indexOf('October 2026'));
  ok('the peak and the fall from it are under the headline', /highest point/.test(h) && /below it now/.test(h) && /deepest fall from a high/.test(h));
  ok('the strike rate carries what the prices needed', /prices needed \d+%/.test(h));
  ok('a unit is explained', /a unit \(u\) is one standard stake/.test(h));
  ok('every split with under 30 bets is greyed and shows no return', (h.match(/res-srow small/g) || []).length >= 3 && !/res-srow small">(?:(?!<\/div>).)*%<\/span><\/div>/.test(h));
  ok('the curve has a scale and dates', /class="res-curve2"/.test(h) && /class="rc-t"/.test(h));
  ok('a multi’s legs can be opened', /details class="res-bet res-legs"/.test(h) && /under 3\.5 Receptions/.test(h));
  ok('the list can be searched, filtered and exported', /id="resSearch"/.test(h) && /LAB\.resSet\('resOut','void'\)/.test(h) && /LAB\.resCsv\(\)/.test(h));
  ok('periods run shortest to longest', h.indexOf("resPeriod('7')") < h.indexOf("resPeriod('30')") && h.indexOf("resPeriod('30')") < h.indexOf("resPeriod('90')") && h.indexOf("resPeriod('90')") < h.indexOf("resPeriod('all')"));
  ok('dates are written out', !/class="res-dt">\d\d-\d\d</.test(h));
  // a sport with a handful of tips is filed under Other
  const many = []; for (let i = 0; i < 12; i++) many.push(bet('2026-10-' + String(i + 1).padStart(2, '0'), i % 2 ? 'win' : 'loss', 1, 2));
  many.push(bet('2026-10-20', 'loss', 1, 2, { sport: 'MLB' }));
  const h2 = LAB.resPageProbe({ unitSize: 1, updated: new Date(NOW).toISOString(), bets: many });
  ok('a one-bet sport is not its own filter', !/resSport\('MLB'\)/.test(h2) && /resSport\('other'\)/.test(h2) && /resSport\('NFL'\)/.test(h2));
  ok('a fresh record carries no warning', !/last updated/.test(h2));
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
