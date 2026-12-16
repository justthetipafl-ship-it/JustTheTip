/* FANTASY: the AFL SuperCoach page (staging only) - 16 Dec 2026
 *
 *   node tests/fantasy_test.js
 *
 * A table of every player's home-and-away season and a view of who changed role late in it, read
 * from one small file (scripts/build_fantasy.py). It lives on staging only: live and staging are
 * one file, so the tab is gated on the address, and this checks both sides of that gate.
 * The file's own arithmetic is checked in the builder's self-test; this checks the page.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
const P = (name, team, pos, avg, o = {}) => ({ name, team, role: '', pos, age: 25.2, ranked: o.g == null || o.g >= 3,
  sc: { g: o.g == null ? 20 : o.g, avg, l5: o.l5 == null ? avg : o.l5, short: o.short || 0, adj: o.adj == null ? avg : o.adj, floor: avg - 25, ceil: avg + 30, max: avg + 40, min: avg - 40,
        hit: { 80: 18, 100: o.h100 == null ? 10 : o.h100, 120: 3 }, by: [[0, 100, 82], [1, 60, 30], [2, 120, 85]], h1: avg - 5, h2: avg + 5 },
  af: { g: 20, avg: avg - 10, l5: avg - 12 }, prev: { g: 18, avg: avg - 8, adj: avg - 8 },
  role2: Object.assign({ cba: 50, tog: 80 }, o.role || {}), ki: o.ki });
const FILE = { updated: '2026-12-16T00:00Z', sport: 'afl', season: '2026', prevSeason: '2025', lastRound: 24,
  rules: { minGames: 3, shortTog: 50, lateGames: 6, cbaShift: 15, togShift: 8, marks: [80, 100, 120] },
  players: [
    P('Alpha Mid', 'Carlton', ['MID'], 120, { l5: 90, h100: 16 }),
    P('Bravo Def', 'Sydney', ['DEF'], 100, { ki: { perGame: 6.1, share: 55, g: 20 }, short: 1, adj: 104 }),
    P('Charlie Swing', 'Carlton', ['MID', 'FWD'], 90, { l5: 118, role: { cbaEarly: 20, cbaLate: 65, togEarly: 72, togLate: 82, scEarly: 80, scLate: 112, flags: ['cbaUp', 'togUp'] } }),
    P('Delta Ruck', 'Geelong', ['RUC'], 95),
    P('Echo Fwd', 'Geelong', ['FWD'], 70, { role: { cbaEarly: 40, cbaLate: 10, togEarly: 80, togLate: 80, scEarly: 78, scLate: 55, flags: ['cbaDown'] } }),
    P('Foxtrot Cameo', 'Sydney', ['MID'], 140, { g: 1 }),
  ] };
(async () => {
  const t = await boot('nba');
  const LAB = t.LAB, d = t.w.document, q = (s) => d.querySelector(s), qa = (s) => [...d.querySelectorAll(s)];
  const tabs = () => qa('.tab').map((x) => x.textContent.trim());
  LAB.bkForce(true); await t.wait(300);

  // ---- the gate
  ok('on the live address there is no Fantasy tab', !tabs().includes('Fantasy'), tabs().join(', '));
  LAB.tab('fantasy'); await t.wait(200);
  ok('and asking for it there falls back to the fixture', !q('.mk-fan') && LAB.state.view.tab === 'fixture');
  LAB.stageForce(true); await t.wait(200);
  ok('on staging the tab is there, after the others', tabs().slice(-1)[0] === 'Fantasy' && tabs().length === 7, tabs().join(', '));
  LAB.bkForce(false); await t.wait(200);
  ok('the old layout never shows it', !tabs().includes('Fantasy'));
  LAB.bkForce(true); await t.wait(200);

  // ---- the table
  LAB.fanSet(FILE); LAB.tab('fantasy'); await t.wait(300);
  const names = () => qa('.fan-tbl .fan-row:not(.fan-hd) .fan-nm b').map((b) => b.childNodes[0].textContent);
  ok('it opens on the players, best average first', names().join(',') === 'Alpha Mid,Bravo Def,Delta Ruck,Charlie Swing,Echo Fwd', names().join(','));
  ok('a player with one game is not ranked', !names().includes('Foxtrot Cameo'));
  ok('it says it is staging, and that it is research', /Staging/.test(q('.mk-fan').textContent) && /nothing here picks a side/.test(q('.mk-fan').textContent));
  ok('it says what is missing: prices and SuperCoach positions', /prices are not in yet/.test(q('.fan-foot').textContent) && /not SuperCoach/.test(q('.fan-foot').textContent));
  const row = (n) => qa('.fan-tbl .fan-row:not(.fan-hd)').find((r) => r.textContent.includes(n));
  ok('a row carries team, position and age', /CAR · MID · 25/.test(row('Alpha Mid').textContent), row('Alpha Mid').textContent);
  ok('a game cut short is counted beside the full-games average', /104\.0\s*1 cut short/.test(row('Bravo Def').textContent), row('Bravo Def').textContent);
  ok('a role change is marked on the row', /role moved/.test(row('Charlie Swing').textContent) && !/role moved/.test(row('Alpha Mid').textContent));
  LAB.fanSort('l5'); await t.wait(100);
  ok('sorting by last five reorders it', names()[0] === 'Charlie Swing' && /Last 5 ↓/.test(q('.fan-hd').textContent), names().join(','));
  LAB.fanSort('l5'); await t.wait(100);
  ok('and again turns it over', names()[0] === 'Echo Fwd');
  LAB.fanSort('avg'); await t.wait(100);
  LAB.fanPos('FWD'); await t.wait(200);
  ok('a mid-forward shows under forwards', names().join(',') === 'Charlie Swing,Echo Fwd', names().join(','));
  LAB.fanPos('MID'); await t.wait(200);
  ok('and under midfielders', names().join(',') === 'Alpha Mid,Charlie Swing', names().join(','));
  LAB.fanPos('all'); LAB.fanTeam('Geelong'); await t.wait(200);
  ok('the team filter narrows it', names().join(',') === 'Delta Ruck,Echo Fwd');
  LAB.fanTeam('all'); await t.wait(200);
  const box = q('.fan-q'); box.focus(); box.value = 'cameo'; LAB.fanQ('cameo'); await t.wait(100);
  ok('searching finds the unranked player too', names().join(',') === 'Foxtrot Cameo');
  ok('and typing does not replace the search box', q('.fan-q') === box);
  LAB.fanQ(''); await t.wait(100);

  // ---- a player opened
  LAB.fanOpen('Bravo Def'); await t.wait(100);
  const op = q('.fan-open');
  ok('opening a row shows a bar for each game', !!op && op.querySelectorAll('.fan-bar').length === 3);
  ok('the game he barely played is drawn hollow', op.querySelectorAll('.fan-bar.cut').length === 1);
  ok('bars are not coloured as wins or losses', !op.querySelector('.pos, .neg, .good, .bad'));
  ok('his season before, kick-ins and AFL Fantasy average are there', /2025 average/.test(op.textContent) && /55% of his team/.test(op.textContent) && /AFL Fantasy average/.test(op.textContent));
  LAB.fanOpen('Bravo Def'); await t.wait(100);
  ok('tapping again closes it', !q('.fan-open'));

  // ---- role changes
  LAB.fanView('roles'); await t.wait(200);
  const heads = qa('.fan-sec h2').map((h) => h.childNodes[0].textContent);
  ok('role changes are grouped by what moved', heads.join('|') === 'Into the centre|Out of the centre|More time on ground|Kick-in takers', heads.join('|'));
  const into = qa('.fan-sec')[0].textContent;
  ok('with the role and the scoring either side of it', /Charlie Swing/.test(into) && /20%/.test(into) && /65%/.test(into) && /80\.0/.test(into) && /112\.0/.test(into), into.slice(0, 200));
  ok('the address says which view', /#\/fantasy\/roles$/.test(t.w.location.hash), t.w.location.hash);
  LAB.fanLook('Echo Fwd'); await t.wait(200);
  ok('a name in a role list opens his row in the table', names().join(',') === 'Echo Fwd' && !!q('.fan-open'));

  // ---- no file
  LAB.fanSet({ players: [], missing: true }); await t.wait(100);
  ok('with no file it says so and nothing breaks', /not on the site yet/.test(q('.mk-fan').textContent));
  LAB.stageForce(null);
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
