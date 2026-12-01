/* FIRST-QUARTER MINUTES
 *
 *   node tests/q1min_test.js
 *
 * quarters.json carried what a player produced in each period and nothing about how long he was
 * out there for it. nba/build_nba_quarters.py now rebuilds the floor from substitutions and cuts
 * each stint at the period boundaries. This checks the file against basketball, and the page
 * against the file - including that a file built BEFORE minutes existed still draws what it
 * always drew and invents nothing.
 */
const { boot } = require('./harness');

let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}

(async () => {
  const t = await boot('nba');
  await t.focus(0);
  const LAB = t.LAB, S = t.S;
  const q = S.data.quarters;
  const rows = (q && q.players) || [];
  const withMin = rows.filter(r => r.min != null);
  if (!withMin.length) {
    console.log('  skip - quarters.json has no minutes yet (built before the minutes build ran)');
    process.exit(0);
  }

  // --- the file ---------------------------------------------------------------------------------
  ok('every row carries minutes', withMin.length === rows.length, '(' + withMin.length + '/' + rows.length + ')');
  ok('no period is longer than twelve minutes',
     rows.every(r => r.min >= 0 && r.min <= 12 && (r.minNow == null || r.minNow <= 12)
                  && (r.minL5 == null || r.minL5 <= 12)));
  ok('on the floor never exceeds games tracked', rows.every(r => r.on <= r.minGames));
  const mc = q.minutesCheck;
  ok('the rebuild is checked against the box score, and lands inside a minute',
     !!mc && mc.playerGames > 1000 && mc.avgGapMin < 1, mc ? '(' + mc.avgGapMin + ' min over ' + mc.playerGames + ')' : '');

  /* Four quarters of minutes must add up to roughly his minutes a game. The box-score average
     includes overtime, so the sum sits at or a touch under it. */
  const by = {};
  rows.forEach(r => { (by[r.name] = by[r.name] || {})[r.period] = r; });
  const logs = S.idx.logsByName || {};
  let n = 0, near = 0;
  Object.keys(by).forEach(name => {
    const d = by[name];
    if (!(d[1] && d[2] && d[3] && d[4]) || !(d[1].gamesNow >= 10)) return;
    // the same games minNow is built on: this season, regular season
    const lg = (logs[name] || []).filter(r => (+r.minutes || 0) > 0 && String(r.Year) === String(mc.nowSeason) && +r.st === 2);
    if (lg.length < 10) return;
    const avg = lg.reduce((a, r) => a + (+r.minutes || 0), 0) / lg.length;
    const sum = d[1].minNow + d[2].minNow + d[3].minNow + d[4].minNow;
    n++;
    if (Math.abs(sum - avg) <= 1.5) near++;
  });
  ok('Q1-Q4 minutes add up to his minutes a game', n >= 50 && near / n >= 0.95, '(' + near + '/' + n + ')');

  /* Starters play most of the first quarter and bench players do not: if the split were being
     assigned to the wrong period this is where it would show. */
  const P = S.data.players || [];
  const q1 = name => (by[name] || {})[1];
  const st = P.filter(p => p.starterPct >= 0.9 && q1(p.name) && q1(p.name).gamesNow >= 10).map(p => q1(p.name).minNow);
  const bn = P.filter(p => p.starterPct <= 0.1 && q1(p.name) && q1(p.name).gamesNow >= 10).map(p => q1(p.name).minNow);
  const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  ok('regular starters average far more of the first than bench players',
     st.length >= 20 && bn.length >= 20 && mean(st) > 8 && mean(bn) < 5 && mean(st) > mean(bn) + 4,
     '(' + mean(st).toFixed(1) + ' v ' + mean(bn).toFixed(1) + ')');

  // --- the page ---------------------------------------------------------------------------------
  const star = P.filter(p => q1(p.name) && q1(p.name).gamesNow >= 10)
                .sort((a, b) => q1(b.name).minNow - q1(a.name).minNow)[0];
  const pr = LAB.q1MinProbe('nba', star.name);
  ok('the page reads this season once there are three games of it',
     pr.pick[0] && pr.pick[0].now === true && pr.pick[0].min === q1(star.name).minNow);
  ok('last five shown beside it', pr.pick[0].l5 === q1(star.name).minL5);
  ok('presence is games on the floor, not games with a stat',
     Math.abs(pr.presence - q1(star.name).on / q1(star.name).minGames) < 1e-9);
  ok('the By-quarter table prints the minutes', pr.html.indexOf(q1(star.name).minNow.toFixed(1) + ' min') >= 0);

  const sec = LAB.sectionHtmlProbe('nba', 'q1') || '';
  ok('the Q1 tab shows minutes and a per-minute rate', / min/.test(sec) && /pts\/min/.test(sec));
  ok('the file is this season alone once it is deep enough',
     (q.seasons || []).length === 1 && String(q.seasons[0]) === String(mc.nowSeason), '(' + (q.seasons || []).join(',') + ')');

  // a player short of three games this season falls back to the pooled figure
  const thin = Object.assign({}, q1(star.name), { gamesNow: 2 });
  const realRows = q.players;
  q.players = realRows.map(r => (r.name === star.name && r.period === 1) ? thin : r);
  S.idx.qIdx = null; S.idx.q1x = null;
  const pr2 = LAB.q1MinProbe('nba', star.name);
  ok('under three games this season it uses the pooled figure and says so',
     pr2.pick[0].now === false && pr2.pick[0].min === thin.min && pr2.pick[0].l5 === null);

  // a file from before minutes existed: nothing invented, the old presence still works
  q.players = realRows.map(r => {
    const c = Object.assign({}, r);
    ['min', 'on', 'minGames', 'minNow', 'gamesNow', 'minL5'].forEach(k => delete c[k]);
    return c;
  });
  S.idx.qIdx = null; S.idx.q1x = null;
  const pr3 = LAB.q1MinProbe('nba', star.name);
  const old = q.players.find(r => r.name === star.name && r.period === 1);
  ok('a file without minutes draws no minutes', pr3.pick.every(x => x === null) && pr3.html.indexOf(' min</span>') < 0);
  ok('and presence falls back to the old measure', Math.abs(pr3.presence - old.activeIn / old.games) < 1e-9);
  q.players = realRows; S.idx.qIdx = null; S.idx.q1x = null;

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
