/* THE MULTI BUILDER VIEW, AND THE MODEL FIGURE ON LINES AWAY FROM A PLAYER'S MAIN LINE
 *
 *   node tests/build_view_test.js
 *
 * Audit of 12 Dec 2026. Three things are pinned here.
 *  1. The Multi builder is a view in the game's switch, beside Nerd mode, with its own address.
 *     It was a closed card at the foot of Research and absent from Markets.
 *  2. The calibration is fitted on a line near a player's average. Applied to every rung it pulled
 *     everything toward 50%: on 103,588 archived NBA rungs it said 37% where 12% happened and 59%
 *     where 96% did. It is now a shift worked out at his main line and carried along his ladder.
 *  3. The record cap anchored stars to the league's rate; it is anchored to the player's own record.
 * The live layout keeps its card.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, d = t.w.document, V = LAB.state.view;

  // ---- the old layout is untouched
  LAB.bkForce(false); await t.wait(300);
  ok('live layout: the build card is still a folded card on the game page', !!d.querySelector('#build-panel details.bld-card'));
  ok('live layout: no Multi builder button in a view switch', !d.querySelector('.mk-mode'));

  // ---- the view
  LAB.bkForce(true); LAB.bkMode('build'); await t.wait(500);
  const btns = [...d.querySelectorAll('.mk-mode button')].map(b => b.textContent + (b.classList.contains('on') ? '*' : ''));
  ok('the switch ends Nerd mode, Multi builder, and Multi builder is marked', btns.slice(-2).join('|') === 'Nerd mode|Multi builder*', btns.join('|'));
  const page = d.querySelector('#build-panel.bld-page');
  ok('the builder is drawn open, not inside a fold', !!page && !page.querySelector('details.bld-card'));
  ok('it sits in the same frame as the other views', !!d.querySelector('.mk-shell .mk-main #build-panel') && !!d.querySelector('.mk-shell .mk-right'));
  const tabs = [...d.querySelectorAll('#build-panel .bld-tab')].map(b => b.textContent);
  ok('its tools are tabs', tabs.length >= 3 && tabs.includes('Simulator'), tabs.join(', '));
  await t.wait(400);
  ok('the address says build', /\/build$/.test(t.w.location.hash.split('?')[0]), t.w.location.hash);
  LAB.bkMode('research'); await t.wait(500);
  ok('Research no longer ends on the build card', !d.querySelector('#build-panel'));
  LAB.buildOpen('sim'); await t.wait(500);
  ok('opening a tool from anywhere lands on the builder view with that tool up', V.bkMode === 'build' && (d.querySelector('#build-panel .bld-tab.on') || {}).textContent === 'Simulator');
  LAB.bkMode('nerd'); await t.wait(400);
  ok('Nerd mode does not carry the builder under it', !d.querySelector('#build-panel'));
  LAB.bkMode('build'); await t.wait(400);
  const tx = d.querySelector('.mk-main').textContent;
  ok('no "+EV" or "priced against" wording in the builder', !/\+EV|priced against|Against the price/.test(tx));

  // ---- Bet DNA is gone from the new layout
  LAB.bkMode('markets'); await t.wait(500);
  const fx = S.data.fixture || []; let pr = null;
  for (let i = 0; i < Math.min(fx.length, 12) && !pr; i++) {
    LAB.focus('nba', i); if (!V.focus) break;
    pr = LAB.bkProbe('nba', V.focus.g, 'points').rows.filter(x => x.ln && x.ln.over && x.ln.under)[0] || null;
  }
  if (!pr) console.log('  skip - no two-way NBA points line to open in Check My Bet');
  else {
    V.cmbLegs = []; LAB.bkLeg('nba', pr.name, 'points', Math.ceil(pr.ln.line)); await t.wait(400);
    if (!V.cmbOpen) { LAB.bkCheck(); await t.wait(600); }
    const cb = [...d.querySelectorAll('.cmb-modal button')].map(b => b.textContent.trim());
    ok('Check My Bet offers Deep dive and no Bet DNA', cb.includes('Deep dive') && !cb.some(x => /Bet DNA/.test(x)), cb.filter(x => !/\$/.test(x)).join(', '));
    LAB.cmbDeep(); await t.wait(900);
    const dm = d.querySelector('.dd-modal');
    ok('Deep Dive has no cover DNA tile and no Bet DNA button', !!dm && !/cover DNA|Bet DNA/i.test(dm.textContent));
    // Deep Dive audit, 12 Dec 2026
    const jump = [...dm.querySelectorAll('.dd-jump button')], secs = [...dm.querySelectorAll('.dd-sec[id^="dd-s"]')];
    ok('Deep Dive has a jump row with one button a section', jump.length >= 3 && jump.length === secs.length, jump.length + ' buttons, ' + secs.length + ' sections');
    const drv = [...dm.querySelectorAll('.dd-drv:not(.dd-drvh) .dd-dn')].map(e => e.textContent);
    ok('no yes/no column among "what moves this market"', drv.length > 0 && !drv.some(x => /^(Starter|Started|Won|At home)$/i.test(x)), drv.join(', '));
    ok('its columns are headed', !!dm.querySelector('.dd-drvh') && /against his season/.test(dm.querySelector('.dd-drvh').textContent));
    ok('no "tonight", "vig" or "my card" in the Deep Dive', !/tonight|\bvig\b|my card/i.test(dm.textContent));
    t.w.document.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: 'Escape' })); await t.wait(300);
    ok('Escape closes the Deep Dive and leaves Check My Bet open', !d.querySelector('.dd-modal') && !!d.querySelector('.cmb-modal'));
  }
  // ---- the model figure along a ladder
  const odds = S.data.odds || {}, rows = [].concat(odds.lines || [], odds.alt || []);
  const two = rows.filter(r => r && r.market === 'points' && r.over != null && r.under != null && S.idx.byName[r.player] && (S.idx.logsByName[r.player] || []).length >= 20);
  if (!two.length) { console.log('  skip - no two-way NBA points line on file'); }
  else {
    const by = {}; two.forEach(r => { const gap = Math.abs(r.over - r.under); if (!by[r.player] || gap < by[r.player].gap) by[r.player] = { gap, line: +r.line }; });
    let n = 0, same = 0, mono = 0, wide = 0, flatSpread = 0, atSpread = 0;
    Object.keys(by).slice(0, 25).forEach(name => {
      const main = by[name].line, M = LAB.calAtProbe('nba', name, 'points', main);
      if (!M || M.raw == null || M.main == null) return;
      n++;
      if (Math.abs(M.main - main) < 1e-9 && Math.abs(M.at - M.flat) < 1e-9) same++;
      const lo = LAB.calAtProbe('nba', name, 'points', Math.max(0.5, main - 10)), hi = LAB.calAtProbe('nba', name, 'points', main + 10);
      if (lo.at > M.at && M.at > hi.at) mono++;
      // the shift keeps the model's own spread; the flat fit shrank it
      if ((lo.at - hi.at) > (lo.flat - hi.flat)) wide++;
      flatSpread += lo.flat - hi.flat; atSpread += lo.at - hi.at;
    });
    ok('at his main line the figure is exactly the fitted calibration', n > 0 && same === n, same + ' of ' + n);
    ok('an easier line is more likely than his main line, a harder one less', mono === n, mono + ' of ' + n);
    ok('ten either side of his line is no longer squeezed toward 50%', wide === n && atSpread / n > 0.5, 'was ' + (flatSpread / n).toFixed(2) + ', is ' + (atSpread / n).toFixed(2));
    // the cap is anchored to his own record: a star's main line is not dragged toward the league's rate
    let stars = 0, held = 0;
    Object.keys(by).forEach(name => {
      const line = by[name].line, logs = S.idx.logsByName[name] || [];
      const vals = logs.map(r => r.points).filter(v => v != null);
      if (line < 20 || vals.length < 40) return;
      const own = vals.filter(v => v > line).length / vals.length;
      const season = logs.filter(r => String(r.Year || r.year) === String(Math.max(...logs.map(x => +(x.Year || x.year) || 0)))).map(r => r.points).filter(v => v != null);
      if (season.length < 10) return;
      stars++;
      const floor = (season.filter(v => v > line).length + 10 * own) / (season.length + 10) + 0.05;
      const c = LAB.capProbe('nba', name, 'points', line, 'over', 0.99);
      if (Math.abs(c - Math.min(0.99, floor)) < 0.011) held++;
    });
    if (!stars) console.log('  skip - no 20+ points main line with 40 games on file');
    else ok('the record cap is his own record, not the league\u2019s', held === stars, held + ' of ' + stars);
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
