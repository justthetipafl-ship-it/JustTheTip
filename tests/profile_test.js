/* THE PLAYER AND TEAM PROFILES (bookmaker layout, staging)
 *
 *   node tests/profile_test.js
 *
 * The audit of 11 Dec 2026 found the player profile opening on the wrong market and the wrong
 * line, leading with the biggest claimed edge, and showing markets a player does not play; and
 * the team profile as one long scroll with the next game in a footnote. Each fix is pinned here
 * against the odds file and the game logs.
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
  const LAB = t.LAB, S = t.S, d = t.w.document, odds = S.data.odds;
  LAB.bkForce(true);
  const panel = () => { const a = d.querySelectorAll('.pp'); return a[a.length - 1]; };

  // a game with points prices, and a player in it with a two-way points line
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
  const two = (odds.books || odds.lines || []).filter(o => o.market === 'points' && o.over != null && o.under != null && o.line != null);
  const who = rows.map(r => r.name).find(n => two.some(o => o.player === n));
  if (!who) { console.log('  skip - nobody in this game has a two-way points line'); process.exit(0); }

  // ---- the calculator opens where the books are ------------------------------------------------
  LAB.player('nba', who); await t.wait(300);
  let pp = panel(), pr = LAB.ppProbe('nba', who);
  ok('the profile is a labelled dialog with a close button', pp.getAttribute('role') === 'dialog' && pp.getAttribute('aria-modal') === 'true' && pp.querySelector('.pp-x').getAttribute('aria-label') === 'Close');
  ok('the calculator opens on a market the books price him in', two.some(o => o.player === who && o.market === pr.main), '(' + pr.main + ')');
  const mine = two.filter(o => o.player === who && o.market === pr.main);
  const even = mine.slice().sort((a, b) => Math.abs(a.over - a.under) - Math.abs(b.over - b.under))[0];
  ok('on his main line, the most evenly priced one', pr.line === Math.max(1, Math.ceil(+even.line)), '(' + pr.line + '+ from a ' + even.line + ' line)');
  const logs = (S.idx.logsByName[who] || []);
  ok('not on the lowest rung of his ladder', pr.line > 1 || logs.length < 3);
  const body = pp.querySelector('.pp-body').textContent;
  ok('the third box is what the price implies, not an edge', /price implies/.test(body) && !/\dedge|% edge/.test(body));
  ok('each market shows the model beside the price, with no edge in colour', !pp.querySelector('.pf-ev.pos') && !pp.querySelector('.pf-ev.neg') && /model \d+%, price implies \d+%/.test(body));
  const firstMk = pp.querySelector('.pf-row .pf-mk').textContent;
  const ordered = pr.markets.map(m => (S.config.oddsMkts.find(x => x[0] === m) || [])[1]);
  ok('the list is in his market order, priced first, not biggest edge first', firstMk === ordered.find(lab => [...pp.querySelectorAll('.pf-row')].some(r => r.querySelector('.pf-mk').textContent === lab && !/no priced line/.test(r.textContent))), '(' + firstMk + ')');
  ok('the line under his name says who he plays for and the game', /Next: |Last game on file: /.test(pr.head) && pr.head.length > 12, '(' + pr.head + ')');

  // ---- only the markets he plays ----------------------------------------------------------------
  ok('markets shown are a subset of his position\'s', pr.markets.length > 0 && pr.markets.every(m => pr.all.includes(m)));
  const allOdds = (odds.books || odds.lines || []).concat(odds.alt || []);
  const dropped = pr.all.filter(m => !pr.markets.includes(m));
  ok('a market is only dropped when no book prices him in it', dropped.every(m => !allOdds.some(o => o.player === who && o.market === m && o.over != null)), '(' + (dropped.join(', ') || 'none dropped') + ')');

  // ---- matchup: no column of dashes, and the rank says which end -------------------------------
  LAB.ppTab('dvp'); await t.wait(200); pp = panel();
  const heads = [...pp.querySelectorAll('.pp-mu th')].map(x => x.textContent);
  const cells = [...pp.querySelectorAll('.pp-mu tbody tr')].map(r => [...r.children].map(c => c.textContent));
  ok('the matchup table has no column that is all dashes', heads.length >= 3 && heads.every((h, i) => i === 0 || cells.some(r => r[i] && r[i] !== '—')), '(' + heads.join(' | ') + ')');
  ok('a rank says which end it counts from', !/#\d+\/\d+/.test(pp.textContent) && (!/allow/.test(heads.join()) || /-most/.test(pp.textContent)));

  // ---- prices -----------------------------------------------------------------------------------
  LAB.ppTab('mkts'); await t.wait(200); pp = panel();
  const rungs = [...pp.querySelectorAll('.pp-rung')];
  ok('prices are drawn as boxes with a key above them', rungs.length > 3 && /Each box is one line at its best price/.test(pp.textContent));
  ok('no line reads "0+" or carries a .5 with a plus', rungs.every(r => { const b = r.querySelector('b'); return !b || (!/^0\+$/.test(b.textContent) && !/\.5\+$/.test(b.textContent)); }));
  ok('an over/under box names both sides', rungs.filter(r => r.querySelector('.pp-px.un')).every(r => /over/.test(r.textContent) && /under/.test(r.textContent)));

  // ---- game log ---------------------------------------------------------------------------------
  LAB.ppTab('logs'); await t.wait(200); pp = panel();
  const trs = [...pp.querySelectorAll('.ppl tr')];
  ok('the game log leads with his posted line and his average', !!pp.querySelector('.ppl-line') && !!pp.querySelector('.ppl-avg'));
  ok('dates read as dates', !/\d{4}-\d{2}-\d{2}/.test(pp.querySelector('.ppl').textContent) && /\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/.test(pp.querySelector('.ppl').textContent));
  const colI = [...trs[0].children].findIndex(c => c.textContent === 'Points');
  const lineV = +pp.querySelector('.ppl-line').children[colI].textContent;
  const gameRows = trs.filter(r => !r.className && r.querySelector('td'));
  ok('a marked figure is one that cleared the line', isFinite(lineV) && gameRows.every(r => { const c = r.children[colI]; const v = +c.textContent; return !isFinite(v) || (c.className === 'ppl-hit') === (v > lineV); }), '(line ' + lineV + ')');
  const avgShown = +pp.querySelector('.ppl-avg').children[colI].textContent, vals = gameRows.map(r => +r.children[colI].textContent).filter(isFinite);
  ok('the average is the average of the games shown', Math.abs(avgShown - vals.reduce((a, b) => a + b, 0) / vals.length) < 0.06, '(' + avgShown + ')');

  // ---- closing ----------------------------------------------------------------------------------
  d.dispatchEvent(new t.w.KeyboardEvent('keydown', { key:'Escape' })); await t.wait(150);
  ok('Escape closes the profile', !d.querySelector('.pp'));

  // ---- a player with too little on file ---------------------------------------------------------
  const thin = Object.keys(S.idx.logsByName).find(n => S.idx.byName[n] && S.idx.logsByName[n].length >= 1 && S.idx.logsByName[n].length <= 3);
  if (thin) {
    LAB.player('nba', thin); await t.wait(250); pp = panel();
    ok('a handful of games is counted, not turned into a percentage', !/\b100%|\b0%/.test(pp.querySelector('.pc-hr') ? pp.querySelector('.pc-hr').textContent : '') && (!pp.querySelector('.pc-hr') || /too few for a rate|no games/.test(pp.querySelector('.pc-hr').textContent)), '(' + thin + ', ' + S.idx.logsByName[thin].length + ' games)');
    LAB.player(null);
  }
  const bare = Object.keys(S.idx.logsByName).find(n => !S.idx.byName[n]);
  if (bare) {
    LAB.player('nba', bare); await t.wait(250); pp = panel();
    ok('a player with no record says so once, with no empty tabs', pp.querySelectorAll('.empty').length === 0 && /no season record on file/.test(pp.textContent) && pp.querySelectorAll('.pp-tab').length <= 2, '(' + bare + ')');
    LAB.player(null);
  }

  // ---- the team profile -------------------------------------------------------------------------
  LAB.teamView('nba', g.home); await t.wait(300); pp = panel();
  const tabs = [...pp.querySelectorAll('.tp-tabs .pp-tab')].map(x => x.textContent);
  ok('the team profile is in tabs, Overview first', tabs[0] === 'Overview' && tabs.length >= 3, '(' + tabs.join(', ') + ')');
  const tp = LAB.tpProbe('nba', g.home);
  ok('the next game is at the top', !!pp.querySelector('.tp-body > .tp-next') && pp.querySelector('.tp-body').firstElementChild.className === 'tp-next');
  if (tp.next) {
    const fx = S.data.fixture[tp.next.i];
    ok('and it is their next fixture, with a way to open it', !!fx && [fx.home, fx.away].includes(tp.next.opp) && [fx.home, fx.away].some(x => x === g.home) && !!pp.querySelector('.tp-go'));
  }
  ok('the players are on the first tab and open a profile', pp.querySelectorAll('.tp-sq tr.tp-link').length >= 3 && tp.squad.length >= 1);
  ok('the address carries the team, so it can be shared', /[?&]team=nba:/.test(t.w.location.hash), t.w.location.hash);
  ok('a season across two years is written that way', !/Form · \d{4}(?!-)/.test(pp.textContent));
  pp.querySelector('.tp-sq tr.tp-link').click(); await t.wait(250);
  const stack = [...d.querySelectorAll('.pp')];
  ok('a player opened from a team sits on top of it', stack.length === 2 && stack[1].querySelector('.pp-nm').textContent === tp.squad[0].names[0]);
  d.dispatchEvent(new t.w.KeyboardEvent('keydown', { key:'Escape' })); await t.wait(150);
  ok('Escape closes him and leaves the team', d.querySelectorAll('.pp').length === 1 && !LAB.state.view.player && !!LAB.state.view.teamView);
  LAB.tpTab('numbers'); await t.wait(200); pp = panel();
  const labs = [...pp.querySelectorAll('.pfb-lab')].map(x => x.firstChild.textContent);
  ok('the numbers are named in words', labs.length > 5 && !labs.some(l => /^(Fgm|Fga|Ftm|Fta|Oreb|Dreb)$/.test(l)), '(' + labs.slice(0, 4).join(', ') + ')');
  ok('and the note no longer says green means more', !/Green means/.test(pp.textContent));
  d.dispatchEvent(new t.w.KeyboardEvent('keydown', { key:'Escape' })); await t.wait(150);
  ok('Escape closes the team profile', !d.querySelector('.pp') && !/[?&]team=/.test(t.w.location.hash));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
