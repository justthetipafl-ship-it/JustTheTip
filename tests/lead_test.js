/* THE HEADLINE OF A RESEARCH PANEL (staging)
 *
 *   node tests/lead_test.js
 *
 * A panel opens on one sentence, four tiles and an opponent tile, with what was there before
 * folded under "More detail". Every tile is re-added here from the raw game logs, and the fold
 * must hide nothing from the page.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 260) : '')); }
}
const near = (a, b) => a != null && b != null && Math.abs(a - b) < 1e-6;
const strip = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
async function one(sport, tab, part, cols, played, mkt) {
  mkt = mkt || tab;
  console.log(sport.toUpperCase() + ' · ' + part);
  const t = await boot(sport); await t.focus(0);
  const LAB = t.LAB, S = t.S; LAB.bkForce(true);
  const logs = Array.isArray(S.data.gamelogs) ? S.data.gamelogs : [];
  const cs = Math.max(...logs.map(r => +r.Year || 0));
  const fx = S.data.fixture || [];
  let g = null, r = null, gi = -1;
  for (let i = 0; i < fx.length && !r; i++) {
    const rows = (LAB.bkProbe(sport, fx[i], mkt).rows || []);
    const x = rows.find(y => logs.filter(z => z.Player === y.name && +z.Year === cs && played(z)).length >= 8);
    if (x) { g = fx[i]; r = x; gi = i; }
  }
  if (!r) { console.log('  skip - no priced regular on the next games'); return; }
  const mine = logs.filter(z => z.Player === r.name && +z.Year === cs && played(z))
    .sort((a, b) => String(b.Date || '').localeCompare(String(a.Date || '')) || (+b.Week || 0) - (+a.Week || 0));
  const f = LAB.bkLeadProbe(sport, mkt, r, part);
  ok('the panel has a headline for ' + r.name + ' (' + mine.length + ' games)', f && f.tiles.length === cols.length && f.n === mine.length, f && JSON.stringify(f.tiles.map(x => x.label)));
  const avg = (rows, c) => rows.reduce((a, x) => a + (+x[c] || 0), 0) / rows.length;
  let bad = [];
  cols.forEach((c, i) => {
    const T = f.tiles[i], a = avg(mine, c), b = avg(mine.slice(0, 5), c);
    if (!near(T.season, a) || !near(T.l5, b) || !near(T.move, (b - a) / a)) bad.push(c + ': page ' + T.season + '/' + T.l5 + ' hand ' + a + '/' + b);
    // coloured only where a five-game swing can be read: he averages at least two of the thing
    const want = a < 2 || b < 0 ? '' : (b - a) / a >= 0.07 ? 'up' : (b - a) / a <= -0.07 ? 'down' : '';
    if (T.tone !== want) bad.push(c + ' tone ' + T.tone + ' want ' + want);
  });
  ok('each tile is his last 5 and his season from the raw logs, and its colour follows the 7% rule', bad.length === 0, bad.join('; '));
  ok('the opponent tile is coloured by thirds: softest third green, toughest third orange',
     !f.opp || f.opp.tone === (f.opp.rank <= f.opp.total / 3 ? 'up' : f.opp.rank > f.opp.total * 2 / 3 ? 'down' : ''), f.opp && JSON.stringify(f.opp));

  LAB.focus(sport, gi); LAB.bkMode('markets'); LAB.bkTab(tab); await t.wait(200);
  const id = [...t.app().innerHTML.matchAll(/LAB\.bkOpen\('([^']+)'\)/g)].map(m => m[1].replace(/&#39;/g, "'").replace(/\\'/g, "'")).find(x => x.endsWith('|' + r.name));
  if (!id) { console.log('  skip - his row is not on the page'); return; }
  LAB.bkX(part); LAB.bkOpen(id); await t.wait(250);
  let html = (/<div class="mk-x">([\s\S]*)/.exec(t.app().innerHTML) || [])[1] || '';
  const text = strip(html);
  ok('the panel opens on a sentence, tiles and a key', /class="mk-ld-say"/.test(html) && (html.match(/class="mk-lt/g) || []).length === f.tiles.length + (f.opp ? 1 : 0) && /class="mk-ld-key"/.test(html));
  ok('the sentence is about what changed, and tells nobody what to do', /Over his last \d games/.test(text) && !/\b(back|fade|lean|take the|bet the|value bet|lock)\b/i.test(strip((/<p class="mk-ld-say">([\s\S]*?)<\/p>/.exec(html) || [])[1])));
  ok('the rest is folded, not removed: it is still in the page under "More detail"', /class="mk-more" hidden(="")?>/.test(html) && />More detail</.test(html) && strip((/<div class="mk-more" hidden(?:="")?>([\s\S]*)/.exec(html) || [])[1]).length > 400);
  LAB.bkMore(part); await t.wait(150);
  html = (/<div class="mk-x">([\s\S]*)/.exec(t.app().innerHTML) || [])[1] || '';
  ok('pressing it opens the detail, and it stays open when the page redraws', /class="mk-more">/.test(html) && />Less detail</.test(html) && /aria-expanded="true"/.test(html));
  LAB.bkMore(part);
  // a panel with no headline spec is left exactly as it was
  LAB.bkX('why'); await t.wait(150);
  html = (/<div class="mk-x">([\s\S]*)/.exec(t.app().innerHTML) || [])[1] || '';
  ok('a panel that has no headline yet is not folded', !/class="mk-more"/.test(html) && !/class="mk-ld"/.test(html));
  LAB.bkX('form'); LAB.bkOpen(id);
}
async function rules() {
  console.log('WHAT GETS A PANEL, AND WHAT GETS A COLOUR');
  const t = await boot('nfl'); await t.focus(0);
  const LAB = t.LAB, S = t.S; LAB.bkForce(true);
  const logs = Array.isArray(S.data.gamelogs) ? S.data.gamelogs : [], cs = Math.max(...logs.map(r => +r.Year || 0));
  const tot = {}; logs.forEach(r => { if (+r.Year !== cs) return; const x = tot[r.Player] = tot[r.Player] || { car: 0, tgt: 0, att: 0 }; x.car += +r.rushAtt || 0; x.tgt += +r.targets || 0; x.att += +r.passAtt || 0; });
  const fx = S.data.fixture || [];
  let seen = { wr: 0, qb: 0 }, bad = [];
  for (let i = 0; i < fx.length && (seen.wr < 3 || seen.qb < 1); i++) {
    for (const [mkt, tab] of [['recYds', 'receiving'], ['passYds', 'passing']]) {
      const rows = LAB.bkProbe('nfl', fx[i], mkt).rows || []; if (!rows.length) continue;
      LAB.focus('nfl', i); LAB.bkMode('markets'); LAB.bkTab(tab); await t.wait(150);
      for (const r of rows.slice(0, 4)) {
        const id = [...t.app().innerHTML.matchAll(/LAB\.bkOpen\('([^']+)'\)/g)].map(m => m[1].replace(/&#39;/g, "'").replace(/\\'/g, "'")).find(x => x.endsWith('|' + r.name));
        if (!id || !tot[r.name]) continue;
        LAB.bkX('role'); LAB.bkOpen(id); await t.wait(150);
        const h = t.app().innerHTML, parts = [...((/<div class="mk-xr"[^>]*>([\s\S]*?)<\/div>/.exec(h) || [])[1] || '').matchAll(/bkX\('([a-z]+)'\)/g)].map(m => m[1]);
        const T = tot[r.name];
        if (mkt === 'recYds') { seen.wr++; if (parts.includes('ground') && T.car < 20) bad.push(r.name + ' has Ground on ' + T.car + ' carries'); }
        if (mkt === 'passYds') { seen.qb++; if (parts.includes('usage')) bad.push(r.name + ' (QB) has the skill-position Usage panel'); if (!parts.includes('arm') && T.att >= 50) bad.push(r.name + ' has no Arm'); }
        LAB.bkOpen(id);
      }
    }
  }
  if (seen.wr + seen.qb === 0) { console.log('  skip - no priced NFL receivers or quarterbacks on the next games'); return; }
  ok('10 Dec: a receiver gets no Ground panel on a handful of carries, and a quarterback no skill-position Usage (' + seen.wr + ' receivers, ' + seen.qb + ' QBs)', bad.length === 0, bad.join('; '));
}
(async () => {
  await rules();
  await one('nba', 'points', 'pts', ['points', 'fga', 'fta', 'minutes'], z => +z.minutes > 0 || +z.points > 0 || +z.fga > 0);
  await one('nfl', 'receiving', 'air', ['targets', 'tgtShare', 'airYds', 'snapPct'], z => +z.targets > 0 || +z.tgtShare > 0 || +z.airYds > 0 || +z.snapPct > 0, 'recYds');
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
