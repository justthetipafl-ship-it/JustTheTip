/* SIGNAL GATES TIGHTENED FROM THE SETTLED RECORD (staging, 10 Dec 2026)
 *
 *   node tests/sig_gates_test.js
 *
 * Streakers needs a run of 8 (was 4). Green Lights and Death Riders need six games and a minimum
 * disagreement with the book. Elite Matchups scales its two gates to the size of the league.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 260) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB; LAB.bkForce(true);
  const G = LAB.sigGatesProbe();
  ok('a streak needs 8 games', G.streakMin === 8);
  ok('Green Lights and Death Riders need six games this season', G.glGames === 6);
  ok('an over needs 5 points of disagreement with the book, an under 15', G.glEdge === 0.05 && G.drEdge === 0.15);
  const nba = LAB.eliteGatesProbe('nba');
  ok('NBA (30 teams): Elite Matchups is where it was - top 10 against the softest 5', nba.top === 10 && nba.dvp === 5, JSON.stringify(nba));
  // every Streakers row drawn for the next games has a run of at least 8
  // the game page's own Streakers section (Research), for the first games that have any
  let runs = [];
  const fx = t.S.data.fixture || [];
  for (let i = 0; i < Math.min(fx.length, 6) && runs.length < 3; i++) {
    LAB.focus('nba', i); LAB.bkMode('research'); await t.wait(400);
    runs = runs.concat([...t.app().innerHTML.matchAll(/class="stk-hit">(\d+)<\/div>\s*<div class="stk-hitl">\s*straight/gi)].map(m => +m[1]));
  }
  ok('no Streakers row has a run under 8 (' + runs.length + ' rows read)', runs.every(n => n >= 8), runs.slice(0, 12).join(' '));

  const b = await boot('nbl'); await b.focus(0); b.LAB.bkForce(true);
  // Form Alerts: steals and blocks average about one a game, so a single extra one read as a
  // 100% boost and they filled the tile. On staging they are left out; everything else stays.
  {
    let all = [], kept = [];
    for (let i = 0; i < Math.min(fx.length, 12); i++) { all = all.concat(LAB.faProbe('nba', fx[i], true)); kept = kept.concat(LAB.faProbe('nba', fx[i])); }
    const sb = r => r.mkt === 'steals' || r.mkt === 'blocks';
    ok('Form Alerts on staging carries no steals or blocks', kept.length > 0 && !kept.some(sb), '(' + kept.length + ' rows; ' + all.filter(sb).length + ' of ' + all.length + ' were steals or blocks before)');
    ok('and what it does carry is still a 25% swing in a real market', kept.every(r => r.dry || Math.abs(r.swing) >= 0.25));
    LAB.bkForce(false);
    const live = []; for (let i = 0; i < Math.min(fx.length, 12); i++) live.push(...LAB.faProbe('nba', fx[i]));
    ok('the live layout is unchanged', live.length === all.length);
    LAB.bkForce(true);
  }
  const nbl = b.LAB.eliteGatesProbe('nbl');
  ok('NBL (10 teams): the top 3 players against the softest 2 defences, not the top 10 against half the league', nbl.top === 3 && nbl.dvp === 2, JSON.stringify(nbl));
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
