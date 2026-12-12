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
    seen[name] = 1; picks.push({ name, id: String(id), mk, v: r[mk] });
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
  return bets;
}
const PY = `
import json, sys
sys.path.insert(0, sys.argv[1])
import grade_bets as g
bets = json.load(open(sys.argv[3])); cache = {}
def data(sport):
    if sport not in cache: cache[sport] = g.index_logs(g.gamelogs_for(sys.argv[2], sport))
    return cache[sport]
out = {}
for b in bets:
    s = g.settle(b, data)
    out[b['id']] = None if s is None else {'result': s['result'], 'ret': s.get('ret'), 'legs': [[x['res'], x.get('why')] for x in s['legs']]}
print(json.dumps(out))
`;
(async () => {
  for (const sport of Object.keys(SPORTS)) {
    const bets = buildBets(sport);
    const tmp = path.join(os.tmpdir(), 'jtt-grader-' + sport + '.json'); fs.writeFileSync(tmp, JSON.stringify(bets));
    const py = JSON.parse(execFileSync('python3', ['-c', PY, path.join(__dirname, '..', 'scripts'), SERVE, tmp], { maxBuffer: 1e8 }).toString());
    const t = await boot(sport); await t.focus(0); await t.wait(300);
    const diffs = [], seenRes = {};
    bets.forEach(b => {
      const j = t.LAB.betProbe(JSON.parse(JSON.stringify(b))), p = py[b.id];
      const js = j == null ? null : { result: j.result, ret: j.ret == null ? null : j.ret, legs: j.legs.map(x => [x.res, x.why == null ? null : x.why]) };
      if (p) p.ret = p.ret == null ? null : p.ret;
      if (js) seenRes[js.result] = (seenRes[js.result] || 0) + 1;
      if (JSON.stringify(js) !== JSON.stringify(p)) diffs.push(b.id + ' page ' + JSON.stringify(js) + ' v python ' + JSON.stringify(p));
    });
    ok(sport + ': ' + bets.length + ' bets built from real game-log rows', bets.length > 150);
    ok(sport + ': both graders settle every one the same way, leg by leg', diffs.length === 0, diffs.slice(0, 3).join(' || '));
    ok(sport + ': the set exercises win, loss, void, held and still-pending', ['win', 'loss', 'void', 'review', 'pending'].every(k => seenRes[k] > 0), JSON.stringify(seenRes));
    const one = id => py[bets.find(b => b.bet === id).id];
    ok(sport + ': landing exactly on the line is a push, a single is voided', one('over-exact').result === 'void' && one('under-exact').result === 'void');
    ok(sport + ': a multi with a pushed leg is held, never paid at its old price', one('multi-one-pushes').result === 'review');
    ok(sport + ': a beaten leg loses the multi even beside a push', one('multi-push-and-miss').result === 'loss');
    ok(sport + ': a market the logs do not carry is held, not refunded', one('market-not-in-logs').result === 'pending' && one('market-not-in-logs').legs[0][1] === 'unverifiable');
    fs.unlinkSync(tmp);
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
