/* NBL: TEAM FORM AND THE PROJECTED FIVE
 *
 *   node tests/nbl_form_test.js
 *
 * The NBL had no teams_form.json and no lineups.json, so "last 5" fell back to two-season
 * averages and there was no projected five. nbl/build_nbl.py now writes both. This runs the
 * builder's own functions over the real game logs (through Python), checks the numbers by hand
 * in JavaScript, and checks the page draws a projected five from them and calls it projected.
 */
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { boot, ROOT } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
(async () => {
  const dir = path.join(ROOT, 'nbl', 'data');
  const built = JSON.parse(execFileSync('python3', ['-c', `
import json,glob,sys,importlib.util
spec=importlib.util.spec_from_file_location('b',sys.argv[1]); b=importlib.util.module_from_spec(spec); spec.loader.exec_module(b)
meta=json.load(open(sys.argv[2]+'/meta.json')); rows=[]
for f in meta['gamelogFiles']: rows+=json.load(open(sys.argv[2]+'/'+f))
cur=[r for r in rows if str(r['Year'])==str(meta['currentSeason'])]
print(json.dumps({'form':b.team_form(rows),'lineups':b.lineups(cur if len({r['MatchId'] for r in cur})>=10 else rows)}))`,
    path.join(__dirname, '..', 'nbl', 'build_nbl.py'), dir], { maxBuffer: 1 << 28 }).toString());

  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  let rows = []; meta.gamelogFiles.forEach(f => { rows = rows.concat(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); });

  console.log('TEAM FORM');
  const teams = [...new Set(rows.map(r => r.Team))];
  ok('one row per club', built.form.length === teams.length, built.form.length + ' clubs');
  let bad = [];
  built.form.forEach(tf => {
    const games = {}; rows.filter(r => r.Team === tf.team).forEach(r => { (games[r.MatchId] = games[r.MatchId] || { d: r.Date, pts: 0 }).pts += r.points || 0; });
    const last = Object.entries(games).sort((a, b) => (a[1].d + a[0] < b[1].d + b[0] ? -1 : 1)).slice(-5);
    const mine = last.reduce((a, [, g]) => a + g.pts, 0) / last.length;
    const theirs = last.reduce((a, [mid]) => a + rows.filter(r => String(r.MatchId) === mid && r.Team !== tf.team).reduce((x, r) => x + (r.points || 0), 0), 0) / last.length;
    if (tf.games !== last.length || Math.abs(tf.points - mine) > 0.006 || Math.abs(tf.points_a - theirs) > 0.006 || tf.through !== last[last.length - 1][1].d) bad.push(tf.team);
  });
  ok('points for and against over each club\'s last five games match the logs', bad.length === 0, bad.join(','));
  ok('it is the last five, not the season', built.form.every(t => t.games <= 5));

  console.log('LINE-UPS');
  const cur = rows.filter(r => String(r.Year) === String(meta.currentSeason));
  const team = built.lineups[0].team, lu = built.lineups.filter(x => x.team === team);
  const mids = [...new Set(cur.filter(r => r.Team === team).map(r => r.MatchId))]
    .sort((a, b) => { const da = cur.find(r => r.MatchId === a).Date, db = cur.find(r => r.MatchId === b).Date; return da + a < db + b ? -1 : 1; }).slice(-10);
  const top = lu[0], mineRows = cur.filter(r => r.Team === team && r.Player === top.player && mids.includes(r.MatchId) && r.minutes > 0);
  ok('a player\'s share of starts is out of the club\'s last ten games', Math.abs(top.starterPct - mineRows.filter(r => r.starter).length / mids.length) < 0.0006, top.player + ' ' + top.starterPct);
  ok('and his minutes are his average in the games he played', Math.abs(top.minAvg - mineRows.reduce((a, r) => a + r.minutes, 0) / mineRows.length) < 0.06);
  ok('ordered by starts, then minutes', lu.every((x, i) => !i || lu[i - 1].starterPct > x.starterPct || (lu[i - 1].starterPct === x.starterPct && lu[i - 1].minAvg >= x.minAvg)));
  ok('nobody under five minutes a game', built.lineups.every(x => x.minAvg >= 5));

  console.log('ON THE PAGE');
  const t = await boot('nbl'); await t.focus(0);
  const LAB = t.LAB, S = t.S; LAB.bkForce(true);
  S.data.lineups = built.lineups; S.data.teams_form = built.form; S.idx.luRows = null; S.idx.luSheet = null;
  const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === 'nbl') || { games: [] }).games;
  if (!live.length) { console.log('  skip - no NBL game coming up'); console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0); }
  const g = live[0].g, html = LAB.bkLineupProbe('nbl', g), text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  ok('each club gets a projected five', (text.match(/Projected five/g) || []).length === 2, text.slice(0, 160));
  ok('and it is called projected, not confirmed', /Projected/.test(text) && /not a confirmed five/.test(text));
  const homeTop = built.lineups.filter(x => x.team === g.home).slice(0, 2).map(x => x.player);
  ok('the regular starters are in it', homeTop.length === 2 && homeTop.every(n => text.indexOf(n) > 0 || /out|Missed/i.test(text)), homeTop.join(', '));
  LAB.focus('nbl', S.data.fixture.indexOf(g)); LAB.bkTab('game');
  ok('it is on the Game tab of the new layout', /Projected five/.test(t.app().innerHTML));

  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
