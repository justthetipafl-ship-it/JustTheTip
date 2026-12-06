/* EXPORT (new layout, staging)
 *
 *   node tests/export_test.js
 *
 * "Copy table" must put on the clipboard exactly what the section shows. Each export is checked
 * cell by cell against the rows the section is drawn from, and against the raw game logs.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
(async () => {
  for (const [sport, mkt] of [['nba', 'points'], ['nfl', 'recYds']]) {
    console.log(sport.toUpperCase());
    const t = await boot(sport); await t.focus(0);
    const LAB = t.LAB, S = t.S, w = t.w; LAB.bkForce(true);
    const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === sport) || { games: [] }).games;
    let g = null, rows = [];
    for (const gm of live.slice(0, 10)) { const r = LAB.bkProbe(sport, gm.g, mkt).rows; if (r.filter(x => x.ln).length > rows.filter(x => x.ln).length) { rows = r; g = gm.g; } }
    if (!g) { console.log('  skip - no ' + mkt + ' lines on the next games'); continue; }
    const ou = rows.filter(x => x.ln);

    const ex = LAB.bkExportProbe('ou', sport, g, mkt), T = ex.table, H = T[0];
    const col = n => H.indexOf(n);
    ok('one row per player in the section, under a header', T.length === ou.length + 1 && H[0] === 'Player', ou.length + ' players, ' + H.length + ' columns');
    ok('every row has every column', T.every(r => r.length === H.length));
    let bad = [];
    ou.forEach((r, i) => {
      const x = T[i + 1];
      if (x[0] !== r.name) bad.push('order ' + r.name);
      if (x[col('Line')] !== r.ln.line) bad.push('line ' + r.name);
      if (r.ln.over && (x[col('Over')] !== +r.ln.over.price.toFixed(2) || x[col('Over book')] !== r.ln.over.book)) bad.push('over ' + r.name);
      if (r.ln.under && (x[col('Under')] !== +r.ln.under.price.toFixed(2) || x[col('Under book')] !== r.ln.under.book)) bad.push('under ' + r.name);
      if (x[col('Last 5 (oldest first)')] !== r.l5.join(' ')) bad.push('l5 ' + r.name);
      if (r.n10 && (x[col('L10 over')] !== r.over10 || x[col('L10 games')] !== r.n10)) bad.push('l10 ' + r.name);
      if (r.avg != null && x[col('Season avg')] !== +r.avg.toFixed(1)) bad.push('avg ' + r.name);
      if (r.overAll != null && x[col('Season over %')] !== +(r.overAll * 100).toFixed(1)) bad.push('season ' + r.name);
      if (r.vs && x[col('v opponent games')] !== r.vs.n) bad.push('vs ' + r.name);
      const e = r.ln.over ? LAB.bkEvProbe(sport, r.name, mkt, r.ln.line, 'over', r.ln.over.price).ev : null;
      if ((e ? +(e.ev * 100).toFixed(1) : '') !== x[col('Over EV %')]) bad.push('ev ' + r.name);
    });
    ok('every cell is the number on the row', bad.length === 0, bad.slice(0, 4).join('; '));
    const lines = ex.tsv.split('\n');
    ok('it is tab-separated text, one line a row, no stray tabs or line breaks', lines.length === T.length && lines.every(l => l.split('\t').length === H.length));

    const lad = LAB.bkExportProbe('lad', sport, g, mkt).table;
    const withRung = rows.filter(r => Object.keys(r.rung).length);
    ok('the ladder export has a price, a book and a last-10 count for each rung shown', lad.length >= 1 && (lad[0].length - 3) % 3 === 0 && lad.every(r => r.length === lad[0].length), (lad[0].length - 3) / 3 + ' rungs, ' + (lad.length - 1) + ' players');
    {
      let badL = [];
      for (let c = 3; c < lad[0].length; c += 3) {
        const N = parseInt(lad[0][c], 10);
        lad.slice(1).forEach(x => {
          const r = rows.find(y => y.name === x[0]), od = r && r.rung[N];
          if ((od ? +od.price.toFixed(2) : '') !== x[c] || (od ? od.book || '' : '') !== x[c + 1]) badL.push(x[0] + ' ' + N + '+');
        });
      }
      ok('every ladder price and book is the one on the page', badL.length === 0, badL.slice(0, 3).join('; '));
    }

    // a player's log against the raw game logs
    const who = ou.find(r => r.vals.length >= 5) || ou[0];
    const log = LAB.bkExportProbe('log', sport, null, mkt, who.name).table;
    ok('the log export has a row for every game he has in this market, newest first', log.length - 1 === who.vals.length && log.slice(1).every((x, i) => x[4] === who.vals[i]), (log.length - 1) + ' games for ' + who.name);
    ok('and names the opponent in each', log.slice(1, 11).every(x => String(x[3]).length > 0));

    // the button: on the page, copies the same text, and says so
    LAB.focus(sport, S.data.fixture.indexOf(g));
    const tabs = [...new Set((t.app().innerHTML.match(/LAB\.bkTab\('([^']+)'\)/g) || []).map(x => /'([^']+)'/.exec(x)[1]))];
    let btn = null;
    for (const tab of tabs) { LAB.bkTab(tab); btn = [...w.document.querySelectorAll('.mk-copy')].find(b => b.getAttribute('onclick').indexOf("'ou','" + sport + "','" + mkt + "'") > 0); if (btn) break; }
    ok('each section has a Copy table button', !!btn && btn.textContent === 'Copy table');
    let wrote = null;
    Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: s => { wrote = s; return Promise.resolve(); } }, configurable: true });
    btn.click(); await t.wait(30);
    ok('pressing it puts that exact table on the clipboard', wrote === ex.tsv);
    ok('and says how many rows were copied', /^Copied \d+ rows? — paste into a sheet$/.test(btn.textContent) && btn.textContent.indexOf('Copied ' + ou.length + ' ') === 0, btn.textContent);
    Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true });
    w.document.execCommand = () => false;
    btn.textContent = 'Copy table'; btn.click(); await t.wait(30);
    ok('if the browser refuses, it says so rather than claiming it copied', btn.textContent === 'Could not copy on this browser', btn.textContent);
  }
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
