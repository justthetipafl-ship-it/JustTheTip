/* THE RESEARCH TABS AND THE MATCH REPORT (staging, 11 Dec 2026)
 *
 *   node tests/research_test.js
 *
 * Holds down the audit's fixes: the mismatch table that replaced the two webs, the main line on the
 * Radar, away-first ordering, the tabs that were dropped, the strip at the top, the NHL and NBL
 * boards, players against this opponent, and what the match report now carries.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, V = LAB.state.view; LAB.bkForce(true);
  const load = async sp => { V.active[sp] = true; LAB.bkSport(null); LAB.tab('crew'); LAB.crewSport(sp);
    for (let i = 0; i < 40; i++) { await t.wait(500); if (!/Loading /.test(t.app().innerHTML)) break; } };
  const gameOf = sp => { const fx = LAB.state.sports[sp].data.fixture || []; return Math.max(0, fx.findIndex(g => g && g.home && g.away)); };

  // ---- Attack v Defence is a table ------------------------------------------------------------
  const M = LAB.mismatchProbe('nba', gameOf('nba'));
  ok('NBA: the tab is a table of rows, not two webs', M && M.away.length >= 3 && /class="mm"/.test(M.html) && !/avd-svg/.test(M.html), M && M.away.length + ' rows');
  ok('rows run biggest gap first', M.away.every((r, i) => !i || Math.abs(r.gap) <= Math.abs(M.away[i - 1].gap) + 1e-9));
  ok('a row leans only when the ranks are a third of the league apart',
     M.away.concat(M.home).every(r => (r.lean === 'even') === (Math.abs(r.gap) < 0.34)));
  ok('the lean follows the ranks: a better-ranked attack leans to the attack',
     M.away.concat(M.home).every(r => r.lean === 'even' || (r.lean === 'att') === (r.A.rank < r.D.rank)));

  await load('nfl');
  const N = LAB.mismatchProbe('nfl', gameOf('nfl'));
  const sk = N && N.away.concat(N.home).find(r => r.k === 'sacks');
  if (!sk) console.log('  skip sacks - no sacks column in this data');
  else {
    ok('NFL: sacks are labelled "Sacks taken" and "made", never bare', /Sacks taken/.test(N.html) && /most made/.test(N.html) && !/>Sacks</.test(N.html));
    ok('and ranked the right way round: fewer taken is the better attack', sk.inv === true);
  }

  // ---- the Radar's price is the main line -----------------------------------------------------
  const S = LAB.state.sports.nfl, od = (S.data.odds || {});
  const rowsAll = (od.lines || []).concat(od.alt || []);
  const cnt = {}; rowsAll.forEach(r => { if (r && r.player && r.market && r.over != null) { const k = r.player + '|' + r.market; (cnt[k] = cnt[k] || new Set()).add(r.line); } });
  const many = Object.keys(cnt).filter(k => cnt[k].size >= 4).slice(0, 25);
  let checked = 0, below = 0, bad = [];
  many.forEach(k => { const [nm, mk] = k.split('|'); const p = LAB.mainPriceProbe('nfl', nm, mk); if (!p.main) return; checked++;
    const top = Math.max(...cnt[k]);
    if (p.main.line < top) below++; else bad.push(k + ' main ' + p.main.line + ' top ' + top); });
  ok('the main line is never the furthest rung of a ladder (' + checked + ' ladders of 4+ lines)', checked > 0 && bad.length === 0, bad.slice(0, 3).join('; '));

  // ---- tabs ------------------------------------------------------------------------------------
  await t.focus(gameOf('nba')); LAB.bkMode('research'); await t.wait(1500);
  const tabs = k => LAB.resTabsProbe(k, 'nba');
  ok('NBA Players: no "Everyone" tab', !tabs('player').includes('Everyone'), tabs('player').join(', '));
  ok('NBA Team: Pace and Rest are one tab', tabs('team').includes('Pace & rest') && !tabs('team').includes('Rest'), tabs('team').join(', '));
  const sc = tabs('score');
  ok('NBA Scoring: no second player page, and it opens on a board, not The Floor', !sc.includes('Player') && sc[0] === 'Points', sc.join(', '));
  // 13 Dec 2026: the card was ten tabs, four of them not about points; it is two cards now
  ok('NBA Scoring holds only what is about points, in this order', sc.join(', ') === 'Points, Threes, Shot types, The Floor, First quarter, First basket', sc.join(', '));
  const stt = tabs('stat');
  ok('NBA Stat lines holds the rest, with a Combos board', stt.join(', ') === 'Assists, Rebounds, Combos, Doubles, Steals & blocks', stt.join(', '));
  {
    const h0 = t.app().innerHTML;
    ok('both cards are on the page, Scoring first', /id="score-panel"/.test(h0) && /id="stat-panel"/.test(h0) && h0.indexOf('id="score-panel"') < h0.indexOf('id="stat-panel"'));
    LAB.cardSrc('score', 'q1'); await t.wait(400);
    const q = t.w.document.querySelector('#score-panel .nbb-q1');
    ok('First quarter is a board, one row a player, with no chips', !!q && q.querySelectorAll('.nbb-row:not(.nbb-hd)').length >= 4 && !t.w.document.querySelector('#score-panel .gl-chip'));
    ok('its share is not coloured', !!q && !q.querySelector('.pos, .neg, .good, .bad'));
    LAB.cardSrc('score', 'first'); await t.wait(400);
    const fb = t.w.document.querySelectorAll('#score-panel .nbb-fb');
    ok('First basket is a board for each team, with no bars', fb.length === 2 && !t.w.document.querySelector('#score-panel .pa-bar'));
    LAB.cardSrc('score', 'acts'); await t.wait(400);
    const sel = t.w.document.querySelector('#score-panel select.gg-sel');
    // only when the books have priced somebody in this game: on a day with no prices up yet it
    // opens on the busiest player, as it always did (this failed on live data, 15 Dec 2026)
    const anyPriced = !!sel && [...sel.options].some(o => / priced$/.test(o.textContent));
    ok('Shot types opens on a priced player when there is one', !sel || !anyPriced || / priced$/.test(sel.options[sel.selectedIndex].textContent), sel ? sel.options[sel.selectedIndex].textContent : '');
    LAB.cardSrc('stat', 'play'); await t.wait(300);
    const row = t.w.document.querySelector('#stat-panel .nbb-row:not(.nbb-hd)');
    row.click(); await t.wait(500);
    ok('tapping a row on Stat lines opens his profile under that board', /Tap the row again to close/.test(t.w.document.querySelector('#stat-panel').textContent) && !!t.w.document.querySelector('#stat-panel .nbb-row.on'));
    LAB.state.view.nbSel = null; LAB.cardSrc('score', 'pts'); await t.wait(300);
    LAB.bkForce(false); await t.wait(500);
    const old = LAB.resTabsProbe('score', 'nba');
    ok('the old layout keeps its one Scoring card and its tab names', !t.w.document.querySelector('#stat-panel') && old.includes('Playmaking') && old.includes('Steals & Blocks') && old.includes('From Deep') && !old.includes('Combos'), old.join(', '));
    LAB.bkForce(true); LAB.bkMode('research'); await t.wait(600);
  }
  const html = t.app().innerHTML;
  ok('the signal tiles are not repeated under the Research cards', !/class="sig-ttl">Streakers</.test(html) && !/class="sig-ttl">Elite Matchups</.test(html));
  // the Multi builder is its own view in the new layout (12 Dec 2026), so Research no longer ends on it
  ok('the build card is not at the foot of Research in the new layout', !/id="build-panel"/.test(html));
  ok('the strip is at the top of Research', /class="rb"/.test(html) && html.indexOf('class="rb"') < html.indexOf('id="match-panel"'));

  // ---- the strip -------------------------------------------------------------------------------
  const B = LAB.resBriefProbe('nba', gameOf('nba'));
  ok('the strip has at most five lines and each opens somewhere', B.length >= 1 && B.length <= 5 && B.every(f => f.tag && f.txt && (f.kind ? f.src : true)), B.map(f => f.tag).join(', '));
  ok('no line is a recommendation', B.every(f => !/\b(back|fade|bet on|take the|value)\b/i.test(f.txt)));
  const form = B.find(f => f.tag === 'Form');
  ok('a form line never quotes a swing over 150%', !form || !/[+−](1[6-9]\d|[2-9]\d\d)%/.test(form.txt), form && form.txt);

  // ---- head to head: away on the left ----------------------------------------------------------
  LAB.cardSecOpen('match', 'h2h'); await t.wait(600);
  const g = LAB.state.view.focus.g, headL = (t.app().innerHTML.match(/h2h-head"><span>([^<]+)</) || [])[1];
  ok('Head to head names the away side first, like the header', !!headL && headL !== g.home && (headL === g.away || g.away !== g.home), headL + ' (away ' + g.away + ', home ' + g.home + ')');
  ok('"par" is spelt out', !/>par</.test(html));

  // ---- NHL and NBL boards ----------------------------------------------------------------------
  for (const sp of ['nhl', 'nbl']) {
    await load(sp);
    const R = LAB.resBoardProbe(sp, gameOf(sp));
    if (!R) { console.log('  skip ' + sp + ' board - nobody with time on file in this data'); continue; }
    ok(sp.toUpperCase() + ': Research has a ' + (R.ice ? 'ice time' : 'minutes') + ' board', R.n >= 4 && R.ice === (sp === 'nhl') && /nbb-res/.test(R.html), R.n + ' players');
  }

  // ---- players against this opponent -----------------------------------------------------------
  const P = LAB.playerMeetingsProbe('nfl', gameOf('nfl'));
  ok('a player is listed only with two or more games against them', P.every(r => r.games >= 2 && r.stats.every(s => s.n >= 2)), P.length + ' players');
  ok('and only on a market he averages at least one of', P.every(r => r.stats.every(s => s.base >= 1)));

  // ---- the match report ------------------------------------------------------------------------
  await t.focus(gameOf('nba')); LAB.bkMode('report'); await t.wait(1500);
  const rep = t.app().innerHTML;
  ok('the report opens with the strip', /class="rb"/.test(rep));
  ok('and carries where the matchup leans', /Where the matchup leans/.test(rep));
  ok('and the tempo', /Tempo/.test(rep) && /possessions/.test(rep));
  const hasInj = (LAB.state.sports.nba.data.injury || []).length > 0;
  ok('and who is not playing, where the injury list has anyone', !hasInj || /Who is not playing/.test(rep) || !LAB.resBriefProbe('nba', gameOf('nba')).some(f => f.tag === 'Out' && !/Nobody/.test(f.txt)));
  ok('it still has form, the last game and the movers', /Recent form/.test(rep) && /Last time out/.test(rep));
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
