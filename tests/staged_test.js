/* THIS SEASON FIRST, THE REST AFTER - AND THE SAME PAGE EITHER WAY
 *
 *   node tests/staged_test.js
 *
 * NBA, NHL and NBL ship a game-log file per season. A browser now fetches the newest first,
 * draws the page, then fetches the earlier ones and rebuilds. The risk in that is a page that
 * ends up different from one that loaded everything up front - an answer worked out from one
 * season and kept. This loads each sport both ways and holds the end states to be identical.
 */
const { boot, FETCHED } = require('./harness');

let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
// times-until-tipoff tick between the two loads; nothing else on the page should differ
const norm = h => String(h).replace(/\b\d+\s*(h|m|min|mins|hr|hrs)\b/g, '#t').replace(/\s+/g, ' ');

async function snap(sport, staged) {
  FETCHED.length = 0;
  const t = await boot(sport, { staged });
  let early = null;
  const S = t.S;
  t.LAB.focus(sport, 0);
  for (let n = 0; n < 4000 && S.t3 !== 'ready'; n++) await t.wait(5);
  if (staged) early = { logs: S.firstRows };
  for (let n = 0; n < 400 && S.logsRest; n++) await t.wait(100);
  await t.wait(800);
  const files = (S.data.meta && S.data.meta.gamelogFiles) || [];
  const order = FETCHED.filter(u => /gamelogs_\d+\.json$/.test(u)).map(u => u.split('/').pop());
  const logs = S.data.gamelogs || [];
  let titles = null;
  try { titles = JSON.stringify(t.LAB.sigTitlesProbe ? t.LAB.sigTitlesProbe(sport) : Object.keys(S.idx).sort()); } catch (e) { titles = 'err ' + e.message; }
  return { files, order, early, n: logs.length,
           first: JSON.stringify(logs[0]), last: JSON.stringify(logs[logs.length - 1]),
           html: norm(t.app().innerHTML), idx: Object.keys(S.idx).sort().join(','), titles,
           players: Object.keys(S.idx.logsByName || {}).length, gap: S.gamelogGap || null };
}

(async () => {
  for (const sport of ['nba', 'nhl', 'nbl']) {
    console.log(sport.toUpperCase());
    const full = await snap(sport, false);
    const st = await snap(sport, true);
    const newest = full.files.slice().sort().pop();
    ok('the full load fetches every season before drawing', full.early === null && full.order.length === full.files.length);
    ok('the staged load fetches the newest season first', st.order[0] === newest, '(' + st.order.join(' ') + ')');
    ok('and has drawn before the rest arrive',
       st.early && st.early.logs > 0 && st.early.logs < full.n,
       st.early ? '(' + st.early.logs + ' of ' + full.n + ' rows at first draw)' : '');
    ok('every season is there in the end', st.n === full.n && st.gap === null, '(' + st.n + ' rows)');
    ok('in the same order', st.first === full.first && st.last === full.last);
    ok('the same players indexed', st.players === full.players, '(' + st.players + ')');
    ok('the same things worked out', st.idx === full.idx && st.titles === full.titles);
    ok('and the page is identical', st.html === full.html,
       st.html === full.html ? '(' + st.html.length + ' chars)' : '(differs at ' + [...st.html].findIndex((c, i) => c !== full.html[i]) + ')');
    if (st.html !== full.html) {
      const i = [...st.html].findIndex((c, k) => c !== full.html[k]);
      console.log('    staged: …' + st.html.slice(Math.max(0, i - 80), i + 120));
      console.log('    full:   …' + full.html.slice(Math.max(0, i - 80), i + 120));
    }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
