/* WHAT A PRICE IS WORTH (new layout, staging)
 *
 *   node tests/ev_test.js
 *
 * A green price on the markets page claims the price pays more than the market's own fair price.
 * This recomputes every one of those claims from the raw odds file, by hand, and checks the page
 * agrees: the fair price (Pinnacle with its margin removed, else the average of three or more
 * local books), the expected value, which yardstick was used, and that the reference book never
 * appears as a price anyone could take.
 */
const fs = require('fs'), path = require('path');
const { boot, ROOT } = require('./harness');

let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
const fair = (o, u) => (1 / o) / (1 / o + 1 / u);
const near = (a, b) => Math.abs(a - b) < 1e-9;

(async () => {
  for (const sport of ['nfl', 'nba']) {
    console.log(sport.toUpperCase());
    const t = await boot(sport);
    await t.focus(0);
    const LAB = t.LAB, S = t.S;
    LAB.bkForce(true);
    const all = S.data.oddsAll || S.data.odds;
    // a sport with nothing posted (NBA on a blank night) has no odds file to check; that is a skip,
    // not a crash - the daily live run died here on 9 Dec 2026
    if (!all) { console.log('  skip - no odds posted for ' + sport.toUpperCase() + ' right now'); continue; }
    const refRows = (all.ref && all.ref.lines) || [];
    const refNames = new Set(((all.ref && all.ref.bookNames) || []).map(x => String(x).toLowerCase()).concat(['pinnacle']));

    // 1. the reference book is nowhere a reader could take a price from
    const takeable = (all.lines || []).concat(all.alt || [], all.books || []);
    ok('no reference-book row among the prices a reader can take', takeable.every(r => !refNames.has(String(r.book || '').toLowerCase())), takeable.length + ' rows');
    ok('nor in the list of books', (all.bookNames || []).every(b => !refNames.has(String(b).toLowerCase())));

    // 2. by hand, from the rows the page holds
    const REF = {}, MK = {};
    refRows.forEach(r => { if (r.over > 1 && r.under > 1) REF[r.player + '|' + r.market + '|' + r.line] = fair(+r.over, +r.under); });
    (all.lines || []).forEach(r => {
      if (!(r.over > 1) || !(r.under > 1) || r.line == null) return;
      const k = r.player + '|' + r.market + '|' + r.line, e = MK[k] || (MK[k] = { seen: new Set(), sum: 0 });
      if (e.seen.has(r.book)) return; e.seen.add(r.book); e.sum += fair(+r.over, +r.under);
    });
    // the exchange (9 Dec 2026): the OTHER side's price gives a floor, read only with $100 resting,
    // and used as the yardstick only when the floor clears +2%; else the local average, else the floor
    const EX = {};
    ((all.ex && all.ex.lines) || []).forEach(r => { if (r.over > 1 && r.under > 1) EX[r.player + '|' + r.market + '|' + r.line] = r; });
    const floorOf = (k, side, price) => {
      const e = EX[k]; if (!e) return null;
      const opp = side === 'under' ? +e.over : +e.under, depth = side === 'under' ? +e.overLiq : +e.underLiq;
      return opp > 1 && depth >= 100 ? { p: 1 - 1 / opp, ev: price * (1 - 1 / opp) - 1 } : null;
    };
    const wantFor = (k, side, price) => {
      if (REF[k] != null) return { p: side === 'under' ? 1 - REF[k] : REF[k], src: 'P' };
      const x = floorOf(k, side, price), m = MK[k], mk = m && m.seen.size >= 3 ? m.sum / m.seen.size : null;
      if (x && x.ev >= 0.02) return { p: x.p, src: 'E' };
      if (mk != null) return { p: side === 'under' ? 1 - mk : mk, src: 'M' };
      return x ? { p: x.p, src: 'E' } : null;
    };
    console.log('       ' + Object.keys(REF).length + ' lines priced by the reference book, ' + Object.values(MK).filter(e => e.seen.size >= 3).length + ' by three or more local books');

    // 3. every over/under row on the busiest games
    const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === sport) || { games: [] }).games;
    const mkts = [...new Set((all.lines || []).map(r => r.market))];
    let checked = 0, bad = [], srcP = 0, srcM = 0, srcE = 0, none = 0, green = 0, strong = 0, wrongSrc = [];
    for (const gm of live.slice(0, 6)) for (const mkt of mkts) {
      let rows = []; try { rows = LAB.bkProbe(sport, gm.g, mkt).rows; } catch (e) { continue; }
      for (const r of rows.filter(x => x.ln)) for (const side of ['over', 'under']) {
        const od = r.ln[side]; if (!od || !(od.price > 1)) continue;
        const got = LAB.bkEvProbe(sport, r.name, mkt, r.ln.line, side, od.price);
        const k = got.who + '|' + mkt + '|' + r.ln.line;
        const want = wantFor(k, side, od.price);
        checked++;
        if (!want) { none++; if (got.ev) bad.push(k + ' has an EV with no yardstick'); continue; }
        if (!got.ev) { bad.push(k + ' has a yardstick and no EV'); continue; }
        const p = want.p;
        if (got.ev.src !== want.src) wrongSrc.push(k);
        if (!near(got.ev.ev, od.price * p - 1) || !near(got.ev.fair, 1 / p)) bad.push(k + ' ' + side + ': page ' + got.ev.ev + ' hand ' + (od.price * p - 1));
        want.src === 'P' ? srcP++ : want.src === 'E' ? srcE++ : srcM++;
        if (got.ev.ev >= 0.02) green++; if (got.ev.ev >= 0.05) strong++;
      }
    }
    if (!checked) { console.log('  skip - no over/under prices on the next games'); continue; }
    ok('every expected-value figure matches the sum done by hand', bad.length === 0, checked + ' prices checked' + (bad.length ? ' — ' + bad.slice(0, 3).join('; ') : ''));
    ok('the yardstick named is the one used: Pinnacle, else an exchange floor that clears +2%, else the local average', wrongSrc.length === 0, srcP + ' against Pinnacle, ' + srcE + ' against the exchange, ' + srcM + ' against the local average, ' + none + ' with no yardstick');
    ok('most prices are not green', green < checked / 2, green + ' of ' + checked + ' at +2% or better, ' + strong + ' at +5% or better');

    // 3b. the ladder: a rung N+ is the over on N - 0.5, and is measured against that exact line only
    {
      let n = 0, badR = [], withEv = 0;
      for (const gm of live.slice(0, 6)) for (const mkt of mkts) {
        let rows = []; try { rows = LAB.bkProbe(sport, gm.g, mkt).rows; } catch (e) { continue; }
        for (const r of rows) for (const N of Object.keys(r.rung)) {
          const od = r.rung[N]; if (!od || !(od.price > 1)) continue;
          const got = LAB.bkEvProbe(sport, r.name, mkt, +N - 0.5, 'over', od.price);
          const k = got.who + '|' + mkt + '|' + (+N - 0.5);
          const wr = wantFor(k, 'over', od.price), p = wr ? wr.p : null;
          n++;
          if (p == null ? !!got.ev : (!got.ev || !near(got.ev.ev, od.price * p - 1))) badR.push(k);
          if (p != null) withEv++;
        }
      }
      ok('a ladder rung is measured against the over on its own line, or not at all', badR.length === 0, withEv + ' of ' + n + ' rungs have a yardstick' + (badR.length ? ' — ' + badR.slice(0, 3).join('; ') : ''));
    }

    // 4. the two sides of one line at the fair price are worth nothing, and cannot both be positive at one book
    const k0 = Object.keys(REF)[0] || Object.keys(MK).find(k => MK[k].seen.size >= 3);
    if (k0) {
      const [pl, mk, ln] = k0.split('|');
      const f = LAB.bkEvProbe(sport, pl, mk, +ln, 'over', 2).fair;
      const eo = LAB.bkEvProbe(sport, pl, mk, +ln, 'over', 1 / f.over).ev, eu = LAB.bkEvProbe(sport, pl, mk, +ln, 'under', 1 / (1 - f.over)).ev;
      ok('at exactly the fair price the expected value is zero, both ways', Math.abs(eo.ev) < 1e-9 && Math.abs(eu.ev) < 1e-9);
    }
    let both = 0;
    (all.lines || []).forEach(r => {
      if (!(r.over > 1) || !(r.under > 1)) return;
      const k = r.player + '|' + r.market + '|' + r.line, m = MK[k];
      const p = REF[k] != null ? REF[k] : (m && m.seen.size >= 3 ? m.sum / m.seen.size : null);
      if (p != null && r.over * p - 1 > 0 && r.under * (1 - p) - 1 > 0) both++;
    });
    ok('no single book is positive on both sides of a line', both === 0, String(both));

    // 5. on the page
    let html = '', g = null;
    for (const gm of live.slice(0, 6)) {
      LAB.focus(sport, (S.data.fixture || []).indexOf(gm.g));
      const tabs = [...new Set((t.app().innerHTML.match(/LAB\.bkTab\('([^']+)'\)/g) || []).map(x => /'([^']+)'/.exec(x)[1]))];
      for (const tab of tabs) {
        LAB.bkTab(tab); const h = t.app().innerHTML;
        if (/class="mk-ev"/.test(h)) { html = h; g = gm.g; break; }
      }
      if (html) break;
    }
    if (!html) { console.log('  skip - nothing on the next games is above its fair price right now'); continue; }
    const btns = html.match(/<button type="button" class="mk-p[^"]*"[\s\S]*?<\/button>/g) || [];
    const greens = btns.filter(b => /class="mk-p ev[12]"/.test(b));
    ok('a green price carries its figure and its yardstick in words, not colour alone', greens.length > 0 && greens.every(b => /<span class="mk-ev">\+\d+\.\d% [PEM]<\/span>/.test(b) && /fair price \d+\.\d\d \((Pinnacle, margin removed|average of \d+ books, margin removed|the other side on [A-Za-z]+, \$\d+ resting)\)/.test(b)), greens.length + ' green');
    ok('a price that is not green carries no figure', btns.filter(b => !/ ev[12]"/.test(b)).every(b => !/mk-ev/.test(b)));
    ok('green starts at +2% and solid green at +5%', greens.every(b => { const v = +/\+(\d+\.\d)%/.exec(b)[1]; return /ev2"/.test(b) ? v >= 5 : (v < 5.05 || /% E</.test(b)) && v >= 2; }));
    ok('the reference book is never named on a price', btns.every(b => !/<em>\s*Pinnacle/i.test(b)));
    ok('the section says what green means and what it does not', /pays more than the market’s own fair price/.test(html) && /does not predict the result/.test(html));
  }
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
