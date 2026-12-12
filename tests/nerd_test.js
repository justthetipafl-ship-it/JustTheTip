/* NERD MODE (bookmaker layout, staging)
 *
 *   node tests/nerd_test.js
 *
 * Every row here used to end in a green "+N%". Checked against 58 days of archived NBA prices on
 * 12 Dec 2026, Implied EV had claimed +36.6% and returned -11.8%, Ladder Drift +9.3% and -3.6%.
 * The new layout shows the prices and the gap, says what the check found, folds the two reads
 * that lost, and lets a row be used. This pins that, and that the live layout is untouched.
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
  // the game with the most to say
  let best = -1, bestN = -1;
  for (let i = 0; i < Math.min(fx.length, 12); i++) {
    LAB.focus('nba', i); if (!V.focus) break;
    for (let n = 0; n < 40 && S.t2 !== 'ready'; n++) await t.wait(250);
    const P = LAB.nerdProbe('nba', fx[i]); if (P.rows.length > bestN) { bestN = P.rows.length; best = i; }
  }
  if (bestN < 4) { console.log('  skip - no NBA game has enough prices for Nerd mode right now'); process.exit(0); }
  LAB.focus('nba', best); LAB.bkMode('nerd'); await t.wait(500);
  const g = fx[best], P = LAB.nerdProbe('nba', g), main = d.querySelector('.mk-main'), tx = main.textContent;

  // ---- no claims in colour ----------------------------------------------------------------------
  ok('the new section is drawn', main.querySelectorAll('.nd-tile').length === 7 && !main.querySelector('.nerd-row'));
  ok('no row ends in a green percentage', !main.querySelector('.nerd-val.good') && [...main.querySelectorAll('.nd-val b')].every(b => !/^\+\d/.test(b.textContent)));
  const titles = [...main.querySelectorAll('.nd-th b')].map(b => b.textContent);
  ok('nothing is called EV except the read that is folded away', titles.filter(x => /EV/.test(x)).join() === 'Implied EV' && !titles.includes('Market EV') && !titles.includes('Line Value'), '(' + titles.join(', ') + ')');
  const lost = main.querySelector('details.nd-lost');
  ok('the two reads that lost are folded shut, with their record on the fold', !!lost && !lost.open && /Implied EV returned −11\.8%/.test(lost.querySelector('summary').textContent) && /Ladder Drift −3\.6%/.test(lost.querySelector('summary').textContent)
     && [...lost.querySelectorAll('.nd-th b')].map(b => b.textContent).join() === 'Implied EV,Ladder Drift');
  ok('a tile with rows says what the check found', [...main.querySelectorAll('.nd-tile')].every(x => !x.querySelector('.nd-row') || !!x.querySelector('.nd-rec')));
  ok('and the untested ones say they are untested', !/Best price/.test(tx) || !P.counts.shop || /No record yet/.test(tx));
  ok('it says it is not a prediction', /Nothing here is a prediction/.test(tx));
  ok('the right column explains the mode, not the Degen tiles', /WHAT NERD MODE IS/.test(d.querySelector('.mk-right').textContent) && !/DEGEN SIGNALS/.test(d.querySelector('.mk-right').textContent));
  ok('Multi Builder and the player index are not tacked on underneath', !/Multi Builder/.test(tx) && !main.querySelector('.gp-tm'));

  // ---- the rules --------------------------------------------------------------------------------
  ok('a middle is shown only at 3% or less, once a player, and says which scores win both', P.middles.every(m => m.cost <= 3 && m.lo <= m.hi && m.lo > m.over && m.hi < m.under)
     && new Set(P.middles.map(m => m.name)).size === P.middles.length, '(' + P.middles.length + ' shown, ' + P.counts.dearMiddles + ' dearer left out)');
  ok('Ladder Drift is not drawn for a stat he averages under 5 of', P.drift.every(r => r.avg >= 5), '(' + P.drift.length + ' rows)');
  ok('an arb over 5% is flagged, and the plausible ones come first', P.arbs.every(a => a.suspect === (a.profit > 5)) && P.arbs.every((a, i) => !i || !(a.suspect === false && P.arbs[i - 1].suspect === true)));
  ok('an arb is arithmetic on the two prices shown', P.arbs.every(a => Math.abs((1 - (1 / a.over + 1 / a.under)) * 100 - a.profit) < 1e-6));

  // ---- the record rows are numbers --------------------------------------------------------------
  const all = (S.data.odds.books || []).concat(S.data.odds.lines || []).concat(S.data.odds.alt || []);
  ok('every row for the ledger is a priced bet in a real market', P.rows.length > 0 && P.rows.every(r => /^Nerd: /.test(r.tile) && r.player && r.market && r.line != null && r.price > 1 && (r.side === 'over' || r.side === 'under')));
  ok('and its price is one a book in the odds file is showing', P.rows.every(r => all.some(o => o.market === r.market && +o.line === r.line && Math.abs((r.side === 'under' ? +o.under : +o.over) - r.price) < 1e-9)), '(' + P.rows.length + ' rows)');
  ok('a middle is recorded as both its legs', P.rows.filter(r => r.tile === 'Nerd: Middles').length === P.rows.filter(r => r.tile === 'Nerd: Middles (under)').length);

  // ---- a row can be used ------------------------------------------------------------------------
  const leg = main.querySelector('.nd-tile:not(.nd-lost *) .nd-leg') || main.querySelector('.nd-leg');
  const n0 = (V.cmbLegs || []).length; leg.click(); await t.wait(300);
  ok('tapping a price adds the leg to Check My Bet', (V.cmbLegs || []).length === n0 + 1);
  if (LAB.cmbClose) LAB.cmbClose(); V.cmbLegs = []; LAB.bkMode('nerd'); await t.wait(300);
  const nm = d.querySelector('.mk-main .nd-nm'), who = nm.querySelector('b').textContent; nm.click(); await t.wait(300);
  ok('tapping a name opens his profile', !!V.player && V.player.name === who);
  LAB.player(null); await t.wait(200);

  // ---- the live layout ---------------------------------------------------------------------------
  LAB.bkForce(false); V.nerd = true; LAB.focus('nba', best); await t.wait(500);
  const live = t.app().innerHTML;
  ok('the live layout still has its seven tiles as they were', /class="nerd-row"/.test(live) && !/class="nd-tile"/.test(live) && /Market EV|Line Value|Implied EV|LineOut|Middles/.test(live));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
