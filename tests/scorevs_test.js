/* HOW HE SCORES, AGAINST WHAT THEY ALLOW (staging) - 29 Dec 2026
 *
 *   node tests/scorevs_test.js
 *
 * One panel of zones and shot types beside tonight's defence. Every figure is read back out of
 * zones.json and playtypes.json here, for every player in the first few games.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
const ok = (what, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + ' ' + String(extra === undefined ? '' : extra).slice(0, 400)); } };
(async () => {
  const t = await boot('nba'); await t.focus(0); const LAB = t.LAB, S = t.S, zf = S.data.zones, pf = S.data.playtypes;
  if (!zf || !pf || !zf.players || !pf.players) { console.log('  skip - no shot files'); process.exit(0); }
  LAB.bkForce(true); LAB.stagedForce(true);
  let n = 0, bad = [], sample = null; const T = (h) => { const e = t.w.document.createElement('div'); e.innerHTML = h; return e; };
  S.data.fixture.slice(0, 8).forEach((g) => [[g.away, g.home], [g.home, g.away]].forEach(([team, opp]) => S.idx.players.filter((p) => p.team === team).forEach((p) => {
    const R = LAB.svProbe('nba', p.name, opp); if (!R.html) return; n++; const z = zf.players.find((x) => x.name === p.name), a = pf.players.find((x) => x.name === p.name), dz = zf.defence[opp], da = pf.defence[opp];
    if (!sample && z && a) sample = { p, opp, R };
    if (z && dz) R.rows.zone.forEach((r) => { if (r.share !== z[r.id].share || r.mine !== z[r.id].pct || r.def !== dz[r.id].pct || r.lg !== zf.league[r.id].pct) bad.push(p.name + ' ' + r.id); });
    if (a && da) R.rows.type.forEach((r) => { if (r.share !== a[r.id].share || r.mine !== a[r.id].efg || (da[r.id] && r.def !== da[r.id].efg) || r.share < 0.05) bad.push(p.name + ' ' + r.id); });
    if (/undefined|NaN|null/.test(R.html)) bad.push(p.name + ' prints a hole');
  })));
  ok('players in the coming games have a panel', n > 40, n); ok('every figure is the file\'s, against tonight\'s defence', !bad.length, bad.slice(0, 5).join('; '));
  const e = T(sample.R.html);
  ok('zones and shot types in one panel', e.querySelectorAll('.sv-hd').length === 2 && e.querySelectorAll('.sv-row').length === 2 + sample.R.rows.zone.length + sample.R.rows.type.length);
  ok('it names the defence', new RegExp('How he scores v ').test(e.textContent) && / allow/.test(e.textContent));
  ok('it says what the test found, and gives no score, rank or lean', /made no difference/.test(e.textContent) && !/good matchup|edge|soft|tough|\d(st|nd|rd|th) of/i.test(e.textContent), e.textContent.slice(0, 300));
  const noisy = pf.actions.filter((a) => ((pf.spread || {})[a] || {}).real < (pf.rankFloor || 0.5)), shown = sample.R.rows.type.filter((r) => noisy.includes(r.id));
  ok('a shot type teams barely differ on says so', shown.every((r) => !r.solid) && (!shown.length || /teams barely differ/.test(e.textContent)));
  ok('no opponent, no panel', LAB.svProbe('nba', sample.p.name, null).html === '');
  LAB.stagedForce(false); ok('the live page keeps the zones list', LAB.svProbe('nba', sample.p.name, sample.opp).html === '');
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.stack); process.exit(1); });
