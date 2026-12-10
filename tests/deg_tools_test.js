/* DEGEN CREW TOOLS FOLLOW THE SPORT PILLS (staging, 10 Dec 2026)
 *
 *   node tests/deg_tools_test.js
 *
 * The Multi Builder listed every active sport's games whichever sport pill was on. The Pyramid on
 * "All sports" was a dead end telling the reader to pick a sport. Both follow the pills now, and a
 * tool stays open when the pill changes.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 260) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, V = LAB.state.view; LAB.bkForce(true);
  const uniq = a => [...new Set(a)];
  Object.keys(V.active).forEach(k => { V.active[k] = (k === 'nba' || k === 'nhl'); });
  V.active.nba = true; V.active.nhl = true;
  LAB.bkSport(null); LAB.tab('crew'); LAB.crewSport('all'); LAB.crewOpen('deg:build');
  // wait for the second sport to load
  for (let i = 0; i < 40; i++) { await t.wait(500); if (!/Loading /.test(t.app().innerHTML)) break; }
  const all = LAB.mbScopeProbe();
  ok('All sports: the builder is not scoped', all.only === null, JSON.stringify(uniq(all.sports)));
  const two = uniq(all.sports).length > 1;
  ok('All sports: games run soonest first, so no sport fills the list alone', all.ms.every((m, i) => !i || m >= all.ms[i - 1]));

  LAB.crewSport('nba'); await t.wait(600);
  const nba = LAB.mbScopeProbe();
  ok('NBA pill: the builder lists NBA games only', nba.only === 'nba' && nba.sports.every(k => k === 'nba'), JSON.stringify(uniq(nba.sports)));
  ok('changing the pill leaves the tool open', V.crewTile === 'deg:build', String(V.crewTile));
  ok('and starts the game picker again at the first game', (V.mbFix || 0) === 0);
  const opts = [...t.app().innerHTML.matchAll(/<option value="\d+"[^>]*>([^<]+)<\/option>/g)].map(m => m[1]).filter(s => / @ /.test(s));
  ok('every game in the picker is an NBA game (' + opts.length + ' read)', opts.every(s => /^NBA /.test(s)), opts.slice(0, 4).join(' | '));
  ok('the builder page has one book picker, its own', (t.app().innerHTML.match(/LAB\.degBook\(/g) || []).length === 0);
  if (two) {
    LAB.crewSport('nhl'); await t.wait(600);
    const nhl = LAB.mbScopeProbe();
    ok('NHL pill: NHL games only', nhl.only === 'nhl' && nhl.sports.length > 0 && nhl.sports.every(k => k === 'nhl'), JSON.stringify(uniq(nhl.sports)));
  } else console.log('  skip NHL pill - only one sport has games in this data');

  // off the crew page the list is every sport again (a fixture page opening the builder)
  LAB.tab('home'); 
  ok('off the Degen Crew page the list is not scoped', LAB.mbScopeProbe().only === null);

  // The Pyramid on All sports offers the sports instead of a dead end
  LAB.tab('crew'); LAB.crewSport('all'); LAB.crewOpen('deg:pyr'); await t.wait(800);
  const pyr = t.app().innerHTML;
  ok('Pyramid on All sports no longer says "pick a sport above"', !/pick a sport above/.test(pyr));
  const box = (pyr.match(/class="sl-bar deg-pick">([\s\S]*?)<\/div>/) || [])[1] || '';
  const picks = [...box.matchAll(/onclick="LAB\.crewSport\('([a-z]+)'\)"/g)].map(m => m[1]);
  ok('it offers a button per sport with games', picks.length > 0 && picks.every(k => V.active[k]), picks.join(' '));
  LAB.crewSport(picks[0] || 'nba'); await t.wait(800);
  ok('pressing one builds the Pyramid for that sport, still open', V.crewTile === 'deg:pyr' && V.degSport === (picks[0] || 'nba')
     && /The Pyramid/.test(t.app().innerHTML) && !/needs one sport/.test(t.app().innerHTML), V.crewTile + ' ' + V.degSport);
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
