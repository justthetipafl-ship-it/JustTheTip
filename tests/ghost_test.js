/* THE GHOST BEHIND A BAR (live) - 1 Jan 2027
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
    LAB.stagedForce(null); ok(key + ': the live page has it', LAB.ghostProbe(key, 'points', star.name) !== null && /class="gh/.test(LAB.ppFormTab(key, star.name)));
  }
  { // NFL: catches against targets, receiving yards against what those targets usually bring him
    const t = await boot('nfl'); await t.focus(0); const { LAB, S, w } = t; LAB.bkForce(true); LAB.stagedForce(true);
    const L = S.idx.logsByName, season = Math.max(...Object.values(L).flat().map((r) => +r.Year)), bad = []; let c = 0, y = 0, star = null;
    for (const name of Object.keys(L)) {
      const rows = L[name].filter((r) => r.snapPct == null || +r.snapPct > 0).slice().sort((a, b) => b.Year - a.Year || b.Week - a.Week); if (rows.length < 3) continue;
      const ten = rows.slice(0, 10).reverse(), cur = rows.filter((r) => +r.Year === season && +r.targets > 0), tot = cur.reduce((x, r) => x + +r.targets, 0), per = cur.reduce((x, r) => x + (+r.recYds || 0), 0) / tot, twin = (r) => rows.filter((q) => q.Year === r.Year && q.Week === r.Week).length > 1;
      const C = LAB.ghostProbe('nfl', 'receptions', name), Y = LAB.ghostProbe('nfl', 'recYds', name);
      if (C) { c++; C.g.forEach((g, i) => { if (!twin(ten[i]) && g && (g.h !== +ten[i].targets || g.h < +ten[i].receptions)) bad.push(name + ' catches'); }); }
      if (Y) { y++; if (cur.length < 4 || tot < 15) bad.push(name + ' shown on too little'); if (!star || tot > star.tot) star = { name, tot };
        Y.g.forEach((g, i) => { if (!twin(ten[i]) && g && (g.n !== +ten[i].targets || !near(g.h, Math.max(0, g.n * per)))) bad.push(name + ' yards'); }); }
      else if (cur.length >= 4 && tot >= 15 && ten.some((r) => +r.targets)) bad.push(name + ' has no ghost');
    }
    ok('nfl: catches and yards have ghosts', c > 100 && y > 60, c + ' ' + y); ok('nfl: every ghost matches the logs', !bad.length, bad.length + ': ' + bad.slice(0, 5).join('; '));
    ok('nfl: no ghost for other markets', ['rushAtt', 'passYds', 'longRec', 'anytimeTd', 'points'].every((m) => LAB.ghostProbe('nfl', m, star.name) === null));
    const e = w.document.createElement('div'); e.innerHTML = LAB.ppFormTab('nfl', star.name);
    ok('nfl: his profile draws it under both', e.querySelectorAll('.pf-pips.ghd').length === 2 && /targets usually bring him/.test(e.textContent) && !/undefined|NaN|null/.test(e.innerHTML));
    let ru = 0, rb = null; const rbad = [];
    for (const name of Object.keys(L)) {
      const rows = L[name].filter((r) => r.snapPct == null || +r.snapPct > 0).slice().sort((a, b) => b.Year - a.Year || b.Week - a.Week), R = LAB.ghostProbe('nfl', 'rushYds', name);
      const cur = rows.filter((r) => +r.Year === season && +r.rushAtt > 0), tot = cur.reduce((x, r) => x + +r.rushAtt, 0), per = cur.reduce((x, r) => x + (+r.rushYds || 0), 0) / tot, ten = rows.slice(0, 10).reverse();
      if (!R) { if (cur.length >= 4 && tot >= 20 && ten.some((r) => +r.rushAtt)) rbad.push(name + ' has none'); continue; }
      ru++; if (cur.length < 4 || tot < 20) rbad.push(name + ' too little'); if (!rb || tot > rb.tot) rb = { name, tot };
      R.g.forEach((g, i) => { if (rows.filter((q) => q.Year === ten[i].Year && q.Week === ten[i].Week).length === 1 && (g.n !== +ten[i].rushAtt || !near(g.h, Math.max(0, g.n * per)))) rbad.push(name + ' ' + ten[i].Week); });
    }
    ok('nfl: every rushing ghost matches the logs', ru > 30 && !rbad.length, ru + ' ' + rbad.slice(0, 5).join('; '));
    ok('nfl: the note speaks of carries', /carries usually bring him/.test(LAB.ppFormTab('nfl', rb.name)));
    // the game on a profile is a way in
    const P = S.idx.playerTeam, fx = S.data.fixture, hb = []; let links = 0;
    Object.keys(P).filter((n, i) => i % 7 === 0).forEach((n) => { const d = w.document.createElement('div'); d.innerHTML = LAB.ppHeadLine('nfl', n, P[n]); const b = d.querySelector('.pp-go'); if (!b) { if (/Next:/.test(d.textContent)) hb.push(n + ' no link'); return; } links++;
      const g = fx[+/teamGo\('nfl',(\d+)\)/.exec(b.getAttribute('onclick'))[1]]; if (g.home !== P[n] && g.away !== P[n]) hb.push(n + ' wrong game'); });
    ok('a profile links to his own team\'s game', links > 20 && !hb.length, links + ' ' + hb.slice(0, 5).join('; '));
    LAB.player('nfl', rb.name); LAB.teamGo('nfl', 1); ok('opening it closes the profile and shows the game', !LAB.state.view.player && LAB.state.view.focus.g === fx[1]); await t.focus(0);
    LAB.stagedForce(null); ok('rushing and the link are not live yet', LAB.ghostProbe('nfl', 'rushYds', rb.name) === null && !/pp-go/.test(LAB.ppHeadLine('nfl', rb.name, P[rb.name]))); ok('nfl: the live page has it', LAB.ghostProbe('nfl', 'recYds', star.name) !== null && /class="gh/.test(LAB.ppFormTab('nfl', star.name)));
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.stack); process.exit(1); });
