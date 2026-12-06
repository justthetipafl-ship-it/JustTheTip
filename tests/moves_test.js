/* SINCE IT OPENED (new layout, staging)
 *
 *   node tests/moves_test.js
 *
 * A mark on a price, "was 22.5" by a line and the Line moves list all claim something about the
 * first price a book showed today. Each is recomputed here from the two raw files (odds.json and
 * odds_open.json) and compared with what the page says - and when the opening file is from a
 * different day than the prices, the page must say nothing at all.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
(async () => {
  for (const sport of ['nba', 'nfl']) {
    console.log(sport.toUpperCase());
    const t = await boot(sport); await t.focus(0);
    const LAB = t.LAB, S = t.S; LAB.bkForce(true);
    const od = S.data.odds, op = S.data.oddsOpen;
    if (!op || !op.opened) { console.log('  skip - no opening file'); continue; }
    const sameDay = String(od.updated).slice(0, 10) === op.day;
    const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === sport) || { games: [] }).games;
    const games = live.slice(0, 6).map(x => x.g);

    // by hand: every two-way row on these games' players against that book's opening price
    const team = {}; (S.data.players || []).forEach(p => { team[p.name] = p.team; });
    const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    let total = 0, bad = [], shown = 0;
    for (const g of games) {
      const got = LAB.bkMovesProbe(sport, g);
      if (!sameDay) { if (got.moves.length || got.html) bad.push('moves shown from another day'); continue; }
      const want = [];
      (od.lines || []).forEach(r => {
        const tm = team[r.player]; if (!tm || (norm(tm) !== norm(g.home) && norm(tm) !== norm(g.away))) return;
        const o = op.opened[r.player + '|' + r.market + '|' + r.line + '|' + r.book]; if (!o) return;
        [['over', o.o], ['under', o.u]].forEach(([side, was]) => {
          const now = r[side]; if (!(was > 1) || !(now > 1)) return;
          const pct = (now - was) / was * 100;
          if (Math.abs(pct) >= 4) want.push([r.player, r.market, r.line, side, r.book, was, now].join('|'));
        });
      });
      const have = got.moves.map(m => [m.name, m.mkt, m.line, m.side, m.book, m.was, m.now].join('|'));
      const ws = new Set(want), hs = new Set(have);
      [...ws].filter(x => !hs.has(x)).slice(0, 2).forEach(x => bad.push('missing ' + x));
      [...hs].filter(x => !ws.has(x)).slice(0, 2).forEach(x => bad.push('extra ' + x));
      total += have.length;
      if (!got.moves.every((m, i) => !i || Math.abs(got.moves[i - 1].pct) >= Math.abs(m.pct))) bad.push('not biggest first');
      shown += (got.html.match(/class="mk-mvr"/g) || []).length;
    }
    if (!sameDay) {
      ok('the opening file is from another day, so the page claims no moves at all', bad.length === 0, op.day + ' v ' + String(od.updated).slice(0, 10));
      continue;
    }
    ok('every move listed is a real one, none is missed, biggest first', bad.length === 0, total + ' moves on ' + games.length + ' games' + (bad.length ? ' — ' + bad.slice(0, 3).join('; ') : ''));
    ok('the list shows at most 15 a game', shown <= 15 * games.length && (total === 0 || shown > 0), shown + ' rows drawn');

    // marks and opening lines on the rows
    let marks = 0, badMark = [], lines = 0, badLine = [];
    for (const g of games) {
      LAB.focus(sport, (S.data.fixture || []).indexOf(g));
      const tabs = [...new Set((t.app().innerHTML.match(/LAB\.bkTab\('([^']+)'\)/g) || []).map(x => /'([^']+)'/.exec(x)[1]))];
      for (const tab of tabs) {
        LAB.bkTab(tab); const html = t.app().innerHTML;
        (html.match(/<button type="button" class="mk-p[^"]*" title="[^"]*"[\s\S]*?<\/button>/g) || []).forEach(b => {
          const has = /class="mk-mv (dn|up)"/.exec(b), tip = /opened (\d+\.\d\d), (shorter|longer) by (\d+)%/.exec(b);
          if (!!has !== !!tip) { badMark.push('mark and tooltip disagree'); return; }
          if (!has) return;
          marks++;
          const now = +/>(\d+\.\d\d)</.exec(b)[1], was = +tip[1], pct = (now - was) / was * 100;
          if ((pct < 0) !== (has[1] === 'dn') || Math.abs(pct) < 3.95 || Math.round(Math.abs(pct)) !== +tip[3]) badMark.push(now + ' v ' + was + ' marked ' + has[1] + ' ' + tip[3] + '%');
        });
        (html.match(/<div class="mk-ln">[\d.]+<small[^>]*>was [\d.]+<\/small>/g) || []).forEach(x => {
          lines++; const m = /mk-ln">([\d.]+)<small[^>]*>was ([\d.]+)/.exec(x); if (+m[1] === +m[2]) badLine.push(x);
        });
      }
    }
    ok('a mark on a price agrees with its opening price and its size', badMark.length === 0, marks + ' marks' + (badMark.length ? ' — ' + badMark.slice(0, 3).join('; ') : ''));
    ok('"was" appears only where the opening line differs', badLine.length === 0, lines + ' lines moved');

    // a stale opening file must silence everything
    const day = op.day; op.day = '2020-01-01'; S.idx.bk = {};
    const g0 = games[0], quiet = LAB.bkMovesProbe(sport, g0);
    LAB.focus(sport, (S.data.fixture || []).indexOf(g0)); LAB.bkTab('game');
    const h = t.app().innerHTML;
    ok('with the opening file from another day nothing is claimed', !quiet.ok && quiet.moves.length === 0 && quiet.html === '' && !/class="mk-mv /.test(h) && !/Line moves/.test(h));
    op.day = day; S.idx.bk = {};
  }
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
