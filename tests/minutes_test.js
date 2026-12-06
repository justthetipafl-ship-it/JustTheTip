/* MINUTES WITH TONIGHT'S ABSENCES (new layout, staging)
 *
 *   node tests/minutes_test.js
 *
 * The section counts a player's minutes in the games every listed-out regular missed. It is a
 * count, not a model, so it can be checked exactly: the same count is made here from the raw
 * game-log file and compared, for every club that has a regular listed out.
 */
const fs = require('fs'), path = require('path');
const { boot, ROOT } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S; LAB.bkForce(true);
  const cur = String(S.data.meta.currentSeason);
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'nba', 'data', 'gamelogs_' + cur + '.json'), 'utf8'))
    .filter(r => (+r.minutes || 0) > 0 && (r.st == null || +r.st === 2));
  const teams = [...new Set(S.data.lineups.map(r => r.team))];
  let withOut = 0, checked = 0, bad = [], none = 0, example = '';
  for (const tm of teams) {
    const f = LAB.bkMinutesProbe('nba', tm).facts;
    if (!f) continue;
    if (!f.outs.length) { none++; if (f.rows.some(r => r.wo)) bad.push(tm + ': a without column with nobody out'); continue; }
    withOut++;
    const mine = raw.filter(r => r.Team === tm);
    const games = [...new Set(mine.map(r => String(r.MatchId)))];
    const playedIn = n => new Set(mine.filter(r => r.Player === n).map(r => String(r.MatchId)));
    const outSets = f.outs.map(o => playedIn(o.name));
    const without = games.filter(id => outSets.every(s => !s.has(id)));
    if (without.length !== f.gamesWithout) bad.push(tm + ': games without ' + f.gamesWithout + ' v ' + without.length);
    if (f.outs.some(o => o.min < 15)) bad.push(tm + ': someone under 15 minutes counted as a regular');
    for (const r of f.rows) {
      const rows = mine.filter(x => x.Player === r.name);
      const a = rows.filter(x => without.includes(String(x.MatchId))), b = rows.filter(x => !without.includes(String(x.MatchId)));
      const mean = v => v.length ? v.reduce((p, x) => p + +x.minutes, 0) / v.length : null;
      const wa = mean(a), wb = mean(b);
      checked++;
      if ((r.wo ? r.wo.n : 0) !== a.length || (wa != null && Math.abs(r.wo.min - wa) > 1e-9)) bad.push(tm + ' ' + r.name + ' without');
      if ((r.base ? r.base.n : 0) !== b.length || (wb != null && Math.abs(r.base.min - wb) > 1e-9)) bad.push(tm + ' ' + r.name + ' other');
      if (f.outs.some(o => o.name === r.name)) bad.push(tm + ': a listed-out player in the table');
    }
    if (!example && f.gamesWithout >= 3) { const x = f.rows.find(r => r.wo && r.base); example = tm + ' without ' + f.outs.map(o => o.name).join(' + ') + ': ' + x.name + ' ' + x.wo.min.toFixed(1) + ' in ' + x.wo.n + ' v ' + x.base.min.toFixed(1) + ' in ' + x.base.n; }
  }
  if (!withOut) { console.log('  skip - no club has a regular listed out in this data'); process.exit(0); }
  ok('every figure is the count from the raw game logs', bad.length === 0, checked + ' players on ' + withOut + ' clubs' + (bad.length ? ' — ' + bad.slice(0, 4).join('; ') : ''));
  console.log('       e.g. ' + example);
  const quiet = teams.find(x => { const f = LAB.bkMinutesProbe('nba', x).facts; return f && !f.outs.length; });
  if (quiet) ok('a club with nobody out says so and shows no table', /no regular is listed out/.test(LAB.bkMinutesProbe('nba', quiet).html) && !/mk-mnr/.test(LAB.bkMinutesProbe('nba', quiet).html), none + ' such clubs');

  const tm = teams.find(x => { const f = LAB.bkMinutesProbe('nba', x).facts; return f && f.outs.length && f.gamesWithout >= 3; });
  if (tm) {
    const html = LAB.bkMinutesProbe('nba', tm).html, text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const f = LAB.bkMinutesProbe('nba', tm).facts;
    ok('the section names who is out and on how many games it rests', text.indexOf(f.outs[0].name) > 0 && new RegExp('has played ' + f.gamesWithout + ' of ' + f.games + ' games this season without').test(text), text.slice(0, 150));
    ok('each row gives the game count beside the minutes', /\d+\.\d \d+g/.test(text));
  }
  const thin = teams.find(x => { const f = LAB.bkMinutesProbe('nba', x).facts; return f && f.outs.length && f.gamesWithout > 0 && f.gamesWithout < 3; });
  if (thin) ok('fewer than three games is called a thin sample', /a thin sample/.test(LAB.bkMinutesProbe('nba', thin).html));
  const zero = teams.find(x => { const f = LAB.bkMinutesProbe('nba', x).facts; return f && f.outs.length && f.gamesWithout === 0; });
  if (zero) ok('no games without them means no table and no guess', /nothing to count/.test(LAB.bkMinutesProbe('nba', zero).html) && !/mk-mnr/.test(LAB.bkMinutesProbe('nba', zero).html));

  const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === 'nba') || { games: [] }).games;
  if (live.length) { LAB.focus('nba', S.data.fixture.indexOf(live[0].g)); LAB.bkTab('game');
    const h = t.app().innerHTML;
    ok('it is on the Game tab, and says it is counted, not modelled', /Minutes with tonight’s absences/.test(h) && /not modelled/.test(h)); }

  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
