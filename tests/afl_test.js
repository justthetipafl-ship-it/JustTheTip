/* AFL IN THE NEW LAYOUT, BEFORE THE SEASON (staging) - 30 Dec 2026
 *
 *   node tests/afl_test.js
 *
 * Round 1 of 2027 with everyone at his new team and nothing left over from September; the Grand
 * Final replay with its real prices; and the live address, where AFL is as it was.
 */
const fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.join(__dirname, '..'); fs.copyFileSync(root + '/AFL/preseason.json', __dirname + '/serve/AFL/preseason.json');
const { boot } = require('./harness');
let pass = 0, fail = 0;
const ok = (what, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + ' ' + String(extra === undefined ? '' : extra).slice(0, 500)); } };
(async () => {
  const py = cp.spawnSync('python3', [root + '/scripts/build_afl_preseason.py', '--check'], { encoding: 'utf8' }); ok('preseason.json matches the lists it is built from', py.status === 0, py.stdout + py.stderr);
  const pre = JSON.parse(fs.readFileSync(root + '/AFL/preseason.json', 'utf8')), all = Object.keys(pre.teams);
  console.log('Round 1');
  let t = await boot('afl', { local: { jtt_stage: '1' } }); t.LAB.bkForce(true); await t.focus(0); let S = t.S, L = t.LAB;
  ok('nine games, eighteen teams', S.data.fixture.length === 9 && new Set(S.data.fixture.flatMap((g) => [g.home, g.away])).size === 18);
  ok('every team is one the stats know', S.data.fixture.every((g) => [g.home, g.away].every((x) => S.data.teams.some((r) => r.team === x))));
  const wrong = S.idx.players.filter((p) => pre.teams[p.name] && pre.teams[p.name].length === 1 && p.team !== pre.teams[p.name][0]); ok('every player is at his 2027 team', !wrong.length && S.idx.players.length > 550, wrong.slice(0, 3).map((p) => p.name));
  ok('the moves are in', S.idx.byName['Zak Butters'].team === 'Western Bulldogs' && S.idx.byName['Lachie Neale'].team === 'Collingwood' && S.idx.byName['Zach Merrett'].team === 'Hawthorn');
  ok('a player on no list is gone, his team-mates are not', !S.idx.byName['Taylor Walker'] && all.length > 700);
  ok('no September prices, team sheets or injuries', !(S.data.odds.books || []).length && !(S.data.odds.alt || []).length && !S.data.injury.length && !S.data.lineups.length);
  const G = S.data.gamelogs, pair = {}; G.forEach((r) => (pair[r.MatchId] = pair[r.MatchId] || new Set()).add(r.Team)); const bad = G.filter((r) => pair[r.MatchId].size === 2 && (r.Opp === r.Team || !pair[r.MatchId].has(r.Opp)));
  ok('every row knows who the game was against', !bad.length && G.filter((r) => r.Opp).length > G.length * 0.99);
  for (const m of ['markets', 'research', 'report', 'build']) { L.bkMode(m); await t.wait(150); const s = t.app().textContent; ok(m + ' draws, with the note', /Before the season/.test(s) && !/undefined|NaN/.test(s), (s.match(/.{30}(undefined|NaN).{20}/) || [])[0]); }
  L.bkMode('research'); const syd = [...t.app().querySelectorAll('.sl-who')].map((e) => e.textContent).join('|'); ok('the leaders are this year\'s teams', syd.length > 50 && !/Nick Blakey/.test(syd), syd.slice(0, 200));
  L.bkMode('markets'); L.state.view.focus = null; L.bkSport('afl'); await t.wait(200); ok('the whole round is on the AFL page', t.app().querySelectorAll('.mk-grid > *').length === 9, t.app().querySelectorAll('.mk-grid > *').length);
  console.log('the replay');
  t = await boot('afl', { local: { jtt_stage: '1', jtt_afl_replay: '1' } }); t.LAB.bkForce(true); await t.focus(0); S = t.S; L = t.LAB;
  ok('the Grand Final, 2026 teams, labelled', S.data.fixture.length === 1 && S.data.fixture[0].replay && S.idx.byName['Lachie Neale'].team === 'Brisbane' && /Replay: the 2026 Grand Final/.test(t.app().textContent));
  const seen = {}; for (const k of ['disposals', 'goals', 'marks', 'tackles', 'kicks', 'other']) { L.bkTab(k); await t.wait(120); seen[k] = (t.app().textContent.match(/season \d+%|avg \d/g) || []).length; } ok('players and prices under every tab', Object.values(seen).every((n) => n > 5), JSON.stringify(seen));
  L.bkTab('disposals'); await t.wait(100); ok('his record against the other team fills in', !/no games on file/.test(t.app().textContent) || (t.app().textContent.match(/no games on file/g) || []).length < 10);
  const mo = S.data.odds.matchOdds[0]; ok('a line that is the same number on both sides is not shown', !mo.line || Math.abs(+mo.line.home + +mo.line.away) < 0.01); L.bkTab('game'); await t.wait(100); ok('the prices that do add up are', /to win/.test(t.app().textContent) && !/39\.5/.test(t.app().textContent));
  console.log('the live address');
  t = await boot('afl'); t.LAB.bkForce(true); await t.focus(0); ok('nothing changes', !t.LAB.aflProbe().on && !t.LAB.aflProbe().pre && t.S.data.fixture.every((g) => !g.replay) && t.S.idx.byName['Lachie Neale'].team === 'Brisbane' && !t.app().querySelector('.mk-tab') && !t.app().querySelector('.afl-note'));
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.stack); process.exit(1); });
