/* NBL: MINUTES AND RATE (staging)
 *
 *   node tests/nbl_minutes_test.js
 *
 * NBL's player tools were bare next to NBA's because its feed has no shot zones, quarters or
 * on/off. Its box scores do have minutes, starts and shot attempts. Every figure the panel shows
 * is re-added here from the raw game logs.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 260) : '')); }
}
const near = (a, b) => a != null && b != null && Math.abs(a - b) < 1e-6;
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
(async () => {
  const t = await boot('nbl'); await t.focus(0);
  const LAB = t.LAB, S = t.S; LAB.bkForce(true);
  const logs = (Array.isArray(S.data.gamelogs) ? S.data.gamelogs : []);
  const cs = Math.max(...logs.map(r => +r.Year || 0));
  // a regular: the man with the most games this season
  const count = {}; logs.forEach(r => { if (+r.Year === cs && +r.minutes > 0) count[r.Player] = (count[r.Player] || 0) + 1; });
  const who = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
  ok('the snapshot has an NBL regular to check (' + who + ', ' + count[who] + ' games)', !!who && count[who] >= 6);
  const mine = logs.filter(r => r.Player === who && +r.minutes > 0).sort((a, b) => String(b.Date).localeCompare(String(a.Date)));
  const f = LAB.bkMinProbe('nbl', who, 'points');
  const hand = rows => { const m = rows.reduce((a, r) => a + +r.minutes, 0), p = rows.reduce((a, r) => a + (+r.points || 0), 0);
    return { n: rows.length, min: m / rows.length, val: p / rows.length, val40: p / m * 40, fga: rows.reduce((a, r) => a + (+r.fga || 0), 0) / rows.length, starts: rows.filter(r => r.starter === true || r.starter === 1).length }; };
  const same = (a, b) => a && a.n === b.n && near(a.min, b.min) && near(a.val, b.val) && near(a.val40, b.val40) && near(a.fga, b.fga) && a.starts === b.starts;
  ok('last 5 matches the raw logs: minutes, points, points per 40, shots, starts', same(f.l5, hand(mine.slice(0, 5))), JSON.stringify(f.l5));
  ok('last 10 matches', same(f.l10, hand(mine.slice(0, 10))));
  ok('this season matches, and counts only this season', same(f.season, hand(mine.filter(r => +r.Year === cs))) && f.nSeason === count[who]);
  ok('per 40 is total over total, not an average of per-game rates', (() => {
    const rows = mine.slice(0, 5), avgOfRates = rows.reduce((a, r) => a + (+r.points || 0) / +r.minutes * 40, 0) / rows.length;
    return near(f.l5.val40, hand(rows).val40) && (Math.abs(avgOfRates - f.l5.val40) > 1e-9 || rows.every(r => +r.minutes === +rows[0].minutes)); })());
  ok('games he did not play are left out', LAB.bkMinProbe('nbl', who, 'points').games.every(g => +g.minutes > 0));
  ok('a player with no games gives nothing rather than zeros', LAB.bkMinProbe('nbl', 'Nobody At All', 'points').l5 === null);

  // on the page: a priced NBL player's row offers it, inside Role
  let done = false;
  const fx = S.data.fixture || [];
  for (let i = 0; i < fx.length && !done; i++) {
    for (const mkt of ['points', 'rebounds', 'assists']) {
      const rows = LAB.bkProbe('nbl', fx[i], mkt).rows || [];
      const r = rows.find(x => (count[x.name] || 0) >= 6); if (!r) continue;
      LAB.focus('nbl', i); LAB.bkMode('markets'); LAB.bkTab(mkt); await t.wait(200);
      const id = [...t.app().innerHTML.matchAll(/LAB\.bkOpen\('([^']+)'\)/g)].map(m => m[1].replace(/&#39;/g, "'")).find(x => x.endsWith('|' + r.name));
      if (!id) continue;
      LAB.bkX('form'); LAB.bkOpen(id); await t.wait(200);
      let html = t.app().innerHTML;
      ok('an NBL row has a "Minutes & rate" tab where NBA has Scoring', /onclick="LAB\.bkX\('role'\)">Minutes &amp; rate</.test(html));
      LAB.bkX('min'); await t.wait(200);
      html = t.app().innerHTML; const text = strip((/<div class="mk-x">([\s\S]*)/.exec(html) || [])[1]);
      const ff = LAB.bkMinProbe('nbl', r.name, mkt);
      ok('it opens on the windows table, with this market per game and per 40', /WINDOW MIN STARTS SHOTS/.test(text) && / \/ 40/.test(text) && text.includes('Last 5 ' + ff.l5.min.toFixed(1)), text.slice(0, 200));
      ok('it lists his last games with minutes and whether he started', /newest first/.test(text) && /(Yes|Bench)/.test(text));
      ok('it says how per-40 is worked out and that it does not project tonight', /times forty/.test(text) && /nothing here projects tonight/.test(text));
      ok('"What drives it" is still there as the other part', /onclick="LAB\.bkX\('why'\)">What drives it</.test(html));
      ok('it tells nobody what to bet', !/\b(back|fade|lean|value bet|lock)\b/i.test(text));
      LAB.bkX('form'); LAB.bkOpen(id);
      done = true; break;
    }
  }
  if (!done) console.log('  skip - no priced NBL regular on the next games');

  const n = await boot('nba'); await n.focus(0); n.LAB.bkForce(true);
  const g0 = n.S.data.fixture[0], nr = (n.LAB.bkProbe('nba', g0, 'points').rows || [])[0];
  if (nr) { n.LAB.bkMode('markets'); n.LAB.bkTab('points'); await n.wait(150);
    const id = [...n.app().innerHTML.matchAll(/LAB\.bkOpen\('([^']+)'\)/g)].map(m => m[1])[0];
    if (id) { n.LAB.bkOpen(id); n.LAB.bkX('role'); await n.wait(150); ok('NBL only: an NBA row does not get it', !/Minutes &amp; rate/.test(n.app().innerHTML)); } }

  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
