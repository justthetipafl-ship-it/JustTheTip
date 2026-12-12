/* THE BET ENTRY TOOL - tools/log.html
 *
 *   node tests/admin_test.js
 *
 * The one page that WRITES the published record. Its comments have long said this file checks it;
 * until 12 Dec 2026 this file did not exist. It loads the real page under jsdom against the
 * frozen data in tests/serve/ and checks:
 *   - a new entry starts as Pending, dated today in Brisbane
 *   - a whole-number line has to say which bet it is, and "60+" is stored so it lands on 60
 *   - every market the tool offers is a column that sport's game logs really carry, because a
 *     market that is offered and not in the logs can never settle (and on NFL would settle as a loss)
 *   - a leg built here names its game the way the game logs do
 */
const fs = require('fs'), path = require('path');
const { JSDOM, ResourceLoader } = require('jsdom');
const SERVE = path.join(__dirname, 'serve'), REPO = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 400) : '')); }
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const local = url => { const p = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0]; return fs.existsSync(path.join(SERVE, p)) ? path.join(SERVE, p) : path.join(REPO, p); };
const read = url => { try { return fs.readFileSync(local(url)); } catch (e) { return null; } };
const DIRS = { afl: 'AFL', nfl: 'nfl', mlb: 'mlb', nbl: 'nbl', nhl: 'nhl', nba: 'nba' };     // EPL is out of the tool's live use
// mirrors grade_bets.py: a posted market does not always share its name with the gamelog column
const MKT_FIELD = { nfl: { sacks: 'defSacks', anytimeTd: 'totalTds' } };

