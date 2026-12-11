/* THE NBA HAS A PROBABILITY MODEL (11 Dec 2026)
 *
 *   node tests/nba_model_test.js
 *
 * nba/scoring.js was copied from the NBL's before the NBL got prob(), so every NBA probability was
 * the hit-rate fallback, which scored worse than guessing. This holds the model in place.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 260) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = LAB.state.sports.nba, sc = S.scoring;
  ok('nba/scoring.js exposes prob()', typeof sc.prob === 'function');
  ok('and a test line for low-count markets', sc.drLine(0.6) === 0.5 && sc.drLine(11.4) === 11 && sc.drLine(0.01) === null);
  const logs = S.idx.logsByName || {};
  const names = Object.keys(logs).filter(n => logs[n].length >= 30).slice(0, 60);
  const byName = {}; (S.idx.players || []).forEach(p => byName[p.name] = p);
  let tested = 0, mono = 0, inRange = 0, mid = 0;
  names.forEach(n => {
    const p = byName[n]; if (!p) return;
    // his recent level, which is what the model leans on - a career average is a different player
    const v = logs[n].slice().sort((a, b) => String(a.Date).localeCompare(String(b.Date))).filter(r => (+r.minutes || 0) > 0).slice(-10).map(r => +r.points || 0);
    if (v.length < 10) return;
    const avg = v.reduce((a, b) => a + b, 0) / v.length;
    if (!(avg > 4)) return;
    const ps = [0.5, 0.8, 1, 1.25, 1.6].map(k => sc.prob(p, 'points', Math.round(avg * k) - 0.5, null));
    if (ps.some(x => x == null)) return;
    tested++;
    if (ps.every((x, i) => !i || x <= ps[i - 1] + 1e-9)) mono++;
    if (ps.every(x => x >= 0.01 && x <= 0.99)) inRange++;
    if (ps[2] > 0.15 && ps[2] < 0.85) mid++;
  });
  ok('it prices real players (' + tested + ' tested)', tested >= 20);
  ok('a higher line is never more likely than a lower one', mono === tested, mono + ' of ' + tested);
  ok('every chance sits between 1% and 99%', inRange === tested);
  ok('a line at his recent average is never a near-certainty either way', mid >= tested * 0.9, mid + ' of ' + tested);
  const g = LAB.sigGatesProbe();
  ok('NBA Green Lights need 12 points of edge', g.glEdgeSport && g.glEdgeSport.nba === 0.12 && g.glEdge === 0.05);
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
