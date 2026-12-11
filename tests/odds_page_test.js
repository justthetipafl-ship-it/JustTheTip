/* THE ODDS PAGE (bookmaker layout, staging)
 *
 *   node tests/odds_page_test.js
 *
 * Audited 12 Dec 2026: the heading claimed an order the list was not in, no price could be
 * tapped, a third of the games offered had nothing posted, and the columns were unexplained.
 * Every figure on a row is re-derived here from the odds file.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, d = t.w.document, V = LAB.state.view, odds = S.data.odds;
  LAB.bkForce(true);
  LAB.routeGo('#/odds/nba/points'); await t.wait(500);
  for (let i = 0; i < 40 && S.t2 !== 'ready'; i++) await t.wait(250);
  await t.wait(300);
  const main = () => d.querySelector('.mk-odds');
  const rowsEl = () => [...main().querySelectorAll('.od-list > .od-row.odn')].filter(r => !r.classList.contains('alt-row'));
  let P = LAB.odPageProbe('nba');
  if (!P.total) { console.log('  skip - no NBA points prices posted right now'); process.exit(0); }

  // ---- the heading says the order the list is in -------------------------------------------------
  const sub = () => d.getElementById('odSub').textContent;
  ok('the heading counts the players and names the order', sub() === P.total + ' player' + (P.total === 1 ? '' : 's') + ', highest line first', '(' + sub() + ')');
  ok('and the list is in that order', P.rows.every((r, i) => !i || P.rows[i - 1].line >= r.line));
  ok('nothing claims "best price first" any more', !/best price first/.test(main().textContent));

  // ---- a row, against the odds file --------------------------------------------------------------
  const all = (odds.books || []).concat(odds.lines || []).concat(odds.alt || []);
  const r0 = P.rows.find(r => r.books >= 2) || P.rows[0];
  const same = all.filter(o => o.player === r0.player && o.market === 'points' && +o.line === r0.line && o.over != null);
  const byBook = {}; same.forEach(o => { const b = o.book || '—'; if (!byBook[b] || o.over > byBook[b]) byBook[b] = +o.over; });
  const prices = Object.values(byBook).sort((a, b) => b - a);
  ok('the over shown is the best over any book has at that line', Math.abs(prices[0] - r0.over) < 1e-9, '(' + r0.player + ' ' + r0.line + ' @ ' + r0.over + ')');
  ok('"Clear by" is the best price less the next book\'s', prices.length < 2 ? r0.gap == null : Math.abs(r0.gap - Math.round((prices[0] - prices[1]) * 100) / 100) < 1e-9, '(' + r0.gap + ' over ' + (prices.length - 1) + ' other books)');
  const el0 = rowsEl().find(r => r.querySelector('.od-nm b').textContent === r0.player);
  ok('the row says which book and how far clear', !!el0 && el0.querySelector('.od-bk b').textContent === r0.book && /above \d+ other|level with \d+ other|only book/.test(el0.querySelector('.od-bk i').textContent));
  ok('his average is beside the line', r0.avg == null || el0.querySelector('.od-avg').textContent === (r0.avg < 3 ? r0.avg.toFixed(2) : r0.avg.toFixed(1)));
  ok('and the game he is in is under his name', /\b(v|at)\b/.test(el0.querySelector('.od-tm').textContent), '(' + el0.querySelector('.od-tm').textContent + ')');

  // ---- prices can be tapped ----------------------------------------------------------------------
  const before = (V.cmbLegs || []).length;
  el0.querySelector('button.od-o').click(); await t.wait(300);
  let legs = V.cmbLegs || [];
  ok('tapping the over adds that leg to Check My Bet', legs.length === before + 1 && JSON.stringify(legs[legs.length - 1]).includes(r0.player.split(' ').pop()), '(' + JSON.stringify(legs.map(l => [l.p && l.p.name, l.mkt, l.line, l.side])).slice(0, 160) + ')');
  const withUnder = rowsEl().find(r => r.querySelector('button.od-u'));
  if (withUnder) {
    const n0 = (V.cmbLegs || []).length; withUnder.querySelector('button.od-u').click(); await t.wait(300);
    legs = V.cmbLegs || [];
    ok('tapping the under adds an under', legs.length === n0 + 1 && /under/i.test(JSON.stringify(legs[legs.length - 1])));
  }
  if (LAB.cmbClose) LAB.cmbClose();
  V.cmbLegs = []; LAB.routeGo('#/odds/nba/points'); await t.wait(300);

  // ---- only games with something posted ----------------------------------------------------------
  const pt = S.idx.playerTeam || {}, priced = new Set(all.filter(o => o.over != null).map(o => pt[o.player]).filter(Boolean));
  ok('every game offered has a priced player in it', P.games.length > 0 && P.games.every(id => id.split('|').some(tm => priced.has(tm))), '(' + P.games.length + ' of ' + P.allGames.length + ' games in the window)');
  ok('and a team is not offered under two fixtures', (() => { const seen = {}; let dup = false; P.games.forEach(id => id.split('|').forEach(tm => { if (priced.has(tm)) { if (seen[tm]) dup = true; seen[tm] = 1; } })); return !dup; })());
  let empties = 0;
  for (const id of P.games) { LAB.match('nba', id); if (!LAB.odPageProbe('nba').total) empties++; }
  LAB.match('nba', ''); await t.wait(200);
  ok('no game on the list opens an empty page', empties === 0, '(' + empties + ' empty)');
  ok('market names are words', [...d.querySelectorAll('.mk-left .mk-g')].every(b => !/^[a-z]+[A-Z]/.test(b.textContent)));

  // ---- the columns are named and explained -------------------------------------------------------
  const heads = [...main().querySelectorAll('.od-hd.odn .od-sort')].map(b => b.textContent.replace(/[▾▴]/g, '').trim());
  ok('the hit-rate columns are named in words', ['Last 5', 'Last 10', 'Season'].every(h => heads.includes(h)), '(' + heads.join(' | ') + ')');
  ok('and a key says what they are', /how often he has cleared that line/.test(main().textContent));
  ok('the column the list is sorted on is marked', main().querySelectorAll('.od-hd.odn .od-sort.on').length === 1 && /Line/.test(main().querySelector('.od-hd.odn .od-sort.on').textContent));

  // ---- sort, and the address ---------------------------------------------------------------------
  LAB.odSort('nba', 'gap'); await t.wait(300); P = LAB.odPageProbe('nba');
  const gaps = P.rows.map(r => r.gap).filter(g => g != null);
  const firstNull = P.rows.findIndex(r => r.gap == null);
  ok('sorting on Best at puts the biggest gap first, and rows with one book last', gaps.length > 1 && gaps.every((g, i) => !i || gaps[i - 1] >= g) && (firstNull < 0 || P.rows.slice(firstNull).every(r => r.gap == null)), '(' + gaps.slice(0, 4).join(', ') + ')');
  ok('the heading follows the sort', /clear by, highest first/.test(sub()), '(' + sub() + ')');
  ok('and the address carries it', /[?&]sort=gap\.d/.test(t.w.location.hash), t.w.location.hash);
  delete V.odSort.nba; LAB.routeGo('#/odds/nba/points?sort=l5.d'); await t.wait(300);
  ok('a link with a sort opens sorted', V.odSort.nba && V.odSort.nba.col === 'l5' && V.odSort.nba.dir === -1);
  delete V.odSort.nba; LAB.routeGo('#/odds/nba/points'); await t.wait(300);

  // ---- show more ---------------------------------------------------------------------------------
  P = LAB.odPageProbe('nba');
  if (P.total > 60) {
    ok('the first 60 are drawn, with a button for the rest', rowsEl().length === 60 && /Show \d+ more \(\d+ left\)/.test(main().querySelector('.od-moreb').textContent));
    main().querySelector('.od-moreb').click(); await t.wait(300);
    ok('which draws them', rowsEl().length === Math.min(P.total, 120));
  } else ok('all ' + P.total + ' rows are drawn', rowsEl().length === P.total);

  // ---- find a player -----------------------------------------------------------------------------
  const pick = P.rows[Math.min(3, P.rows.length - 1)].player, frag = pick.split(' ').pop().toLowerCase();
  LAB.odQ('nba', frag); await t.wait(200);
  ok('the box narrows the list to matching players', rowsEl().length >= 1 && rowsEl().every(r => (r.querySelector('.od-nm b').textContent + ' ' + r.querySelector('.od-tm').textContent).toLowerCase().includes(frag)), '("' + frag + '" → ' + rowsEl().length + ')');
  LAB.odQ('nba', 'zzzz'); await t.wait(200);
  ok('and says so when nobody matches', /matches/.test(main().querySelector('.od-list').textContent) && rowsEl().length === 0);
  LAB.odQ('nba', ''); await t.wait(200);

  // ---- one ladder at a time, near his line -------------------------------------------------------
  const ladEl = rowsEl().find(r => r.querySelector('button.od-x'));
  if (ladEl) {
    const who = ladEl.querySelector('.od-nm b').textContent, line = +ladEl.querySelector('.od-ln').textContent;
    ok('no ladder is in the page until one is opened', main().querySelectorAll('.odn-lad').length === 0);
    ladEl.querySelector('button.od-x').click(); await t.wait(300);
    const lad = main().querySelector('.odn-lad'), rungs = [...lad.querySelectorAll('.od-row')].map(r => parseInt(r.querySelector('.alt-nm').textContent, 10));
    const allR = [...new Set((odds.alt || []).filter(o => o.player === who && o.market === 'points' && o.over != null).map(o => +o.line))].length;
    ok('a ladder opens on at most nine lines around his own', rungs.length <= 9 && rungs.length >= 2 && (allR <= 9 || rungs.some(n => Math.abs(n - line) <= 1.5)), '(' + who + ' ' + line + ': ' + rungs.join(', ') + ' of ' + allR + ')');
    if (allR > 9) {
      lad.querySelector('.odn-allr').click(); await t.wait(300);
      ok('and the rest are one tap away', main().querySelectorAll('.odn-lad .od-row').length === allR);
      LAB.odAll();
    }
    ok('a ladder price can be tapped too', !!main().querySelector('.odn-lad button.od-o'));
  }

  // ---- the live layout is untouched ---------------------------------------------------------------
  LAB.bkForce(false); await t.wait(300);
  ok('the live Odds page is the old table', !d.querySelector('.od-row.odn') && d.querySelectorAll('.od-row').length > 0);

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
