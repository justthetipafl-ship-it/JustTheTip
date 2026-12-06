/* WATCHLIST (new layout, staging)
 *
 *   node tests/watch_test.js
 *
 * A starred player is remembered on the device and shown on the home page with his next game and
 * tonight's line. This checks the star, the storage, the home section, that the line shown is the
 * one on his row, that a tap lands on his row in his game, and that it all still works when the
 * browser refuses to store anything.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, w = t.w, V = LAB.state.view; LAB.bkForce(true);
  try { w.localStorage.removeItem('jtt_watch'); } catch (e) {}
  LAB.bkWatchReset();
  const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === 'nba') || { games: [] }).games;
  let g = null, r = null;
  for (const gm of live.slice(0, 10)) { const x = LAB.bkProbe('nba', gm.g, 'points').rows.find(y => y.ln && y.ln.over); if (x) { g = gm.g; r = x; break; } }
  if (!r) { console.log('  skip - no NBA points line on the next games'); process.exit(0); }

  ok('an empty watchlist puts nothing on the home page', LAB.bkWatchProbe().html === '' && !/Your watchlist/.test(LAB.bkHomeProbe().html));
  LAB.focus('nba', S.data.fixture.indexOf(g)); LAB.bkTab('points');
  const star = () => [...w.document.querySelectorAll('.mk-star')].find(b => b.getAttribute('aria-label').indexOf(r.name) >= 0);
  ok('every player row has a star, off to begin with', !!star() && star().getAttribute('aria-pressed') === 'false' && star().textContent === '☆');
  const openBefore = V.bkOpen;
  star().click();
  ok('tapping it turns it on without opening the row', star().getAttribute('aria-pressed') === 'true' && star().textContent === '★' && V.bkOpen === openBefore);
  ok('and it is saved on the device', JSON.parse(w.localStorage.getItem('jtt_watch'))[0].name === r.name);

  LAB.focus(null);
  const home = LAB.bkHomeProbe().html, row = LAB.bkWatchProbe().rows[0];
  ok('he is on the home page under "Your watchlist"', /Your watchlist/.test(home) && home.indexOf(r.name) > 0 && /kept on this device/.test(home));
  ok('with his next game', row.g === g && !!row.opp, (row.home ? 'v ' : '@ ') + row.opp);
  const pts = (row.lines || []).find(x => x.mkt === 'points');
  ok('and the same line and prices as his row in the game', pts && pts.line === r.ln.line && pts.over.price === r.ln.over.price && (!r.ln.under || pts.under.price === r.ln.under.price), pts && (pts.line + ' O ' + pts.over.price));
  ok('at most two lines a player', (row.lines || []).length <= 2);

  // a reload: the list comes back from storage
  LAB.bkWatchReset();
  ok('the list survives a reload', LAB.bkWatchProbe().list.length === 1 && LAB.bkWatchProbe().list[0].name === r.name);

  // tap the card: his game, his tab, his row open
  w.document.querySelector('.mk-wc').click(); await t.wait(100);
  ok('tapping his card opens his game with his row open', !!V.focus && V.focus.g === g && V.bkOpen === pts.mkt + '|ou|' + r.name, String(w.location.hash));

  // a second player, and removal from the home page
  LAB.focus(null);
  const other = (S.data.players || []).find(p => p.name !== r.name);
  LAB.bkWatch('nba', other.name);
  ok('the newest star is listed first', LAB.bkWatchProbe().list[0].name === other.name && LAB.bkWatchProbe().list.length === 2);
  [...w.document.querySelectorAll('.mk-wc .mk-star')][0].click();
  ok('the star on a card removes him and does not open anything', LAB.bkWatchProbe().list.length === 1 && LAB.bkWatchProbe().list[0].name === r.name && !V.focus);

  // someone no longer in the player list, and junk in storage
  w.localStorage.setItem('jtt_watch', JSON.stringify([{ k: 'nba', name: 'Nobody Atall' }, { k: 'notasport', name: 'X' }, null, 'junk', { k: 'nba' }]));
  LAB.bkWatchReset();
  const odd = LAB.bkWatchProbe();
  ok('junk in storage is dropped, not shown', odd.list.length === 1 && odd.list[0].name === 'Nobody Atall');
  ok('a player who has left the list is said plainly, not hidden', /not in the NBA player list right now/.test(odd.html));
  w.localStorage.setItem('jtt_watch', '{not json'); LAB.bkWatchReset();
  ok('unreadable storage is an empty list, not an error', LAB.bkWatchProbe().list.length === 0);

  // storage refused (a private window): the star still works for the visit
  const proto = Object.getPrototypeOf(w.localStorage), set = proto.setItem;
  proto.setItem = function () { throw new Error('QuotaExceededError'); };
  LAB.bkWatchReset(); LAB.bkWatch('nba', r.name);
  ok('with storage refused the star still works for this visit', LAB.bkWatchProbe().list.length === 1 && /Your watchlist/.test(LAB.bkHomeProbe().html));
  proto.setItem = set;

  // the cap
  LAB.bkWatchReset(); w.localStorage.removeItem('jtt_watch'); LAB.bkWatchReset();
  (S.data.players || []).slice(0, 40).forEach(p => LAB.bkWatch('nba', p.name));
  ok('the list stops at 30', LAB.bkWatchProbe().list.length === 30);
  w.localStorage.removeItem('jtt_watch'); LAB.bkWatchReset();

  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