(async () => {
  const html = fs.readFileSync(path.join(REPO, 'tools', 'log.html'), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost/tools/log.html', runScripts: 'dangerously', pretendToBeVisual: true,
    resources: new (class extends ResourceLoader { fetch(url) { return Promise.resolve(read(url) || Buffer.from('')); } })(),
    beforeParse(w) {
      w.scrollTo = () => {};
      w.fetch = url => { const b = read(url); return Promise.resolve({ ok: !!b, status: b ? 200 : 404, text: () => Promise.resolve(b ? b.toString('utf8') : '') }); };
    } });
  const w = dom.window, d = w.document, A = () => w.JTT_ADMIN;
  await wait(1500);
  ok('the tool loads and exposes its test window', !!A() && typeof A().legs === 'function');

  // ---- defaults
  ok('a new entry starts as Pending, not Win', A().sel().result === 'pending' && /pending/.test(d.querySelector('#resChips .chip.on').className));
  const bris = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane' }).format(new Date());
  ok('the date field is today in Brisbane', d.getElementById('date').value === bris && A().today() === bris, d.getElementById('date').value + ' v ' + bris);

  // ---- whole-number lines
  const sel = A().sel();
  sel.lgWhole = 'plus';
  ok('"60 or more" is stored as over 59.5', A().storedLine(60, 'over') === 59.5);
  ok('"25 or fewer" is stored as under 25.5', A().storedLine(25, 'under') === 25.5);
  ok('a line with a half is left alone', A().storedLine(24.5, 'over') === 24.5 && A().storedLine(24.5, 'under') === 24.5);
  sel.lgWhole = 'strict';
  ok('"over 60" keeps the 60', A().storedLine(60, 'over') === 60);
  sel.lgWhole = 'plus';
  ok('the bet text says what was stored: 60+ for over 59.5, o60 for a true over 60', A().lineText({ side: 'over', line: 59.5 }) === '60+' && A().lineText({ side: 'over', line: 60 }) === 'o60' && A().lineText({ side: 'under', line: 3.5 }) === 'u3.5');

  // ---- through the form, on a real fixture game
  await A().load('nfl'); await wait(300);
  const games = A().games();
  ok('NFL games load into the list', games.length > 0, games.length + ' games');
  d.getElementById('lgGame').value = '0'; d.getElementById('lgGame').onchange(); await wait(100);
  const players = [...d.getElementById('lgPlayer').options].map(o => o.value).filter(Boolean);
  ok('players are narrowed to the two teams in that game', players.length > 20 && players.length < 250, players.length + ' players');
  const line = d.getElementById('lgLine');
  line.value = '24.5'; line.oninput();
  ok('a line with a half asks nothing', d.getElementById('lgWholeBox').style.display === 'none');
  line.value = '60'; line.oninput();
  const chips = [...d.querySelectorAll('#lgWholeChips .chip')];
  ok('a whole number asks which bet it is, with the milestone picked', d.getElementById('lgWholeBox').style.display !== 'none' && chips.length === 2 && /60\+/.test(chips[0].textContent) && /on/.test(chips[0].className)
    && /push on 60/.test(chips[1].textContent), chips.map(c => c.textContent).join(' | '));
  d.getElementById('lgPlayer').value = players[0];
  d.getElementById('lgMkt').value = 'recYds';
  d.getElementById('lgAdd').onclick(); await wait(50);
  let leg = A().legs()[0];
  ok('adding it stores over 59.5 and writes "60+" in the bet', !!leg && leg.line === 59.5 && leg.side === 'over' && /60\+ /.test(d.getElementById('bet').value), JSON.stringify(leg) + ' | ' + d.getElementById('bet').value);
  line.value = '4'; line.oninput(); [...d.querySelectorAll('#lgWholeChips .chip')][1].onclick();
  d.getElementById('lgPlayer').value = players[1]; d.getElementById('lgMkt').value = 'receptions';
  d.getElementById('lgAdd').onclick(); await wait(50);
  leg = A().legs()[1];
  ok('choosing "over 4" keeps the 4, says o4, and the list warns of the push', !!leg && leg.line === 4 && / o4 /.test(d.getElementById('bet').value) && /push on 4/.test(d.getElementById('lgList').textContent), d.getElementById('bet').value);
  ok('the next leg goes back to the milestone', A().sel().lgWhole === 'plus');

  // ---- a leg names its game the way the game logs do
  const logs = JSON.parse(read('/nfl/data/gamelogs.json').toString('utf8'));
  const idShape = /^\d{4}_\d{2}_[A-Z]{2,3}_[A-Z]{2,3}$/;
  ok('an NFL leg\'s game id has the shape the game logs use', idShape.test(String(A().legs()[0].matchId)) && logs.slice(-200).every(r => idShape.test(String(r.MatchId))), A().legs()[0].matchId + ' v ' + logs[logs.length - 1].MatchId);
  ok('the leg carries the game, date and opponent', !!A().legs()[0].game && /^\d{4}-\d{2}-\d{2}$/.test(A().legs()[0].date) && !!A().legs()[0].opp);

  // ---- a leg on the game
  await A().load('nfl'); await wait(300);
  d.getElementById('lgGame').value = '0'; d.getElementById('lgGame').onchange(); await wait(100);
  const g0 = A().games()[0], before = A().legs().length;
  [...d.querySelectorAll('#lgKindChips .chip')].find(c => /game/i.test(c.textContent)).onclick();
  ok('choosing "The game" swaps the player fields for game ones', d.getElementById('lgPlayerBox').style.display === 'none' && d.getElementById('lgGameBox').style.display !== 'none');
  const gm = d.getElementById('lgGmkt'), gl = d.getElementById('lgGline'), tm = d.getElementById('lgTeam');
  ok('the team list is the two teams in the game', [...tm.options].map(o => o.value).join() === [g0.home, g0.away].join());
  gm.value = 'h2h'; gm.onchange();
  ok('a head to head asks for no line and no over/under', d.getElementById('lgGlineWrap').style.display === 'none' && d.getElementById('lgSideChips').style.display === 'none');
  tm.value = g0.home; d.getElementById('lgAdd').onclick(); await wait(30);
  let gleg = A().legs()[before];
  ok('head to head leg: the team, both teams, the date and the game id', !!gleg && gleg.kind === 'team' && gleg.market === 'h2h' && gleg.team === g0.home && gleg.home === g0.home && gleg.away === g0.away
    && /^\d{4}-\d{2}-\d{2}$/.test(gleg.date) && idShape.test(String(gleg.matchId)) && gleg.line === undefined, JSON.stringify(gleg));
  gm.value = 'line'; gm.onchange(); tm.value = g0.away; gl.value = '4.5'; gl.oninput();
  const nBefore = A().legs().length; d.getElementById('lgAdd').onclick(); await wait(30);
  ok('a line without its sign is refused, because -4.5 and +4.5 are opposite bets', A().legs().length === nBefore && /sign/.test(d.getElementById('msg').textContent));
  gl.value = '+4.5'; gl.oninput(); d.getElementById('lgAdd').onclick(); await wait(30);
  gleg = A().legs()[A().legs().length - 1];
  ok('line leg: the team and its signed line', gleg.market === 'line' && gleg.team === g0.away && gleg.line === 4.5 && A().gameText(gleg) === g0.away + ' +4.5', JSON.stringify(gleg));
  gm.value = 'total'; gm.onchange(); gl.value = '44'; gl.oninput();
  ok('a total hides the team, and a whole number is left as it is with the push spelled out', d.getElementById('lgTeamWrap').style.display === 'none' && /push/.test(d.getElementById('lgGnote').textContent) && d.getElementById('lgWholeBox').style.display === 'none');
  [...d.querySelectorAll('#lgSideChips .chip')].find(c => /Under/.test(c.textContent)).onclick();
  d.getElementById('lgGline').value = '44'; d.getElementById('lgAdd').onclick(); await wait(30);
  gleg = A().legs()[A().legs().length - 1];
  ok('total leg: no team, the line as typed, the side', gleg.market === 'total' && gleg.team === undefined && gleg.line === 44 && gleg.side === 'under' && /under 44$/.test(A().gameText(gleg)), JSON.stringify(gleg));
  gm.value = 'teamTotal'; gm.onchange(); d.getElementById('lgTeam').value = g0.home; d.getElementById('lgGline').value = '20.5';
  [...d.querySelectorAll('#lgSideChips .chip')].find(c => /Over/.test(c.textContent)).onclick();
  d.getElementById('lgGline').value = '20.5'; d.getElementById('lgAdd').onclick(); await wait(30);
  gleg = A().legs()[A().legs().length - 1];
  ok('team total leg: the team, the line, the side', gleg.market === 'teamTotal' && gleg.team === g0.home && gleg.line === 20.5 && gleg.side === 'over' && gleg.label === 'Over 20.5 team total', JSON.stringify(gleg));
  ok('the bet text reads the game legs in words', d.getElementById('bet').value.indexOf(g0.home + ' to win') >= 0 && d.getElementById('bet').value.indexOf(g0.away + ' +4.5') >= 0, d.getElementById('bet').value);
  [...d.querySelectorAll('#lgKindChips .chip')].find(c => /player/i.test(c.textContent)).onclick();

  // ---- what is on file: settle, change, remove
  const file = [
    { id: 'a1', date: '2026-12-01', sport: 'NFL', type: 'Total', bet: 'Miami Dolphins o8.5 total points', stake: 1, units: 1, odds: 1.74, result: 'pending' },
    { id: 'a2', date: '2026-12-01', sport: 'NFL', type: 'Prop', bet: 'A typo that should go', units: 0.5, odds: 2, result: 'pending' },
    { id: 'a3', date: '2026-11-30', sport: 'NBA', type: 'Prop', bet: 'Settled already', stake: 1, units: 1, odds: 1.9, result: 'win', returned: 1.9, returnedUnits: 1.9 }];
  A().setLedger(JSON.parse(JSON.stringify(file))); await wait(30);
  const ld = d.getElementById('ldList');
  ok('the list shows what is pending and what was settled', /2 pending/.test(ld.textContent) && /Miami Dolphins/.test(ld.textContent) && /Settled already/.test(ld.textContent));
  ok('only a pending bet offers Win, Loss and Void', ld.querySelectorAll('button[data-set]').length === 6);
  ld.querySelector('button[data-id="a1"][data-set="win"]').onclick();
  d.getElementById('ldList').querySelector('button[data-id="a2"][data-del]').onclick();
  ok('a settle and a remove are queued, not written', A().ops().length === 2 && /SETTLE AS WIN/.test(d.getElementById('batch').textContent) && /REMOVE/.test(d.getElementById('batch').textContent));
  const byId = {}; JSON.parse(JSON.stringify(file)).forEach(b => { byId[b.id] = b; });
  byId.a1.note = 'changed on file since the list was loaded';
  const did = A().ops().map(o => A().applyOp(o, byId));
  ok('settling pays stake x odds in dollars and in units, and says a person did it', did.join() === 'settled,removed' && byId.a1.result === 'win' && byId.a1.returned === 1.74 && byId.a1.returnedUnits === 1.74 && byId.a1.settledBy === 'hand');
  ok('it is applied to the row as the file has it now, not to a stale copy', byId.a1.note === 'changed on file since the list was loaded');
  ok('removing takes the bet out', !byId.a2 && !!byId.a3);
  ok('an instruction for a bet no longer on file is skipped, not invented', A().applyOp({ op: 'settle', id: 'zz', result: 'win' }, byId) === 'gone' && !byId.zz);
  const v = { v1: { id: 'v1', units: 0.75, odds: 2, result: 'pending' }, v2: { id: 'v2', stake: 2, units: 2, odds: 3, result: 'pending' } };
  A().applyOp({ op: 'settle', id: 'v1', result: 'void' }, v); A().applyOp({ op: 'settle', id: 'v2', result: 'loss' }, v);
  ok('a void returns the stake, a loss returns nothing', v.v1.returnedUnits === 0.75 && v.v1.returned === undefined && v.v2.returned === 0 && v.v2.returnedUnits === 0);
  d.getElementById('ldList').querySelector('button[data-id="a3"][data-edit]').onclick();
  ok('"Change" loads the bet into the form', d.getElementById('bet').value === 'Settled already' && d.getElementById('odds').value === '1.9' && /Queue this change/.test(d.getElementById('add').textContent) && A().sel().result === 'win');
  d.getElementById('odds').value = '2.1'; d.getElementById('add').onclick(); await wait(30);
  const rep = A().batch().find(b => b.id === 'a3');
  ok('queueing it keeps the same id, so it replaces the bet instead of adding a second', !!rep && rep.odds === 2.1 && rep.returned === 2.1 && rep.returnedUnits === 2.1 && A().batch().filter(b => b.id === 'a3').length === 1, JSON.stringify(rep));

  // ---- every market offered is a real gamelog column
  for (const key of Object.keys(DIRS)) {
    await A().load(key); await wait(200);
    const mk = A().markets(key);
    let rows = null; const gl = read('/' + DIRS[key] + '/data/gamelogs.json');
    try { rows = gl ? JSON.parse(gl.toString('utf8')) : null; } catch (e) { rows = null; }
    if (!Array.isArray(rows) || !rows.length) {
      // some sports ship one file a season
      try { const dir = path.join(SERVE, DIRS[key], 'data'); rows = [];
        fs.readdirSync(dir).filter(f => /^gamelogs.+\.json$/.test(f)).forEach(f => { rows = rows.concat(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); }); } catch (e) { rows = []; }
    }
    if (!rows.length) { console.log('  skip - no ' + key + ' game logs in the frozen data'); continue; }
    const cols = {}; rows.slice(-4000).forEach(r => Object.keys(r).forEach(k => { cols[k] = 1; }));
    const missing = mk.map(m => m[0]).filter(k => !cols[(MKT_FIELD[key] || {})[k] || k]);
    ok(key + ': every one of its ' + mk.length + ' markets is a column in the game logs', mk.length > 3 && missing.length === 0, missing.length ? 'missing: ' + missing.join(', ') : '');
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
