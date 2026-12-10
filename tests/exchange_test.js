/* THE EXCHANGE YARDSTICK (new layout, staging)
 *
 *   node tests/exchange_test.js
 *
 * A price marked "E" claims it pays more than an exchange will pay on the other side, with a
 * stated amount of money resting there. The arithmetic is checked by hand, and so are the three
 * rules that keep it honest: it is ignored under $100 of depth, it is solid green only from
 * $500, and the exchange is never shown as a book whose price a reader could take.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
const near = (a, b) => Math.abs(a - b) < 1e-9;
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, w = t.w; LAB.bkForce(true);
  const all = S.data.oddsAll || S.data.odds;
  const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === 'nba') || { games: [] }).games;
  let g = null, r = null;
  for (const gm of live.slice(0, 10)) { const x = LAB.bkProbe('nba', gm.g, 'points').rows.find(y => y.ln && y.ln.over && y.ln.under); if (x) { g = gm.g; r = x; break; } }
  if (!r) { console.log('  skip - no two-way NBA points line on the next games'); process.exit(0); }
  const who = LAB.bkEvProbe('nba', r.name, 'points', r.ln.line, 'over', 2).who, b = r.ln.over.price, bu = r.ln.under.price;
  const keepRef = all.ref;
  const set = (ex, ref) => { all.ex = { bookNames: ['Novig'], lines: ex }; all.ref = ref === undefined ? { lines: [] } : ref; S.idx.bk = {}; };
  const row = (o, u, ol, ul) => ({ player: who, market: 'points', line: r.ln.line, book: 'Novig', over: o, under: u, overLiq: ol, underLiq: ul });

  console.log('THE ARITHMETIC');
  /* 9 Dec 2026: the exchange figure is a floor, and is the yardstick only when it clears +2%.
     These checks used the book's own price, which on live data usually does not clear it - so
     they asked for "E" and were handed the local average. They now use prices that do clear it
     (PO for an over, PU for an under), and the fall-back is tested in its own right below. */
  const PO = 2.10, PU = 2.40;
  set([row(1.80, 2.17, 300, 420)]);
  let e = LAB.bkEvProbe('nba', r.name, 'points', r.ln.line, 'over', PO).ev;
  ok('an over is measured against the exchange\'s under', e && e.src === 'E' && near(e.p, 1 - 1 / 2.17) && near(e.fair, 1 / (1 - 1 / 2.17)) && near(e.ev, PO * (1 - 1 / 2.17) - 1), 'fair ' + (e ? e.fair.toFixed(3) : '-') + ', ' + (e ? (e.ev * 100).toFixed(1) : '-') + '% at ' + b);
  ok('with the money resting on that under as its depth', e && e.depth === 420 && e.by === 'Novig');
  e = LAB.bkEvProbe('nba', r.name, 'points', r.ln.line, 'under', PU).ev;
  ok('an under is measured against the exchange\'s over, and its depth', e && e.src === 'E' && near(e.ev, PU * (1 - 1 / 1.80) - 1) && e.depth === 300);
  e = LAB.bkEvProbe('nba', r.name, 'points', r.ln.line, 'over', 1 / (1 - 1 / 2.17)).ev;
  ok('a price exactly at the exchange-implied fair price is not marked up by the exchange', !e || e.src !== 'E' || Math.abs(e.ev) < 1e-9, e ? e.src + ' ' + (e.ev * 100).toFixed(1) + '%' : 'no yardstick');
  e = LAB.bkEvProbe('nba', r.name, 'points', r.ln.line, 'over', 1.20).ev;
  ok('9 Dec: a floor far below zero is never shown as the value; the local average is used if there is one, else the floor stands alone',
     !e || (e.src === 'M' && e.ex && e.ex.src === 'E' && e.ex.ev < 0) || (e.src === 'E' && e.ev < 0), e ? e.src + ' ' + (e.ev * 100).toFixed(1) + '%' : 'no yardstick');

  console.log('DEPTH');
  set([row(1.80, 2.17, 300, 99)]);
  e = LAB.bkEvProbe('nba', r.name, 'points', r.ln.line, 'over', b).ev;
  ok('under $100 resting the exchange is not used at all', !e || e.src !== 'E', e ? 'falls back to ' + e.src : 'no yardstick');
  e = LAB.bkEvProbe('nba', r.name, 'points', r.ln.line, 'under', PU).ev;
  ok('each side is judged on its own depth', e && e.src === 'E' && e.depth === 300);

  console.log('ORDER OF YARDSTICKS');
  set([row(1.80, 2.60, 300, 700)], { lines: [{ player: who, market: 'points', line: r.ln.line, over: 1.95, under: 1.93, book: 'Pinnacle' }] });
  e = LAB.bkEvProbe('nba', r.name, 'points', r.ln.line, 'over', b).ev;
  const pf = (1 / 1.95) / (1 / 1.95 + 1 / 1.93);
  ok('Pinnacle is the yardstick where it has the line', e.src === 'P' && near(e.ev, b * pf - 1));
  ok('and the exchange reading rides along with it', e.ex && e.ex.src === 'E' && near(e.ex.ev, b * (1 - 1 / 2.60) - 1) && e.ex.depth === 700);

  console.log('ON THE PAGE');
  const draw = () => { LAB.focus('nba', S.data.fixture.indexOf(g)); LAB.bkTab('points'); return t.app().innerHTML; };
  const btnFor = html => { const i = html.indexOf('>' + r.name + '<'); const seg = html.slice(i, html.indexOf('class="mk-row', i + 10) > 0 ? html.indexOf('class="mk-row', i + 10) : i + 6000); return (seg.match(/<button type="button" class="mk-p[^"]*"[\s\S]*?<\/button>/g) || [])[0] || ''; };
  // the over at b against an exchange under of 2.60: (1 - 1/2.6) = 61.5%, so any b above 1.63 is green
  set([row(1.60, 2.60, 300, 200)]);
  let btn = btnFor(draw()), evPct = ((b * (1 - 1 / 2.60) - 1) * 100).toFixed(1);
  ok('the price shows its figure and the letter E', btn.indexOf('+' + evPct + '% E') > 0, btn.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  ok('and says in words what it was measured against and how much was resting', /the other side on Novig, \$200 resting/.test(btn));
  ok('with $200 resting it is green but never solid green', / ev1"/.test(btn) && !/ ev2"/.test(btn));
  set([row(1.60, 2.60, 300, 600)]);
  btn = btnFor(draw());
  ok('with $600 resting and 5% or more it is solid green', +evPct >= 5 ? / ev2"/.test(btn) : / ev1"/.test(btn), evPct + '%');
  const html = t.app().innerHTML;
  ok('the exchange is never named as the book on a price', !/<em>\s*Novig/i.test(html));
  ok('the section explains E and its two depth rules', /E = against what an exchange \(Novig\) will pay on the other side/.test(html) && /\$100/.test(html) && /\$500/.test(html));
  LAB.bkOpen('points|ou|' + r.name); LAB.bkX('books');
  const x = (w.document.querySelector('.mk-x') || { textContent: '' }).textContent;
  ok('Every book lists the exchange apart, with its depth, as not a book you can use', /Novig · exchange, not a book you can use here/.test(x) && /\$300 resting/.test(x) && /\$600 resting/.test(x));
  const tsv = LAB.bkExportProbe('ou', 'nba', g, 'points').table.find(z => z[0] === r.name);
  ok('the export names the exchange and the depth as the yardstick', /the other side on Novig, \$600 resting/.test(tsv[tsv.length - 1]));

  // the exchange must not leak into the prices a reader can take
  ok('no exchange row among the prices or the book list', (all.lines || []).concat(all.alt || []).every(z => z.book !== 'Novig') && (all.bookNames || []).indexOf('Novig') < 0);

  all.ex = undefined; all.ref = keepRef; S.idx.bk = {};
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
