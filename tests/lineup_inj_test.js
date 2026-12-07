/* LATE TEAM NEWS ON THE LINE-UP PANEL (staging)
 *
 *   node tests/lineup_inj_test.js
 *
 * Nobody publishes a starting five this site can read before a game (ESPN was checked 21 minutes
 * before an NBA tip on 7 Dec 2026: none). What there is, is the injury report - so the projected
 * five has to apply it, say how old it is, and never call itself confirmed.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 240) : '')); }
}
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S; LAB.bkForce(true);
  const H = 3600000, T0 = Date.parse('2026-12-06T20:00Z');
  const game = { utc: '2026-12-06T20:30Z' };                    // tips in half an hour

  delete S.data.injuryMeta;
  let f = LAB.injAgeProbe('nba', game, T0);
  ok('no stamp: no claim about how old the list is', f.known === false && f.text === 'latest injury list applied', f.text);
  S.data.injuryMeta = { updated: '2026-12-06T19:35Z', source: 'ESPN injury report', rows: 91 };
  f = LAB.injAgeProbe('nba', game, T0);
  ok('a list checked 25 minutes ago says so', f.text === 'injury list checked 25 min ago' && !f.old, f.text);
  S.data.injuryMeta.updated = '2026-12-06T12:00Z';
  f = LAB.injAgeProbe('nba', game, T0);
  ok('7 Dec: an 8-hour-old list half an hour before the tip is called out', f.old && f.text === 'injury list checked 8 h ago, so late changes may be missing', f.text);
  f = LAB.injAgeProbe('nba', { utc: '2026-12-08T02:00Z' }, T0);
  ok('the same list for a game tomorrow is not a problem', !f.old && f.text === 'injury list checked 8 h ago', f.text);
  S.data.injuryMeta.updated = 'rubbish';
  ok('a stamp that cannot be read is treated as no stamp', LAB.injAgeProbe('nba', game, T0).known === false);

  // the five itself: take the home team's most regular starter, rule him out, then put him in doubt
  const lu = (S.data.lineups || []).slice();
  const team = lu[0].team, mine = lu.filter(x => x.team === team).sort((a, b) => (b.starterPct - a.starterPct) || (b.minAvg - a.minAvg));
  const star = mine[0].player;
  const gm = { home: team, away: lu.find(x => x.team !== team).team, utc: '2026-12-06T20:30Z' };
  const draw = () => { S.idx.injIdx = null; return strip(LAB.bkLineupProbe('nba', gm)); };
  S.data.injuryMeta = { updated: new Date(Date.now() - 20 * 60000).toISOString() };
  S.data.injury = [];
  let text = draw();
  // both teams' fives, joined: the panel draws the away team first
  const five = s => s.split('Projected five').slice(1).map(x => x.split(/Rotation|Regular starters out|Lineup/)[0]).join(' | ');
  ok('with nobody injured the regular starter is in the five', five(text).includes(star), five(text).slice(0, 160));
  ok('the panel says how old the injury list is', /injury list checked (\d+ min ago|just now)/.test(text), text.slice(0, 200));
  ok('and that the five is projected, not confirmed', /Projected/.test(text) && /not a confirmed five/.test(text) && !/Confirmed/.test(text));
  S.data.injury = [{ Team: team, Player: star, Position: '', Injury: 'Ankle', Status: 'Out' }];
  text = draw();
  ok('ruled out: he leaves the five', !five(text).includes(star), five(text).slice(0, 160));
  ok('and is listed as a regular starter who is out, with the reason', /Regular starters out/.test(text) && text.split('Regular starters out')[1].includes(star) && /Out · Ankle/.test(text), text.slice(-200));
  S.data.injury = [{ Team: team, Player: star, Position: '', Injury: 'Ankle', Status: 'Day-To-Day' }];
  text = draw();
  ok('day-to-day: he stays in the five and carries the feed\'s own word', five(text).includes(star) && /Day-To-Day ·/.test(five(text)), five(text).slice(0, 200));
  S.data.injury = [{ Team: 'Some Other Team', Player: star, Status: 'Out' }];
  text = draw();
  ok('a same-named player on another team does not rule him out', five(text).includes(star));

  // NHL: the dressed roster from the last game carries the injury word too
  const n = await boot('nhl'); await n.focus(0); n.LAB.bkForce(true);
  const NS = n.S, logs = (Array.isArray(NS.data.gamelogs) ? NS.data.gamelogs : []).filter(r => (+r.toiMin || 0) > 0);
  if (logs.length) {
    const tm = logs[0].Team || logs[0].team;
    const own = logs.filter(r => (r.Team || r.team) === tm), day = own.map(r => String(r.Date || r.date).slice(0, 10)).sort().pop();
    const who = own.filter(r => String(r.Date || r.date).slice(0, 10) === day && r.pos !== 'G').sort((a, b) => b.toiMin - a.toiMin)[0].Player;
    const other = logs.find(r => (r.Team || r.team) !== tm);
    const ng = { home: tm, away: other.Team || other.team, utc: new Date(Date.now() + 2 * H).toISOString() };
    NS.data.injury = [{ Team: tm, Player: who, Position: 'C', Injury: 'Upper Body', Status: 'Out' }]; NS.idx.injIdx = null;
    NS.data.injuryMeta = { updated: new Date(Date.now() - 10 * 60000).toISOString() };
    const html = String(n.LAB.bkLineupProbe('nhl', ng));
    const nt = strip(html);
    ok('NHL: a player who dressed last game and is now out is marked on his row', new RegExp(who.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[^A-Z]{0,12}.{0,8}Out ·').test(nt) && /lu-flag out/.test(html), nt.slice(0, 220));
    ok('NHL: the panel says how old the injury list is and that there is no line-up feed', /injury list checked (\d+ min ago|just now)/.test(nt) && /no lineup feed/.test(nt));
  } else ok('NHL game logs present in the snapshot', false);

  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
