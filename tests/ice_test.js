/* NHL: ICE TIME AND RATE (new layout, staging)
 *
 *   node tests/ice_test.js
 *
 * The tab splits a skater's line into minutes on the ice and what he does per minute. Every
 * figure is recomputed here from the raw game logs, including the one that is easy to get wrong:
 * a per-60 rate is total shots over total minutes, not the average of each game's rate.
 */
const fs = require('fs'), path = require('path');
const { boot, ROOT } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
const near = (a, b) => a != null && b != null && Math.abs(a - b) < 1e-9;
(async () => {
  const t = await boot('nhl'); await t.focus(0);
  const LAB = t.LAB, S = t.S, w = t.w; LAB.bkForce(true);
  const meta = S.data.meta, cur = String(meta.currentSeason);
  // the raw files, read from disk and not through the page
  const raw = [];
  (meta.gamelogFiles || []).forEach(f => { try { raw.push(...JSON.parse(fs.readFileSync(path.join(ROOT, 'nhl', 'data', f), 'utf8'))); } catch (e) {} });
  const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === 'nhl') || { games: [] }).games;
  let g = null, rows = [], mkt = 'shots';
  for (const m of ['shots', 'points']) { for (const gm of live.slice(0, 10)) { const r = LAB.bkProbe('nhl', gm.g, m).rows.filter(x => x.ln); if (r.length > rows.length) { rows = r; g = gm.g; mkt = m; } } if (rows.length) break; }
  if (!g) { console.log('  skip - no NHL shots or points lines on the next games'); process.exit(0); }
  const r = rows.find(x => x.games >= 12) || rows[0];

  const mine = raw.filter(x => x.Player === r.name && (+x.toiMin || 0) > 0)
    .sort((a, b) => String(b.Date).localeCompare(String(a.Date)) || (+b.MatchId - +a.MatchId));
  const win = rs => { const toi = rs.reduce((a, x) => a + +x.toiMin, 0), sh = rs.reduce((a, x) => a + (+x.shots || 0), 0);
    return { n: rs.length, toi: toi / rs.length, shots: sh / rs.length, shots60: sh / toi * 60 }; };
  const want = { l5: win(mine.slice(0, 5)), l10: win(mine.slice(0, 10)), season: win(mine.filter(x => String(x.Year) === cur)) };
  const got = LAB.bkIceProbe('nhl', r.name, mkt);
  for (const k of ['l5', 'l10', 'season'])
    ok(k + ': games, ice time, shots and shots per 60 match the raw logs', got[k] && got[k].n === want[k].n && near(got[k].toi, want[k].toi) && near(got[k].shots, want[k].shots) && near(got[k].shots60, want[k].shots60),
       r.name + ' ' + want[k].n + 'g ' + want[k].toi.toFixed(1) + 'min ' + want[k].shots60.toFixed(1) + '/60');
  // the trap: averaging per-game rates gives a different answer whenever ice time varies
  const naive = mine.slice(0, 10).reduce((a, x) => a + (+x.shots || 0) / +x.toiMin * 60, 0) / Math.min(10, mine.length);
  ok('the rate is totals over totals, not an average of per-game rates', near(got.l10.shots60, want.l10.shots60) && (Math.abs(naive - want.l10.shots60) < 1e-9 || !near(got.l10.shots60, naive)), 'naive ' + naive.toFixed(2) + ' v ' + want.l10.shots60.toFixed(2));
  ok('only games he took the ice in are counted', got.games.every(x => +x.toiMin > 0) && got.games.length === Math.min(10, mine.length));

  // start from no attempts file, whatever the data has: the daily live run does have one (since
  // 7 Dec 2026) and the first checks below describe the page without it; a hand-made file follows
  delete S.data.attempts; S.idx.bk = {};
  LAB.focus('nhl', S.data.fixture.indexOf(g)); LAB.bkTab(mkt); LAB.bkOpen(mkt + '|ou|' + r.name);
  ok('an NHL row offers the Ice time & rate tab', [...w.document.querySelectorAll('.mk-xt button')].some(b => b.textContent === 'Ice time & rate'));
  LAB.bkX('ice');
  const html = (w.document.querySelector('.mk-x') || { innerHTML: '' }).innerHTML, text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  ok('the tab shows last 5, last 10 and the season', /Last 5 /.test(text) && !/Last 5 5 games/.test(text) && /Last 10/.test(text) && /This season \d+ games/.test(text));
  ok('with the figures above, to the decimal shown', text.indexOf(want.l5.toi.toFixed(1)) > 0 && text.indexOf(want.l5.shots60.toFixed(1)) > 0 && text.indexOf(want.season.shots60.toFixed(1)) > 0);
  ok('and his last ten games one by one', (html.match(/class="mk-ice g"/g) || []).length === Math.min(10, mine.length));
  ok('it says shots are shots on goal and attempts are not estimated', /shots on goal/.test(text) && /not estimated/.test(text));
  ok('no advice words', !/\b(back|fade|bet this|value|lock|smash)\b/i.test(text));

  // ---- shot attempts, once the play-by-play file is there ----
  if (mkt === 'shots') {
    ok('with no attempts file the tab says attempts are not estimated, and shows no attempts column', !/ATTEMPTS/.test(text) && /not estimated/.test(text));
    // a hand-made file: his newest four games built, attempts = shots + 3 in each, the fifth game not built
    const built = mine.slice(0, 4), rowsA = built.map(x => [x.MatchId, x.PlayerId, (+x.shots || 0) + 3, +x.shots || 0, 2, 1]);
    S.data.attempts = { rows: rowsA, games: built.map(x => String(x.MatchId)) }; S.idx.bk = {};
    const a5 = LAB.bkIceProbe('nhl', r.name, 'shots').l5;
    const sh4 = built.reduce((p, x) => p + (+x.shots || 0), 0), toi4 = built.reduce((p, x) => p + +x.toiMin, 0);
    ok('attempts are averaged over the games the play-by-play has, not the whole window', a5.attN === 4 && near(a5.att, (sh4 + 12) / 4), a5.attN + ' of ' + a5.n + ' games, ' + (a5.att || 0).toFixed(2));
    ok('attempts per 60 use those games\' minutes only', near(a5.att60, (sh4 + 12) / toi4 * 60));
    ok('share on goal is shots on goal over attempts', near(a5.onShare, sh4 / (sh4 + 12)));
    ok('a game the file has not built is unknown, not zero', LAB.bkAttemptProbe('nhl', mine[4]) === null);
    S.data.attempts.games.push(String(mine[4].MatchId)); S.idx.bk = {};
    const z = LAB.bkAttemptProbe('nhl', mine[4]);
    ok('a built game with no row for him is a real zero', z && z.att === 0);
    LAB.bkOpen(mkt + '|ou|' + r.name); LAB.bkOpen(mkt + '|ou|' + r.name); LAB.bkX('ice');
    const t2 = (w.document.querySelector('.mk-x') || { innerHTML: '' }).innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    ok('the tab then shows attempts and says where they come from', /ATTEMPTS/.test(t2) && /ATT \/ 60/.test(t2) && /play-by-play/.test(t2) && /reached the goalie/.test(t2));
    S.data.attempts = null; S.idx.bk = {};
  }

  const n = await boot('nba'); await n.focus(0); n.LAB.bkForce(true);
  const ng = (n.LAB.bkHomeProbe().sports.live.find(x => x.k === 'nba') || { games: [] }).games[0];
  if (ng) { const nr = n.LAB.bkProbe('nba', ng.g, 'points').rows[0];
    if (nr) { n.LAB.focus('nba', n.S.data.fixture.indexOf(ng.g)); n.LAB.bkTab('points'); n.LAB.bkOpen('points|' + (nr.ln ? 'ou' : 'lad') + '|' + nr.name);
      ok('the tab is NHL only', ![...n.w.document.querySelectorAll('.mk-xt button')].some(b => /Ice time/.test(b.textContent))); } }

  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
