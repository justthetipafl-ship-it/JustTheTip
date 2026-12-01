/* NBA: everything added for the new sport, none of which had a test.
 *   - the sport loads at all
 *   - the Scoring tab is reachable (it was hard-restricted to NFL, so the profile was unreachable)
 *   - quarters and zones load, and their numbers are sane against known basketball
 *   - the signal band produces double and triple doubles
 */
const { boot, ok, done } = require('./harness');

(async () => {
  const t = await boot('nba');
  await t.focus(0);
  const LAB = t.LAB, S = t.S;

  ok('nba loads players and fixtures',
     (S.data.players || []).length > 300 && (S.data.fixture || []).length > 500,
     '(' + (S.data.players || []).length + ' players, ' + (S.data.fixture || []).length + ' fixtures)');

  // --- shot zones ------------------------------------------------------------------------------
  // The league figures are the check that matters: the hoop origin was wrong once and every zone
  // was quietly misclassified while still looking plausible.
  const z = S.data.zones;
  ok('zones load', !!(z && z.players && z.players.length), z && z.players ? '(' + z.players.length + ')' : '(absent)');
  if (z && z.league) {
    const rim = z.league.rim && z.league.rim.pct;
    const mid = z.league.midRange && z.league.midRange.pct;
    const corner = z.league.cornerThree && z.league.cornerThree.pct;
    ok('league shoots ~65% at the rim', rim > 0.60 && rim < 0.72, '(' + Math.round(rim * 100) + '%)');
    ok('mid-range is the worst shot', mid < rim && mid < corner, '(' + Math.round(mid * 100) + '%)');
    ok('corner threes beat above the break',
       corner > (z.league.armsThree && z.league.armsThree.pct),
       '(' + Math.round(corner * 100) + '% v ' + Math.round(z.league.armsThree.pct * 100) + '%)');
  }

  // --- quarters --------------------------------------------------------------------------------
  const q = S.data.quarters;
  ok('quarters load', !!(q && q.players && q.players.length), q && q.players ? '(' + q.players.length + ' rows)' : '(absent)');
  if (q && q.players) {
    // Q1-Q4 must sum to a little UNDER the season average: overtime is excluded on purpose. A sum
    // ABOVE it means the denominator is wrong, which is exactly the bug the first version had.
    /* LIKE WITH LIKE. This used to compare the quarter sums against players.json, which is the
       CURRENT season only, while quarters.json pools the seasons it names - so in November it
       set 75 games of quarters against a dozen games of average and found nobody to check. The
       average is taken here from the game logs of the same seasons the quarters were built on. */
    const byName = {}, qGames = {};
    q.players.forEach(r => { byName[r.name] = (byName[r.name] || 0) + (r.points || 0); qGames[r.name] = r.games; });
    const seasons = (q.seasons || []).map(String);
    const logs = (S.idx && S.idx.logsByName) || {};
    let over = 0, checked = 0;
    Object.keys(byName).forEach(n => {
      /* The floor was 40 games when the file pooled two seasons. It is one season now, so the
         floor is ten: the comparison is a sum against the same games' average, which holds at
         any sample - the floor only keeps out players with a handful of appearances. */
      if ((qGames[n] || 0) < 10 || !logs[n]) return;
      const rows = logs[n].filter(r => seasons.indexOf(String(r.Year || r.year)) >= 0 && (+r.minutes || 0) > 0);
      if (rows.length < 10) return;
      const avg = rows.reduce((a, r) => a + (+r.points || 0), 0) / rows.length;
      if (avg <= 15) return;
      checked++;
      if (byName[n] > avg * 1.02) over++;
    });
    ok('no player sums above his season average', over === 0 && checked > 20,
       '(' + checked + ' checked, ' + over + ' over)');
  }

  // --- the Scoring tab -------------------------------------------------------------------------
  const name = (S.data.players || []).slice().sort((a, b) => b.points - a.points)[0].name;
  LAB.player('nba', name);
  await t.wait(600);
  const html0 = t.app().innerHTML;
  ok('the player page offers a Scoring tab', /Scoring/.test(html0), '(' + name + ')');
  LAB.ppTab('profile');
  await t.wait(600);
  const html = t.app().innerHTML;
  ok('the scoring profile renders a shooting line', /True shooting/.test(html));
  ok('and the zone split', /Where he shoots from/.test(html));

  /* THE Q1 PANE LEAVES OUT PLAYERS WHO ARE RULED OUT. It used to list them - Curry and Butler led
     the Warriors' first-quarter board on a night both were Out. Rule the pane's own first player
     out and he has to go. */
  {
    const g1 = t.LAB.state.view.focus && t.LAB.state.view.focus.g;
    const strip = (h) => String(h || '').replace(/<[^>]*>/g, ' ');
    const before = g1 ? t.LAB.cardPaneProbe('score', 'nba', g1, 'q1') : '';
    const first = (before.match(/LAB\.player\('nba','([^']+)'\)/) || [])[1];
    if (before && first) {
      const P = (S.idx.byName || {})[first.replace(/\\'/g, "'")] || {};
      const keep = S.data.injury;
      S.data.injury = (keep || []).concat([{ Player: P.name || first, Team: P.team, Status: 'Out', Injury: 'test' }]);
      if (S.idx) { delete S.idx.inj; delete S.idx.injIdx; }
      const after = t.LAB.cardPaneProbe('score', 'nba', g1, 'q1');
      ok('a player ruled out is not on the Q1 board (' + (P.name || first) + ')',
         strip(after).indexOf(P.name || first) < 0 || after === '');
      S.data.injury = keep;
      if (S.idx) { delete S.idx.inj; delete S.idx.injIdx; }
    } else ok('(no Q1 board for this fixture today)', true);
  }

  done();
})().catch(e => { console.log('  FAIL harness threw: ' + e.message.slice(0, 160)); process.exit(1); });
