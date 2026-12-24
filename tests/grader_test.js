/* TWO GRADERS, ONE RULE SET
 *
 *   node tests/grader_test.js
 *
 * A published tip is settled twice: by scripts/grade_bets.py, which writes the ledger, and by the
 * page, which shows a running tip grading itself. If they ever disagree the page says "won" and
 * the record says "loss". Both files have long said this test keeps them in step; until
 * 12 Dec 2026 it did not exist.
 *
 * It builds bets out of REAL rows in the frozen game logs - one that clears its line, one that
 * lands exactly on it, one that misses, both sides, a player who is not there, a market the logs
 * do not carry, a game not yet played, a leg that names no game - as singles and as multis, runs
 * every one through both graders, and fails on any difference in the result or in any leg.
 */
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 500) : '')); }
}
const SERVE = path.join(__dirname, 'serve');
const SPORTS = { nfl: ['recYds', 'receptions', 'rushYds', 'passYds'], nba: ['points', 'rebounds', 'assists', 'threes'] };

function buildBets(sport) {
  // one file, or one a season
  const dir = path.join(SERVE, sport, 'data'); let rows = [];
  if (fs.existsSync(path.join(dir, 'gamelogs.json'))) rows = JSON.parse(fs.readFileSync(path.join(dir, 'gamelogs.json'), 'utf8'));
  else fs.readdirSync(dir).filter(f => /^gamelogs.+\.json$/.test(f)).sort().forEach(f => { rows = rows.concat(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))); });
  const picks = [], seen = {};
  for (let i = rows.length - 1; i >= 0 && picks.length < 24; i -= 37) {
    const r = rows[i], name = r.Player || r.Name || r.name, id = r.MatchId;
    if (!name || id == null || seen[name]) continue;
    const mk = SPORTS[sport].find(m => typeof r[m] === 'number' && r[m] >= 2);
    if (!mk) continue;
    seen[name] = 1; picks.push({ name, id: String(id), mk, v: r[mk], row: r });
  }
  const leg = (p, line, side, over) => Object.assign({ sport, player: p.name, market: p.mk, line, side, matchId: p.id }, over || {});
  const bets = []; let n = 0;
  const add = (tag, legs) => bets.push({ id: sport + '-' + (n++) + '-' + tag, sport: sport.toUpperCase(), type: legs.length > 1 ? 'Multi' : 'Prop', bet: tag, stake: 1, odds: 2.5, units: 1, result: 'pending', legs });
  picks.forEach((p, i) => {
    add('over-clears', [leg(p, p.v - 0.5, 'over')]);
    add('over-exact', [leg(p, p.v, 'over')]);
    add('over-misses', [leg(p, p.v + 0.5, 'over')]);
    add('under-clears', [leg(p, p.v + 0.5, 'under')]);
    add('under-exact', [leg(p, p.v, 'under')]);
    add('under-misses', [leg(p, p.v - 0.5, 'under')]);
    const q = picks[(i + 1) % picks.length];
    add('multi-both-land', [leg(p, p.v - 0.5, 'over'), leg(q, q.v + 0.5, 'under')]);
    add('multi-one-misses', [leg(p, p.v - 0.5, 'over'), leg(q, q.v + 0.5, 'over')]);
    add('multi-one-pushes', [leg(p, p.v - 0.5, 'over'), leg(q, q.v, 'over')]);
    add('multi-push-and-miss', [leg(p, p.v, 'over'), leg(q, q.v + 0.5, 'over')]);
    if (i < 4) {
      add('no-such-player', [leg(p, 1.5, 'over', { player: 'Nobody McNoname' })]);
      add('market-not-in-logs', [leg(p, 1.5, 'over', { market: 'zzNotAColumn' })]);
      add('game-not-played', [leg(p, 1.5, 'over', { matchId: 'not-a-game-id' })]);
      add('names-no-game', [leg(p, 1.5, 'over', { matchId: undefined })]);
      add('no-line', [leg(p, undefined, 'over')]);
      add('multi-one-still-to-play', [leg(p, p.v - 0.5, 'over'), leg(q, 1.5, 'over', { matchId: 'not-a-game-id' })]);
    }
  });
  // ---- he left early: real rows where a man played a sliver of the game
  const EE = { nfl: ['snapPct', 25], nba: ['minutes', 10] }[sport];
  let ee = 0;
  // the leg that is beaten outright has to be one nobody could call an early exit
  const solid = picks.find(q => q.row[EE[0]] >= EE[1] * 2) || picks[0];
  for (let i = rows.length - 1; i >= 0 && ee < 30; i -= 3) {
    const r = rows[i], name = r.Player || r.Name || r.name;
    if (!name || r.MatchId == null || !(r[EE[0]] > 0 && r[EE[0]] < EE[1])) continue;
    const mk = SPORTS[sport].find(m => typeof r[m] === 'number');
    if (!mk) continue;
    const p = { name, id: String(r.MatchId), mk, v: r[mk] };
    add('ee-over-misses', [leg(p, p.v + 0.5, 'over')]);
    add('ee-under-lands', [leg(p, p.v + 0.5, 'under')]);
    add('ee-over-lands', [leg(p, p.v - 0.5, 'over')]);
    add('ee-with-a-beaten-leg', [leg(p, p.v + 0.5, 'over'), leg(solid, solid.v + 0.5, 'over')]);
    ee++;
  }
  // ---- game legs, from real scorelines: head to head, line, total, team total
  let res = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
  if (!Array.isArray(res)) res = res.results || res.rows || res.games || [];
  const rid = r => r.gameId != null ? String(r.gameId) : (sport === 'nfl' && r.season != null && r.week != null ? r.season + '_' + ('0' + r.week).slice(-2) + '_' + r.away + '_' + r.home : null);
  const games = [];
  for (let i = res.length - 1; i >= 0 && games.length < 16; i -= 11) { const r = res[i]; if (r && r.hs != null && r.as != null && r.home && r.away && rid(r)) games.push(r); }
  games.forEach((r, i) => {
    const base = over => Object.assign({ kind: 'team', sport, home: r.home, away: r.away, date: r.date, matchId: rid(r), game: r.away + ' @ ' + r.home }, over);
    const m = r.hs - r.as, t = r.hs + r.as;
    add('g-h2h-home', [base({ market: 'h2h', team: r.home })]);
    add('g-h2h-away', [base({ market: 'h2h', team: r.away })]);
    [-0.5, 0, 0.5].forEach(d => {
      add('g-line-home' + d, [base({ market: 'line', team: r.home, line: -m + d })]);
      add('g-line-away' + d, [base({ market: 'line', team: r.away, line: m + d })]);
      add('g-total-over' + d, [base({ market: 'total', line: t + d, side: 'over' })]);
      add('g-total-under' + d, [base({ market: 'total', line: t + d, side: 'under' })]);
      add('g-tt-home-over' + d, [base({ market: 'teamTotal', team: r.home, line: r.hs + d, side: 'over' })]);
      add('g-tt-away-under' + d, [base({ market: 'teamTotal', team: r.away, line: r.as + d, side: 'under' })]);
    });
    add('g-by-date-only', [base({ market: 'h2h', team: r.home, matchId: undefined })]);
    add('g-id-unknown-falls-to-date', [base({ market: 'total', line: t - 0.5, matchId: 'no-such-id' })]);
    if (i < 4) {
      add('g-team-not-in-game', [base({ market: 'h2h', team: 'ZZZ' })]);
      add('g-unknown-market', [base({ market: 'firstHalfTotal', line: 20.5 })]);
      add('g-names-no-game', [{ kind: 'team', sport, market: 'h2h', team: r.home, home: r.home, away: r.away }]);
      add('g-not-played', [base({ market: 'total', line: 40.5, matchId: 'future-id', date: '2031-01-01' })]);
      add('g-no-line', [base({ market: 'total' })]);
      const p = picks[i];
      add('g-with-a-player-leg', [leg(p, p.v - 0.5, 'over'), base({ market: 'total', line: t - 0.5 })]);
      add('g-push-with-a-player-leg', [leg(p, p.v - 0.5, 'over'), base({ market: 'total', line: t })]);
    }
  });
  return bets;
}
const PY = `
import json, sys
sys.path.insert(0, sys.argv[1])
import grade_bets as g
bets = json.load(open(sys.argv[3])); cache = {}; rc = {}
def data(sport):
    if sport not in cache: cache[sport] = g.index_logs(g.gamelogs_for(sys.argv[2], sport))
    return cache[sport]
def results(sport):
    if sport not in rc: rc[sport] = g.results_for(sys.argv[2], sport)
    return rc[sport]
out = {}
for b in bets:
    s = g.settle(b, data, results)
    out[b['id']] = None if s is None else {'result': s['result'], 'ret': s.get('ret'), 'legs': [[x['res'], x.get('why')] for x in s['legs']]}
print(json.dumps(out))
`;
(async () => {
  for (const sport of Object.keys(SPORTS)) {
    const bets = buildBets(sport);
    const tmp = path.join(os.tmpdir(), 'jtt-grader-' + sport + '.json'); fs.writeFileSync(tmp, JSON.stringify(bets));
    const py = JSON.parse(execFileSync('python3', ['-c', PY, path.join(__dirname, '..', 'scripts'), SERVE, tmp], { maxBuffer: 1e8 }).toString());
    const t = await boot(sport); await t.focus(0); await t.wait(300);
    const diffs = [], seenRes = {}, why = {};
    bets.forEach(b => {
      const j = t.LAB.betProbe(JSON.parse(JSON.stringify(b))), p = py[b.id];
      const js = j == null ? null : { result: j.result, ret: j.ret == null ? null : j.ret, legs: j.legs.map(x => [x.res, x.why == null ? null : x.why]) };
      if (p) p.ret = p.ret == null ? null : p.ret;
      if (js) seenRes[js.result] = (seenRes[js.result] || 0) + 1;
      if (js) js.legs.forEach(l => { if (l[1]) why[b.bet + ':' + l[1]] = (why[b.bet + ':' + l[1]] || 0) + 1; });
      if (JSON.stringify(js) !== JSON.stringify(p)) diffs.push(b.id + ' page ' + JSON.stringify(js) + ' v python ' + JSON.stringify(p));
    });
    ok(sport + ': ' + bets.length + ' bets built from real game-log rows and real scorelines', bets.length > 500);
    ok(sport + ': both graders settle every one the same way, leg by leg', diffs.length === 0, diffs.slice(0, 3).join(' || '));
    ok(sport + ': the set exercises win, loss, void, held and still-pending', ['win', 'loss', 'void', 'review', 'pending'].every(k => seenRes[k] > 0), JSON.stringify(seenRes));
    const one = id => py[bets.find(b => b.bet === id).id];
    ok(sport + ': landing exactly on the line is a push, a single is voided', one('over-exact').result === 'void' && one('under-exact').result === 'void');
    ok(sport + ': a multi with a pushed leg is held, never paid at its old price', one('multi-one-pushes').result === 'review');
    /* Not just the first: its beaten leg can be a man who left early, which both graders rightly
       hold for a person (Lan Larison, week 15 2026, failed this for two nights running). */
    const beaten = bets.filter(b => b.bet === 'multi-push-and-miss').map(b => py[b.id]).filter(r => r.legs[0][0] === 'void' && r.legs[1][0] === 'loss');
    ok(sport + ': a beaten leg loses the multi even beside a push', beaten.length > 0 && beaten.every(r => r.result === 'loss'), beaten.length);
    ok(sport + ': a market the logs do not carry is held, not refunded', one('market-not-in-logs').result === 'pending' && one('market-not-in-logs').legs[0][1] === 'unverifiable');
    const eeHeld = (why['ee-over-misses:earlyexit'] || 0), eeUnder = (why['ee-under-lands:earlyexit'] || 0);
    ok(sport + ': an over that missed after an early exit is held by both graders', eeHeld > 0 && eeHeld === eeUnder, eeHeld + ' held of ' + bets.filter(b => b.bet === 'ee-over-misses').length + ' low-share rows');
    ok(sport + ': an early exit never holds an over that landed', !why['ee-over-lands:earlyexit'] && bets.filter(b => b.bet === 'ee-over-lands').every(b => py[b.id].result === 'win'));
    const eeBad = bets.filter(b => b.bet === 'ee-with-a-beaten-leg' && py[b.id].result !== 'loss');
    ok(sport + ': and never rescues a multi with a leg that is beaten anyway', eeBad.length === 0, JSON.stringify(eeBad.slice(0, 2).map(b => [b.legs, py[b.id]])));
    const g1 = id => py[bets.find(b => b.bet === id).id];
    ok(sport + ': a game leg settles from the scoreline - one side of a head to head wins and the other loses, or both push',
      (g1('g-h2h-home').result === 'win' && g1('g-h2h-away').result === 'loss') || (g1('g-h2h-home').result === 'loss' && g1('g-h2h-away').result === 'win') || (g1('g-h2h-home').result === 'void' && g1('g-h2h-away').result === 'void'));
    ok(sport + ': a line or total exactly on the number is a push, half a point either side is not',
      g1('g-line-home0').result === 'void' && g1('g-line-home0.5').result === 'win' && g1('g-line-home-0.5').result === 'loss'
      && g1('g-total-over0').result === 'void' && g1('g-total-over-0.5').result === 'win' && g1('g-total-under-0.5').result === 'loss');
    ok(sport + ': found by date and teams when the leg has no id, or an id no row carries', g1('g-by-date-only').result !== 'pending' && g1('g-id-unknown-falls-to-date').result === 'win');
    ok(sport + ': a team that is not in the game, or a game not played, is held', g1('g-team-not-in-game').result === 'pending' && g1('g-not-played').legs[0][1] === 'notyet');
    ok(sport + ': a player leg and a game leg settle together', g1('g-with-a-player-leg').result === 'win' && g1('g-push-with-a-player-leg').result === 'review');
    if (sport === 'nfl') {
      // a running game tip on the page: named by its team or its game, never "not in the game logs"
      const gb = bets.find(b => b.bet === 'g-total-over-0.5'), hb = bets.find(b => b.bet === 'g-not-played');
      const live = [Object.assign({}, hb, { id: 'p1', bet: 'A total still to play', date: '2031-01-01' }), Object.assign({}, gb, { id: 'p2', bet: 'A total that has finished' })];
      t.LAB.state.results = Object.assign({}, t.LAB.state.results || {}, { bets: live });
      if (t.LAB.bkForce) t.LAB.bkForce(true);            // the live page has no new layout to switch on
      t.LAB.focus(null); t.LAB.tab('tips'); await t.wait(900);
      const tx = (t.w.document.querySelector('.mk-main') || t.w.document.getElementById('app') || t.w.document.body).textContent;
      ok('a running game tip is drawn with its game and its market', /A total still to play/.test(tx) && tx.indexOf(hb.legs[0].game) >= 0 && /settles from the final score/.test(tx), tx.slice(0, 300));
      ok('and never warns that a "player" is missing', !/is not a name in the/.test(tx) && !/undefined|NaN/.test(tx), (tx.match(/.{40}(undefined|NaN).{40}/) || [''])[0]);
      ok('a finished one shows the score and that it landed', /\d+\u2013\d+ final/.test(tx) && /LANDED/.test(tx), tx.slice(0, 400));
    }
    fs.unlinkSync(tmp);
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
