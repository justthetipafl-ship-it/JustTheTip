/* CHECK MY BET REPORTS, IT DOES NOT RULE (staging, 12 Dec 2026)
 *
 *   node tests/cmb_check_test.js
 *
 * The single check opened on a badge ("Leans Under", "Fade It") and ended "priced against you";
 * the multi check ended on an Edge in green or orange, and its figure changed between page loads
 * because the simulation was drawn from Math.random. On staging the check states the record with
 * its span, and the same multi always gives the same figure. The live layout is untouched.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, d = t.w.document, V = LAB.state.view, fx = S.data.fixture || [];
  LAB.bkForce(true);
  let g = null, rows = [];
  for (let i = 0; i < 12; i++) {
    LAB.focus('nba', i); const f = V.focus; if (!f) break;
    const r = LAB.bkProbe('nba', f.g, 'points').rows.filter(x => x.ln && x.ln.over && x.ln.under);
    if (r.length > rows.length) { rows = r; g = f.g; }
  }
  if (rows.length < 3) { console.log('  skip - no NBA game has three two-way points lines right now'); process.exit(0); }
  LAB.focus('nba', fx.indexOf(g)); await t.wait(300);
  const r0 = rows[0], N = Math.ceil(r0.ln.line);
  V.cmbLegs = [];
  LAB.bkLeg('nba', r0.name, 'points', N); await t.wait(400);
  if (!V.cmbOpen) { LAB.bkCheck(); await t.wait(500); }
  const modal = () => d.querySelector('.cmb-modal');
  let tx = modal() ? modal().textContent : '';
  ok('the single check opens', !!modal() && tx.includes(r0.name));
  ok('there is no verdict badge', !/Leans (Over|Under)|Strong Play|Fade It|No Clear Edge|engine score/.test(tx));
  ok('and no line passes judgement', !/priced against you|rarely clears|cold form|hot form|highly reliable|coin-flip|value\b/.test(tx));
  ok('no line is coloured good or bad', modal().querySelectorAll('.ca-note.good, .ca-note.bad, .ca-note.warn').length === 0 && !modal().querySelector('.ca-verdict.good, .ca-verdict.bad'));
  // the season count, re-derived from the logs
  const cs = Math.max(...S.idx.logsByName[r0.name].map(x => +(x.Year || x.year)));
  const cur = S.idx.logsByName[r0.name].filter(x => +(x.Year || x.year) === cs && x.points != null), all = S.idx.logsByName[r0.name].filter(x => x.points != null);
  const hit = a => a.filter(x => x.points > r0.ln.line).length;
  ok('it says how often this season, with the count', tx.includes('This season he has gone ' + N + '+ in ' + hit(cur) + ' of ' + cur.length), '(' + hit(cur) + ' of ' + cur.length + ')');
  ok('and separately across every game on file', tx.includes('Across all ' + all.length + ' games on file: ' + hit(all)), '(' + hit(all) + ' of ' + all.length + ')');
  const leg = V.cmbLegs[0];
  ok('the model sits beside what the price implies, without a ruling', leg.price == null || leg.prob == null || tx.includes('the price implies ' + Math.round(100 / leg.price) + '%; the model has ' + Math.round(leg.prob * 100) + '%'));
  if (LAB.cmbClose) LAB.cmbClose();

  // ---- the multi --------------------------------------------------------------------------------
  LAB.bkLeg('nba', rows[1].name, 'points', Math.ceil(rows[1].ln.line)); await t.wait(300); if (V.cmbOpen && LAB.cmbClose) LAB.cmbClose();
  LAB.bkLeg('nba', rows[2].name, 'points', rows[2].ln.line, 'under'); await t.wait(300);
  if (!V.cmbOpen) { LAB.bkCheck(); await t.wait(900); }
  tx = modal().textContent;
  ok('the multi check opens on three legs', V.cmbLegs.length === 3 && /Check My Multi/.test(tx));
  ok('it has no Edge row', !/\bEdge\b/.test(tx) && !modal().querySelector('.cmb-vscore.good, .cmb-vscore.bad'));
  ok('the two figures are named for what they are', /If the legs had nothing to do with each other/.test(tx) && /Allowing for how they move together/.test(tx) && !/wrong, for reference/.test(tx));
  const comb = V.cmbLegs.reduce((a, l) => a * (l.price || 1), 1);
  ok('the posted price is turned into what it implies', !(comb > 1) || tx.includes('That price implies' + (100 / comb).toFixed(1) + '%'), '($' + comb.toFixed(2) + ')');
  const first = (/Allowing for how they move together\s*([\d.]+)%/.exec(tx) || [])[1];
  if (LAB.cmbClose) LAB.cmbClose();

  // the same three legs on a fresh page give the same figure
  const legsWere = V.cmbLegs.map(l => [l.p.name, l.mkt, l.side === 'under' ? l.line : Math.ceil(l.line), l.side]);
  const t2 = await boot('nba'); await t2.focus(0);
  const L2 = t2.LAB, V2 = L2.state.view; L2.bkForce(true); L2.focus('nba', fx.indexOf(g)); await t2.wait(300); V2.cmbLegs = [];
  for (const x of legsWere) { L2.bkLeg('nba', x[0], x[1], x[2], x[3] === 'under' ? 'under' : undefined); await t2.wait(300); if (V2.cmbOpen && L2.cmbClose) L2.cmbClose(); }
  L2.bkCheck(); await t2.wait(900);
  const tx2 = t2.w.document.querySelector('.cmb-modal').textContent, second = (/Allowing for how they move together\s*([\d.]+)%/.exec(tx2) || [])[1];
  ok('the same multi gives the same figure on a fresh load', first != null && first === second, '(' + first + '% and ' + second + '%)');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
