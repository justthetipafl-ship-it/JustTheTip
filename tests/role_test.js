/* ROLE JUST CHANGED (bookmaker layout, staging) - 13 Dec 2026
 *
 *   node tests/role_test.js
 *
 * An over signal on a player whose minutes, snaps or ice time had just moved returned about half
 * as well as the same signal on a settled player (NBA -11.0% against -4.9% over 1,308 and 2,984
 * settled rows). Every signal row for such a player says what moved; on Green Lights, Streakers,
 * Bunnies and Let's Climb an over on one is listed under its own heading and left out of the
 * count. The figure those tiles rank on is called "model v price", not an edge. The old layout is
 * untouched. The definition is shared with scripts/grade_signals.py and checked here by hand.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, d = t.w.document;
  LAB.bkForce(true); await t.wait(300);
  const key = r => String(r.Date).slice(0, 10);
  const names = Object.keys(S.idx.logsByName);
  // ---- the definition, worked by hand from the logs
  const byHand = (name) => {
    const h = (S.idx.logsByName[name] || []).filter(r => (+r.minutes || 0) > 0).slice().sort((a, b) => key(a) < key(b) ? -1 : 1);
    if (h.length < 8) return null;
    const rec = h.slice(-3), prev = h.slice(-13, -3), m = a => a.reduce((s, r) => s + +r.minutes, 0) / a.length;
    const m3 = m(rec), mp = m(prev), fl = [];
    if (m3 / mp >= 1.2 && m3 - mp >= 4) fl.push('up');
    if (m3 / mp <= 0.8 && mp - m3 >= 4) fl.push('down');
    const st = a => a.filter(r => +r.starter).length / a.length;
    if ('starter' in h[h.length - 1] && Math.abs(st(rec) - st(prev)) >= 0.6) fl.push('starter');
    const last = h[h.length - 1], team = new Set(S.data.gamelogs.filter(r => r.Team === last.Team && String(r.Year) === String(last.Year)).map(key));
    if ([...team].filter(k => k > key(last)).length >= 3) fl.push('back');
    return fl;
  };
  let agree = 0, checked = 0, flagged = [], stable = [];
  names.slice(0, 400).forEach(n => {
    const want = byHand(n), got = LAB.roleProbe('nba', n);
    if (want == null) { if (got == null) agree++; checked++; return; }
    checked++;
    if ((got ? got.flags.join() : '') === want.join()) agree++;
    (want.length ? flagged : stable).push(n);
  });
  ok('the page\'s mark matches the rule worked by hand for 400 players', agree === checked, agree + ' of ' + checked);
  ok('some players are marked and some are not', flagged.length > 0 && stable.length > 0, flagged.length + ' marked, ' + stable.length + ' settled');
  const up = names.map(n => [n, LAB.roleProbe('nba', n)]).find(x => x[1] && x[1].flags.includes('up'));
  if (up) ok('a minutes-up mark says the two figures in words', /^Minutes up: \d+ min over his last 3, \d+ min before/.test(up[1].text), up[1].text);

  // ---- what happens to a row
  const row = (name, side, big) => '<div class="gl-row"><div class="row-btns"><button class="dd-btn" data-d="'
    + JSON.stringify({ key: 'nba', name, mkt: 'points', line: 10.5, side, odds: 1.9, book: 'TAB', opp: '' }).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    + '"></button></div><div class="gl-nm"><b>' + name + '</b></div><div class="gl-right"><div class="gl-ev pos">+12%</div><div class="gl-evl">' + (big || 'EDGE') + '</div></div></div>';
  const F = flagged[0], T = stable[0];
  let R = LAB.roleRowsProbe('Streakers', [row(T, 'over'), row(F, 'over')]);
  ok('Streakers: the settled player stays in the count, the other is held', R.keep.length === 1 && R.held.length === 1 && R.keep[0].includes(T) && R.held[0].includes(F));
  ok('the held row says what moved, inside the row', /<div class="role-note" data-role="[a-z ]+">[^<]+<\/div><\/div>$/.test(R.held[0]), R.held[0].slice(-160));
  ok('a settled player\'s row carries no note', !/role-note/.test(R.keep[0]));
  R = LAB.roleRowsProbe('Streakers', [row(F, 'under')]);
  ok('an under on him is not held, but still says what moved', R.keep.length === 1 && R.held.length === 0 && /role-note/.test(R.keep[0]));
  // Degen Crew passes rows through a second time, each wrapped in a row of its own
  {
    const first = LAB.roleRowsProbe('Bogey', [row(F, 'over')]).keep[0];
    const again = LAB.roleRowsProbe('Bogey', ['<div class="crew-row">' + first + '</div>']);
    ok('a row that already says what moved is not told twice', (again.keep[0].match(/class="role-note"/g) || []).length === 1, again.keep[0].slice(-200));
    ok('and nothing is written into the wrapper around it', /<\/div><\/div><\/div>$/.test(again.keep[0]) && !/role-note[^>]*>[^<]*<\/div><\/div>$/.test(again.keep[0].replace(first, '')));
    const heldAgain = LAB.roleRowsProbe('Streakers', ['<div class="crew-row">' + first + '</div>']);
    ok('nor is it held on the second pass', heldAgain.keep.length === 1 && heldAgain.held.length === 0);
  }
  R = LAB.roleRowsProbe('Bogey', [row(F, 'over')]);
  ok('a tile outside the four keeps the row in its count, with the note', R.keep.length === 1 && R.held.length === 0 && /role-note/.test(R.keep[0]));
  for (const tile of ['Green Lights', 'Bunnies', 'Let’s Climb'])
    ok(tile + ' holds an over on him', LAB.roleRowsProbe(tile, [row(F, 'over')]).held.length === 1);
  R = LAB.roleRowsProbe('Streakers', ['<div class="stk-cut">a note with no bet on it</div>', row(F, 'over')]);
  ok('a divider left with no row under it is dropped', R.keep.length === 0 && R.held.length === 1);
  R = LAB.roleRowsProbe('Green Lights', [row(T, 'over', 'EDGE'), row(T, 'over', 'EDGE?'), row(T, 'over', 'PACKAGE EDGE'), row(T, 'over', 'TD RANK')]);
  ok('the figure is called model v price, not an edge', R.keep.slice(0, 3).every(h => />MODEL V PRICE<\/div>/.test(h) && !/EDGE/.test(h)));
  ok('a label that never said edge is left alone', />TD RANK<\/div>/.test(R.keep[3]));

  // ---- on the page
  const games = S.data.fixture || [];
  let seen = null;
  for (let i = 0; i < Math.min(games.length, 10) && !seen; i++) {
    await t.focus(i); LAB.bkMode('markets'); await t.wait(200); LAB.bkTab('degen'); await t.wait(900);
    if (d.querySelector('.role-held')) seen = i;
  }
  if (seen != null) {
    const blk = d.querySelector('.role-held'), tile = blk.closest('details');
    ok('a held row sits under its own heading inside the tile', /Role just changed: listed, not counted/.test(blk.textContent) && blk.querySelectorAll('.role-note').length >= 1);
    const n = +tile.querySelector('.sig-n').textContent, held = blk.querySelectorAll('[data-d]').length, all = tile.querySelectorAll('[data-d]').length;
    ok('and the tile\'s count leaves it out', n === all - held, n + ' counted, ' + held + ' held, ' + all + ' rows');
    ok('nothing on the signals page says EDGE', ![...d.querySelectorAll('.gl-evl')].some(e => /EDGE/.test(e.textContent)));
    LAB.bkForce(false); await t.wait(600);
    ok('the old layout has no notes, no held section, and its tiles as they were', !d.querySelector('.role-note') && !d.querySelector('.role-held'));
    LAB.bkForce(true); await t.wait(300);
  } else ok('(no held row in the first ten frozen games)', true);
  LAB.bkForce(false);
  const O = LAB.roleRowsProbe('Streakers', [row(F, 'over')]);
  ok('old layout: rows pass through untouched', O.keep.length === 1 && O.held.length === 0 && !/role-note/.test(O.keep[0]) && />EDGE<\/div>/.test(O.keep[0]));
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
