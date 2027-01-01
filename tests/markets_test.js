/* THE MARKETS VIEW (bookmaker layout, staging)
 *
 *   node tests/markets_test.js
 *
 * A game drawn as market tabs, a section per market type and a row per priced player. Every
 * number on a row is re-derived here from the odds file and the game logs.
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
  const LAB = t.LAB, S = t.S, odds = S.data.odds;

  // ---- off by default away from /tests/, so the live page is untouched ---------------------------
  ok('the view is off on the live path', !/mk-tabs/.test(t.app().innerHTML));
  LAB.bkForce(true);

  // the game with the most points prices
  let g = null, rows = [];
  for (let i = 0; i < 12; i++) {
    LAB.focus('nba', i);
    const f = LAB.state.view.focus; if (!f) break;
    const r = LAB.bkProbe('nba', f.g, 'points').rows;
    if (r.length > rows.length) { rows = r; g = f.g; }
  }
  if (!g || rows.length < 4) { console.log('  skip - no NBA game has points prices posted right now'); process.exit(0); }
  LAB.focus('nba', (S.data.fixture || []).indexOf(g));
  await t.wait(300);
  let html = t.app().innerHTML;
  ok('with it on, a game opens on market tabs', /mk-tabs/.test(html) && /Points over\/under/.test(html), '(' + rows.length + ' players priced)');
  ok('and the Research switch is offered', /LAB\.bkMode\('research'\)/.test(html));

  // ---- one row, re-derived ----------------------------------------------------------------------
  const r = rows.find(x => x.ln && x.games >= 10) || rows[0];
  const teams = [g.home, g.away].map(x => String(x));
  ok('every row is a player in this game', rows.every(x => teams.indexOf(String(x.team)) >= 0));
  const mine = (odds.books || odds.lines).filter(o => o.player === r.name && o.market === 'points' && o.line === r.ln.line);
  const bestOver = Math.max(...mine.filter(o => o.over != null).map(o => +o.over));
  const bestUnder = Math.max(...mine.filter(o => o.under != null).map(o => +o.under));
  ok('the over is the best price at his line across the books', r.ln.over.price === bestOver, '(' + r.name + ' ' + r.ln.line + ' @ ' + bestOver + ')');
  ok('and so is the under', r.ln.under.price === bestUnder);
  {
    // the under is a price you can tap, and it goes to Check My Bet as an under on the line itself
    const before = (LAB.state.view.cmbLegs || []).length;
    LAB.bkLeg('nba', r.name, 'points', r.ln.line, 'under');
    await t.wait(50);
    const legs = LAB.state.view.cmbLegs || [], leg = legs[legs.length - 1];
    ok('tapping the under adds an under leg on that line', legs.length === before + 1 && leg && String(leg.side) === 'under' && +leg.line === +r.ln.line && JSON.stringify(leg).indexOf(r.name) > 0, JSON.stringify(leg).slice(0, 160));
    // one leg is a single bet: the slip offers the single check, and it opens already answered
    if (legs.length === 1) {
      const V = LAB.state.view;
      LAB.cmbClose && LAB.cmbClose();
      ok('with one leg the slip says "Check this bet", not multi', /Check this bet</.test(LAB.bkSlipProbe()) && !/Legs multiplied/.test(LAB.bkSlipProbe()));
      LAB.bkCheck(); await t.wait(50);
      ok('and it opens the Single check with that bet answered', V.cmbOpen && V.cmbMode === 'single' && V.cmbResult && V.cmbResult.leg && String(V.cmbResult.leg.side) === 'under' && +V.cmbResult.leg.line === +r.ln.line, V.cmbQ);
      LAB.cmbClose();
      LAB.bkLeg('nba', r.name, 'points', Math.ceil(r.ln.line)); await t.wait(50); LAB.cmbClose();
      ok('a second leg makes it a multi', (V.cmbLegs || []).length === 2 && /Check this multi</.test(LAB.bkSlipProbe()) && /Legs multiplied/.test(LAB.bkSlipProbe()));
      LAB.bkCheck(); await t.wait(50);
      ok('and the button then opens the Multi check', V.cmbOpen && V.cmbMode === 'multi');
      LAB.cmbClose(); LAB.bkUnleg(1);
    }
    LAB.bkUnleg((LAB.state.view.cmbLegs || []).length - 1);
  }
  ok('the book named is one that posts that price', mine.some(o => o.book === r.ln.over.book && +o.over === bestOver));

  const logs = (S.idx.logsByName[r.name] || []).filter(x => (+x.minutes || 0) > 0)
    .sort((a, b) => String(b.Date).localeCompare(String(a.Date)));
  const last5 = logs.slice(0, 5).map(x => +x.points || 0).reverse();
  ok('last five are his five most recent games, newest last', JSON.stringify(r.l5) === JSON.stringify(last5), '(' + last5.join(' ') + ')');
  const l10 = logs.slice(0, 10).map(x => +x.points || 0);
  ok('L10 counts games over the line', r.over10 === l10.filter(v => v > r.ln.line).length && r.n10 === l10.length);
  const cs = +S.data.meta.currentSeason;
  const now = logs.filter(x => +x.Year === cs && +x.st === 2).map(x => +x.points || 0);
  ok('season figures are this season only', r.games === now.length
     && Math.abs(r.avg - now.reduce((a, b) => a + b, 0) / now.length) < 1e-9
     && Math.abs(r.overAll - now.filter(v => v > r.ln.line).length / now.length) < 1e-9, '(' + now.length + ' games)');

  // ---- against tonight's opponent -------------------------------------------------------------------
  const oppAbbr = String(r.opp).toUpperCase();
  const vsLogs = logs.filter(x => String(x.Opp).toUpperCase() === oppAbbr).map(x => +x.points || 0);
  if (vsLogs.length) {
    ok('his record against tonight’s opponent is every game on file against them',
       r.vs && r.vs.n === vsLogs.length && Math.abs(r.vs.avg - vsLogs.reduce((a, b) => a + b, 0) / vsLogs.length) < 1e-9
       && r.vs.over === vsLogs.filter(v => v > r.ln.line).length, '(' + r.vs.over + '/' + r.vs.n + ' v ' + r.opp + ')');
    ok('and it is printed under his season line',
       html.indexOf('v ' + r.opp + ': <b>' + r.vs.over + '/' + r.vs.n + '</b> over, avg <b>' + r.vs.avg.toFixed(1) + '</b>') >= 0);
  } else ok('a player with no games against the opponent says so', r.vs === null && /no games on file/.test(html));

  // ---- the ladder --------------------------------------------------------------------------------
  const N = Object.keys(r.rung).map(Number).sort((a, b) => a - b)[1];
  const all = (odds.books || odds.lines).concat(odds.alt || [])
    .filter(o => o.player === r.name && o.market === 'points' && o.over != null && Math.ceil(+o.line) === N);
  ok('a rung is the best price for N+ across main and alternate lines',
     r.rung[N].price === Math.max(...all.map(o => +o.over)), '(' + N + '+ @ ' + r.rung[N].price + ')');
  ok('the ladder section is drawn with rung columns', /Points milestones/.test(html) && /<span>20\+<\/span>/.test(html));
  ok('with hit counts under the prices', /<small>\d+\/10<\/small>/.test(html));

  // ---- degen ------------------------------------------------------------------------------------
  const sig = LAB.bkProbe('nba', g, 'points').sig;
  const flagged = Object.keys(sig.by);
  if (flagged.length) {
    const who = flagged.find(n => rows.some(x => x.name === n));
    const tile = who && sig.by[who][0].replace(/&/g, '&amp;');
    ok('a flagged player carries his tile on his row', !who || new RegExp('<button type="button" class="mk-dg"[^>]*>' + tile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(html), '(' + (who || 'none priced') + ')');
    // the badge carries the tile's graded record, or says plainly that there is none yet
    const badges = html.match(/<button type="button" class="mk-dg"[^>]*>[\s\S]*?<\/button>/g) || [];
    ok('every badge says what the tile\'s record is', badges.length > 0 && badges.every(b => /aria-label="[^"]+: (\d+% of \d+ graded|record building · \d+|no graded record yet)\. Show the signal"/.test(b)), badges[0]);
    ok('a percentage on a badge is the one in its record', badges.every(b => { const m = /: (\d+)% of/.exec(b), u = /<u>(\d+)%<\/u>/.exec(b); return m ? (u && u[1] === m[1]) : !u; }));
    // the badge opens a panel: what the tile is, what it found for him, and its record
    const d = t.w.document, btn = d.querySelector('button.mk-dg'), dg = JSON.parse(btn.getAttribute('data-dg'));
    const fx = LAB.dgTipProbe(dg[0], dg[1], dg[2]);
    ok('the panel says what the tile looks for', fx.desc.length > 8, fx.desc);
    ok('the panel carries what the signal found for him', fx.bets.length > 0 && fx.bets.every(b => sig.list.some(x => x.name === dg[2] && x.title === dg[1] && x.bet === b)), JSON.stringify(fx.bets));
    btn.click();
    const pop = d.getElementById('dg-pop');
    ok('tapping a badge opens the panel', !!pop && pop.textContent.indexOf(dg[1]) === 0, pop && pop.textContent.slice(0, 80));
    ok('the panel names the player and has a way to the signal', !!pop && pop.textContent.includes(dg[2]) && /See the signal/.test(pop.textContent));
    btn.click();
    ok('tapping it again closes the panel', !d.getElementById('dg-pop'));
    btn.click(); d.querySelector('.dg-pop-go').click(); await t.wait(200);
    ok('See the signal lands on the Degen tab with the tile there', !d.getElementById('dg-pop') && [].some.call(d.querySelectorAll('.sig-ttl'), n => n.textContent === dg[1]));
    LAB.bkTab('points'); await t.wait(200);
    ok('the Degen tab counts them', new RegExp('Degen · ' + sig.n).test(html));
  }
  LAB.bkTab('degen'); await t.wait(200);
  ok('the Degen tab shows the game’s signals', /sig-tile/.test(t.app().innerHTML) || /No Degen signals/.test(t.app().innerHTML));

  // ---- other tabs and the way back -----------------------------------------------------------------
  LAB.bkTab('combos'); await t.wait(200);
  html = t.app().innerHTML;
  ok('Combos lists a section per market, later ones folded',
     (html.match(/class="mk-sec"/g) || []).length >= 4 && (html.match(/aria-expanded="false"/g) || []).length >= 3);
  LAB.bkTab('game'); await t.wait(200);
  ok('Game shows the match card', /bld-card|mo-/.test(t.app().innerHTML));
  LAB.bkMode('research'); await t.wait(300);
  ok('Research is the page as it was', !/mk-tabs/.test(t.app().innerHTML) && /bld-card/.test(t.app().innerHTML));
  LAB.bkMode('markets'); LAB.bkTab('points'); await t.wait(200);

  // ---- a row opens in place --------------------------------------------------------------------------
  html = t.app().innerHTML;
  ok('the desktop shell has a games rail and a slip rail', /class="mk-left"/.test(html) && /class="mk-right"/.test(html)
     && /mk-g on/.test(html) && t.w.document.body.classList.contains('mk-wide'));
  ok('no row is open to begin with', !/class="mk-x"/.test(html));
  LAB.bkOpen('points|ou|' + r.name); await t.wait(250);
  html = t.app().innerHTML;
  ok('tapping a player opens his research under his row', (html.match(/class="mk-x"/g) || []).length === 1 && /mk-bars/.test(html));
  const want = { pts: /True shooting|per 30 min|carries/, shoots: /Where he shoots from|BY QUARTER|By quarter/i, q: /Q1/, wo: /With|Without|per 36/i, books: /BOOK/ };
  for (const k of Object.keys(want)) {
    LAB.bkX(k); await t.wait(200);
    const m = /<div class="mk-x">([\s\S]*)/.exec(t.app().innerHTML);
    ok('  the ' + k + ' tab draws', !!m && want[k].test(m[1])
       // the section's own player picker is stripped: the row is the picker. Without keeps its
       // team-mate picker, which is a different choice.
       && (k === 'wo' || !/onchange="LAB\.(ptName|ddName|skName)\(/.test(m[1].slice(0, 6000))));
  }
  LAB.bkX('books'); await t.wait(200);
  const nBooks = mine.length;
  ok('Every book lists each book that posted his line', (t.app().innerHTML.match(/class="mk-bk"/g) || []).length >= nBooks, '(' + nBooks + ')');
  LAB.bkX('form'); LAB.bkOpen('points|ou|' + r.name); await t.wait(200);
  ok('tapping again closes it', !/class="mk-x"/.test(t.app().innerHTML));
  const sig2 = LAB.bkProbe('nba', g, 'points').sig;
  ok('the signals rail names the bet as well as the tile', (sig2.list || []).length === 0 || sig2.list.some(x => x.bet), '(' + ((sig2.list || [])[0] || {}).bet + ')');

  // ---- the home page -----------------------------------------------------------------------------------
  LAB.focus(null); await t.wait(1500);
  let home = t.app().innerHTML;
  const hp = LAB.bkHomeProbe();
  const nNba = (hp.sports.live.find(x => x.k === 'nba') || { games: [] }).games.length;
  // with every sport on, a sport shows its next six and a button to the rest (12 Dec 2026)
  ok('the home page is a card per game coming up, six a sport', /NBA · Coming up/.test(home) && (home.match(/class="mk-card"/g) || []).length >= Math.min(6, nNba) && nNba > 0 && (nNba <= 6 || /All \d+ NBA games/.test(home)), '(' + nNba + ' NBA games)');
  ok('with the same rails as the game page', /class="mk-left"/.test(home) && /class="mk-right"/.test(home) && /Check My Bet/.test(home));
  ok('the old sport toggles and day bands are not drawn', !/class="sports"/.test(home) && !/class="dayband"/.test(home));
  ok('a card for this game shows how many players are priced', />\d+<\/b> players priced/.test(home));
  LAB.bkSport('nba'); await t.wait(300);
  home = t.app().innerHTML;
  ok('choosing a sport shows only that sport', (home.match(/class="mk-hs"/g) || []).length === 1 && (home.match(/class="mk-card"/g) || []).length === nNba);
  // ---- the Degen Crew in the same shell ------------------------------------------------------------
  LAB.bkSport(null); LAB.tab('crew'); LAB.crewSport('nba'); await t.wait(1500);
  let crew = t.app().innerHTML;
  ok('the Degen Crew sits in the same shell', /class="mk-shell"/.test(crew) && /class="mk-left"/.test(crew) && !/class="mk-card"/.test(crew));
  const navTiles = [...crew.matchAll(/class="mk-g[^"]*" onclick="LAB\.crewOpen\('(u:[^']+)'\)">([^<]+)<span>(\d+)<\/span>/g)];
  ok('its left rail lists every tile with how many signals it has', navTiles.length >= 3, '(' + navTiles.length + ' tiles)');
  ok('and the grid is still there, each tile with its record where one exists', /class="ct-grid"/.test(crew));
  if (navTiles.length) {
    const [, id, title, n] = navTiles.find(m => +m[3] > 0) || navTiles[0];
    LAB.crewOpen(id.replace(/&#39;/g, "'").replace(/\\'/g, "'")); await t.wait(600);
    crew = t.app().innerHTML;
    ok('choosing a tile in the rail opens it in the middle', /mk-g on[^>]*crewOpen/.test(crew) && crew.indexOf('sig-ttl">' + title) >= 0
       && (crew.match(/class="crew-row"/g) || []).length > 0, '(' + title + ', ' + n + ')');
    LAB.crewOpen(null);
  }
  // ---- Results, Live Tips, Odds and Stats: the same shell, their own content -------------------------
  LAB.crewSport('all');
  const railOf = h => { const m = /<aside class="mk-left"[^>]*>([\s\S]*?)<\/aside>/.exec(h); return m ? m[1] : ''; };
  LAB.tab('odds'); LAB.bkOddsSport('nba'); await t.wait(600);
  let pg = t.app().innerHTML;
  ok('Odds: one sport at a time, its markets in the rail', /class="mk-main mk-odds"/.test(pg) && /LAB\.mkt\('nba','points'\)/.test(railOf(pg))
     && (pg.match(/class="od-hd odn"/g) || []).length === 1);
  // (the table itself is covered by tests/odds_page_test.js)
  const firstRow = (/class="od-nm"[^>]*><b>([^<]+)/.exec(pg) || [])[1];
  LAB.mkt('nba', 'rebounds'); await t.wait(300);
  ok('choosing a market in the rail changes the table', /mk-g on" onclick="LAB\.mkt\('nba','rebounds'\)/.test(t.app().innerHTML) && !!firstRow);
  LAB.mkt('nba', 'points');
  LAB.tab('stats'); LAB.stSport('nba'); await t.wait(600);
  pg = t.app().innerHTML;
  ok('Stats: sports and views in the rail, the page in the middle', /class="mk-main mk-stats"/.test(pg)
     && /LAB\.stMode\('teams'\)/.test(railOf(pg)) && /LAB\.stSport\('nba'\)/.test(railOf(pg)));
  LAB.tab('results'); await t.wait(1200);
  pg = t.app().innerHTML;
  ok('Results: sport and period in the rail', /class="mk-main mk-res"/.test(pg) && /LAB\.resPeriod\('30'\)/.test(railOf(pg))
     && /LAB\.resSport\('all'\)/.test(railOf(pg)) && /JustTheTip <b>Results/.test(pg));
  LAB.tab('tips'); await t.wait(600);
  pg = t.app().innerHTML;
  ok('Live Bets: in the shell, with its own page', /class="mk-shell"/.test(pg) && /Live bets/.test(pg) && /LAB\.tipSport\('all'\)/.test(railOf(pg)));
  ok('every one of them carries the slip', /Check My Bet/.test(pg));
  LAB.bkForce(false); LAB.tab('odds'); await t.wait(300);
  ok('and with the new layout off, a tab is the page it always was', !/class="mk-shell"/.test(t.app().innerHTML) && /class="od-hd"/.test(t.app().innerHTML));
  LAB.bkForce(true);
  LAB.tab('fixture'); LAB.focus('nba', (S.data.fixture || []).indexOf(g)); await t.wait(400);

  // ---- a tapped price becomes a leg ----------------------------------------------------------------
  const before = (LAB.state.view.cmbLegs || []).length;
  LAB.bkLeg('nba', r.name, 'points', N); await t.wait(400);
  const legs = LAB.state.view.cmbLegs || [];
  ok('tapping a price adds that leg to Check My Bet', legs.length === before + 1, '(' + r.name + ' ' + N + '+)');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
