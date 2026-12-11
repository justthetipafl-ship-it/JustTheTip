/* EDGES: HOW MUCH AS WELL AS HOW WELL (staging, 12 Dec 2026)
 *
 *   node tests/edges_share_test.js
 *
 * A zone edge was drawn from the percentage a defence allows. It now also carries the share of
 * shots the defence allows from there, each cut to the part that carries season to season, and
 * one figure that adds them. Every number is recomputed here from zones.json.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-6);
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, g = LAB.state.view.focus.g;
  const zf = S.data.zones, zp = S.data.zonePersist || {};
  if (!zf || !zf.defence) { console.log('  skip - no zone file'); process.exit(0); }
  const live = LAB.edProbe('nba', g.away, g.home);
  ok('the live layout carries no share strand', live.edges.concat(live.rest).every(r => r.pts100 == null && r.dShare == null));
  LAB.bkForce(true);

  const KS = zp.keepShare || { rim:0.644, paint:0.639, midRange:0.576, cornerThree:0.4, armsThree:0.585 };
  const zones = zf.zones, val = z => /Three/.test(z) ? 3 : 2;
  const lgShare = z => zf.league[z].att / zf.leagueShots;
  const lgPPS = zones.reduce((a, z) => a + lgShare(z) * zf.league[z].pct * val(z), 0);
  ok('an average shot in the league is worth about a point', lgPPS > 0.95 && lgPPS < 1.2, '(' + lgPPS.toFixed(3) + ')');

  let checked = 0, bad = [], threesIn = 0, opposed = 0, all = [];
  (S.data.fixture || []).slice(0, 30).forEach(x => [[x.away, x.home], [x.home, x.away]].forEach(([att, def]) => {
    const R = LAB.edProbe('nba', att, def);
    const dz = zf.defence[def] || zf.defence[Object.keys(zf.defence).find(k => k === def)];
    if (!dz) return;
    const tot = zones.reduce((a, z) => a + ((dz[z] || {}).att || 0), 0);
    R.edges.concat(R.rest).filter(r => r.kind === 'zone').forEach(r => {
      all.push(r); checked++;
      const z = r.part, dShare = dz[z].att / tot, sGap = (dShare - lgShare(z)) * 100, sCar = sGap * KS[z];
      const pctOk = (zp.keep[z] || 0) >= 0.25;
      const shareExp = (r.share != null ? r.share : lgShare(z)) + sCar / 100;
      const well = pctOk ? r.carries * val(z) * shareExp : 0, much = sCar * (zf.league[z].pct * val(z) - lgPPS);
      if (!near(r.dShare, dShare) || !near(r.shareGap, sGap) || !near(r.shareCarries, sCar) || !near(r.ptsWell, well) || !near(r.ptsMuch, much) || !near(r.pts100, well + much)) bad.push(def + ' ' + z);
      if (r.ptsWell * r.ptsMuch < 0) opposed++;
    });
    threesIn += R.edges.filter(r => /Three/.test(r.part)).length;
    // what is drawn says something; what is set aside does not
    R.edges.filter(r => r.kind === 'zone').forEach(r => { if (!(Math.abs(r.pts100) >= 0.3 || Math.abs(r.shareCarries) >= 1)) bad.push('drawn but quiet: ' + def + ' ' + r.part); });
    R.rest.filter(r => r.kind === 'zone' && (zp.keep[r.part] || 0) >= 0.25).forEach(r => { if (Math.abs(r.pts100) >= 0.3 || Math.abs(r.shareCarries) >= 1) bad.push('set aside but loud: ' + def + ' ' + r.part); });
    R.edges.filter(r => r.kind === 'action').forEach(r => { if (r.dShare != null || r.ptsMuch !== 0) bad.push('action with a share: ' + r.part); });
  }));
  ok('every zone row\'s share, kept share and both point figures match zones.json', checked > 50 && !bad.length, '(' + checked + ' rows; ' + bad.slice(0, 4).join('; ') + ')');
  ok('shares across a defence\'s five zones add to one', (() => { const R = LAB.edProbe('nba', g.away, g.home); const z = R.edges.concat(R.rest).filter(r => r.kind === 'zone'); return z.length === 5 && near(z.reduce((a, r) => a + r.dShare, 0), 1, 1e-6); })());
  const threes = all.filter(r => /Three/.test(r.part));
  ok('a three-point zone never scores on its percentage', threes.length > 0 && threes.every(r => r.ptsWell === 0 && r.pctCarries === false));
  ok('but can be drawn for the volume a defence allows', threesIn > 0, '(' + threesIn + ' three-point rows drawn across 30 games)');
  ok('the two strands can pull against each other, and then they net out', opposed > 0, '(' + opposed + ' of ' + checked + ')');
  ok('these are small numbers: the largest is under 4 points per 100 shots', Math.max(...all.map(r => Math.abs(r.pts100))) < 4, '(max ' + Math.max(...all.map(r => Math.abs(r.pts100))).toFixed(2) + ')');

  // the page
  LAB.bkMode('research'); await t.wait(300);
  const html = LAB.edgesProbe('nba', g), tx = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  ok('each zone row has a "How well" and a "How much" line', /How well/.test(tx) && (!/class="ed-kind">zone/.test(html) || /How much/.test(tx)));
  ok('the figure is in points per 100 shots', /pts per 100 shots/.test(tx));
  ok('the note says what was measured and that the numbers are small', /How much is the share of the shots against them/.test(tx) && /These are small numbers/.test(tx));
  ok('and still says three-point percentage allowed does not carry', /three-point percentage allowed does not carry at all/.test(tx));
  ok('it does not tell anyone who to back', /not who to back/.test(tx) && !/\b(back (him|them|it|the)|fade (him|them|it|the)|smart money)\b/i.test(tx));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
