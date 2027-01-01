/* THE GHOST BEHIND A SCORING BAR (staging) - 1 Jan 2027
 *
 *   node tests/ghost_test.js
 *
 * Every ghost is worked out again here from the game logs: threes against threes taken, points
 * against what that many attempts usually bring him this season.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
const ok = (what, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + ' ' + String(extra === undefined ? '' : extra).slice(0, 400)); } };
const near = (a, b) => Math.abs(a - b) < 1e-6;
(async () => {
  for (const key of ['nba', 'nbl']) {
    const t = await boot(key); await t.focus(0); const { LAB, S, w } = t; LAB.bkForce(true); LAB.stagedForce(true);
    const L = S.idx.logsByName, season = Math.max(...Object.values(L).flat().map((r) => +r.Year)), bad = []; let pts = 0, thr = 0, star = null;
    for (const name of Object.keys(L)) {
      const rows = L[name].filter((r) => r.minutes == null || +r.minutes > 0).slice().sort((a, b) => (a.Date < b.Date ? 1 : -1)); if (rows.length < 3) continue;
      const ten = rows.slice(0, 10).reverse(), cur = rows.filter((r) => +r.Year === season && +r.minutes > 0 && r.fga != null);
      const tries = (r) => +r.fga + 0.44 * (+r.fta || 0), tot = cur.reduce((x, r) => x + tries(r), 0), per = cur.reduce((x, r) => x + (+r.points || 0), 0) / tot;
      const G = LAB.ghostProbe(key, 'points', name), T = LAB.ghostProbe(key, 'threes', name);
      if (G) { pts++; if (cur.length < 5 || tot < 40) bad.push(name + ' shown on too little'); if (!star || per * tot > star.n) star = { name, n: per * tot, G };
        G.g.forEach((g, i) => { if (ten.filter((r) => r.Date === ten[i].Date).length > 1) return; if (ten[i].fga == null ? g : (!g || g.n !== +ten[i].fga || !near(g.h, tries(ten[i]) * per))) bad.push(name + ' points ' + ten[i].Date); }); }
      else if (cur.length >= 5 && tot >= 40 && ten.some((r) => +r.fga)) bad.push(name + ' has no ghost');
      if (T) { thr++; T.g.forEach((g, i) => { if (g && ten.filter((r) => r.Date === ten[i].Date).length === 1 && (g.h !== +ten[i].threesAtt || g.h < (+ten[i].threes || 0))) bad.push(name + ' threes ' + ten[i].Date); }); }
    }
    ok(key + ': points and threes have ghosts', pts > 40 && thr > 40, pts + ' ' + thr); ok(key + ': every ghost matches the logs', !bad.length, bad.length + ': ' + bad.slice(0, 5).join('; '));
    ok(key + ': no ghost for other markets', ['rebounds', 'assists', 'pra', 'steals'].every((m) => LAB.ghostProbe(key, m, star.name) === null));
    const el = (h) => { const e = w.document.createElement('div'); e.innerHTML = h; return e; };
    const e = el(LAB.ppFormTab(key, star.name));
    ok(key + ': his profile draws it under points and threes only', e.querySelectorAll('.pf-pips.ghd').length === 2 && e.querySelectorAll('.gh-note').length === 2, e.querySelectorAll('.pf-pips.ghd').length);
    ok(key + ': it describes games played and gives no verdict', !/undefined|NaN|null/.test(e.innerHTML) && !/\b(due|regress|should|expect|edge|buy)\b/i.test([...e.querySelectorAll('.gh-note')].map((x) => x.textContent).join(' ')));
    LAB.stagedForce(false); ok(key + ': the live page is unchanged', LAB.ghostProbe(key, 'points', star.name) === null && !/class="gh/.test(LAB.ppFormTab(key, star.name)));
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.stack); process.exit(1); });
