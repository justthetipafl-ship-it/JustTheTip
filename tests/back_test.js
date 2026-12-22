/* WHO IS BACK (staging) - 23 Dec 2026
 *
 *   node tests/back_test.js
 *
 * A regular who has missed two or more and is expected back changes his team-mates' form as much as
 * his absence did. The page says so on their rows, lists him on the availability tab, and takes 5%
 * off their projections. Here one real regular's last three games are taken out of the logs, so
 * every number can be worked by hand from what is left.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
const ok = (what, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + ' ' + String(extra === undefined ? '' : extra).slice(0, 400)); } };
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S; LAB.bkForce(true); LAB.stagedForce(true); await t.wait(300);
  const all = S.data.gamelogs, yr = all.reduce((a, r) => String(r.Year) > a ? String(r.Year) : a, ''), day = (r) => String(r.Date).slice(0, 10);
  const cur = all.filter((r) => String(r.Year) === yr && +r.minutes > 0 && (r.st == null || +r.st === 2));
  const priced = new Set([].concat(S.data.odds.lines || [], S.data.odds.alt || []).map((o) => o.player)), listed = new Set((S.data.injury || []).map((r) => r.Player));
  // a regular, priced, not on the injury list, who played his team's last three
  let star = null, team = null, g0 = null, off = [];
  for (const g of S.data.fixture) for (const tm of [g.home, g.away]) {
    if (star) break;
    const dates = [...new Set(cur.filter((r) => r.Team === tm).map(day))].sort(); if (dates.length < 9) continue;
    const last3 = dates.slice(-3);
    for (const p of S.idx.players.filter((x) => x.team === tm && priced.has(x.name) && !listed.has(x.name))) {
      const h = cur.filter((r) => r.Player === p.name && r.Team === tm).sort((a, b) => day(a) < day(b) ? -1 : 1);
      if (last3.every((d) => h.some((r) => day(r) === d)) && h.slice(0, -3).slice(-10).reduce((a, r) => a + +r.minutes, 0) / Math.min(10, h.length - 3) >= 30 && h.length >= 9) { star = p.name; team = tm; g0 = g; off = last3; break; }
    }
  }
  ok('the data holds a regular to try it on', !!star); if (!star) { console.log('\n' + pass + ' passed, ' + (fail) + ' failed'); process.exit(1); }
  ok('nobody is back while he has not missed a game', !LAB.backProbe('nba', team).some((b) => b.name === star));
  const mate = [...new Set(cur.filter((r) => r.Team === team && r.Player !== star).map((r) => r.Player))].find((n) => { const h = cur.filter((r) => r.Player === n && r.Team === team), d = new Set(h.map(day)); return off.every((x) => d.has(x)) && h.length >= 9 && priced.has(n) && h.reduce((a, r) => a + +r.minutes, 0) / h.length > 15; });
  const p0 = LAB.modelProbe ? null : S.scoring.prob(S.idx.byName[mate], 'points', 12.5, null);
  S.data.gamelogs = all.filter((r) => !(r.Player === star && off.includes(day(r)) && String(r.Year) === yr));
  const B = LAB.backProbe('nba', team), b = B.find((x) => x.name === star);
  ok('take three games off him and he is expected back after missing 3', b && b.miss === 3 && b.maybe === false, JSON.stringify(B));
  // his team-mate's split, by hand
  const hs = S.data.gamelogs.filter((r) => String(r.Year) === yr && r.Team === team && +r.minutes > 0 && (r.st == null || +r.st === 2)), sd = new Set(hs.filter((r) => r.Player === star).map(day)), f0 = [...sd].sort()[0];
  const mh = hs.filter((r) => r.Player === mate && day(r) >= f0).sort((x, y) => day(x) < day(y) ? -1 : 1), av = (a) => (a.reduce((q, r) => q + +r.fga, 0) / a.length).toFixed(1);
  const wo = mh.filter((r) => !sd.has(day(r))), wi = mh.filter((r) => sd.has(day(r))), l5 = mh.slice(-5).filter((r) => !sd.has(day(r))).length;
  const only = B.length === 1 || B[0].name === star, note = LAB.backNoteProbe('nba', mate, team, 'points');
  ok('his team-mate\'s row says who is back and how his shots compare', !only || note === star + ' is expected back after missing 3. He was out for ' + (l5 === 5 ? 'all' : l5) + ' of ' + mate + '\u2019s last 5 games.' + (wi.length >= 3 ? ' Shots a game: ' + av(wo) + ' without him, ' + av(wi) + ' with.' : ''), note);
  ok('a rebounds row compares rebounds', !only || /Rebounds a game:/.test(LAB.backNoteProbe('nba', mate, team, 'rebounds')));
  ok('his own row does not', LAB.backNoteProbe('nba', star, team, 'points') === '');
  ok('nor does anybody\'s on the other side', !new RegExp(star).test(LAB.backNoteProbe('nba', [...new Set(cur.filter((r) => r.Team === (g0.home === team ? g0.away : g0.home)).map((r) => r.Player))][0], null, 'points')));
  const row = '<div class="gl-row"><button data-d="' + JSON.stringify({ key: 'nba', name: mate, mkt: 'points', line: 10.5, side: 'over', odds: 1.9, team }).replace(/"/g, '&quot;') + '"></button><div>x</div></div>';
  let R = LAB.roleRowsProbe('Streakers', [row]);
  ok('the note goes on the signal row', /role-note back-note/.test(R.keep.concat(R.held).join('')));
  const was = LAB.roleProbe('nba', mate); ok('and does not take the row out of the count', was ? true : R.keep.length === 1 && !R.held.length);
  const again = LAB.roleRowsProbe('Streakers', R.keep.concat(R.held)); ok('a row passed through twice carries it once', (again.keep.concat(again.held).join('').match(/back-note/g) || []).length === 1);
  const sec = LAB.backSectionProbe('nba', g0);
  ok('the availability tab lists him', /Who is back/.test(sec) && sec.includes(star + ' expected back') && /Missed the last 3/.test(sec), sec.slice(0, 200));
  ok('the model takes 5% off the team-mate and nothing off him', LAB.backTrimProbe('nba', mate) === 0.95 && LAB.backTrimProbe('nba', star) === 1);
  S.scoring.setTrim(null); const p1 = S.scoring.prob(S.idx.byName[mate], 'points', 12.5, null); S.scoring.setTrim(() => 0.95); const p2 = S.scoring.prob(S.idx.byName[mate], 'points', 12.5, null); S.scoring.setTrim(null);
  ok('which makes his over less likely', p2 < p1 && p1 === p0, [p0, p1, p2].join());
  // what the injury list says
  const inj = S.data.injury, put = (st) => { S.data.injury = (inj || []).filter((r) => r.Player !== star).concat([{ Team: team, Player: star, Status: st, Injury: 'Knee' }]); S.idx.injIdx = null; return LAB.backProbe('nba', team).find((x) => x.name === star); };
  ok('listed out, he is not back', !put('Out'));
  const dtd = put('Day-To-Day'); ok('day-to-day is only "may be back", and the model waits', dtd && dtd.maybe === true && (B.length > 1 || LAB.backTrimProbe('nba', mate) === 1));
  const der = put('Missed last 3 games (derived from box scores)'); ok('a list worked out from missed games cannot rule him out', der && !der.maybe);
  S.data.injury = inj; S.idx.injIdx = null;
  LAB.stagedForce(false); ok('none of it is on the live site yet', LAB.backProbe('nba', team).length === 0 && LAB.backSectionProbe('nba', g0) === '' && LAB.backTrimProbe('nba', mate) === 1);
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.stack); process.exit(1); });
