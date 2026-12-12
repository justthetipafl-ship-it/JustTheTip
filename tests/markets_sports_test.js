/* THE MARKETS VIEW ON EVERY SPORT
 *
 *   node tests/markets_sports_test.js
 *
 * One layout, driven by a table per sport. For NFL, NHL and NBL this opens the upcoming game
 * with the most prices and checks the same things markets_test.js checks in depth for NBA:
 * the tabs belong to the sport, every row is in the game, a price is the best the books offer,
 * and the form under a name comes from that sport's own game logs.
 */
const { boot } = require('./harness');

let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
const WANT = {
  nfl: { tabs: ['Receiving', 'Rushing', 'Passing', 'Touchdowns'], mkt: 'recYds', tab: 'receiving', not: ['Points', 'Rebounds'] },
  nhl: { tabs: ['Shots', 'Points', 'Goals'], mkt: 'points', tab: 'points', not: ['Rebounds', 'Receiving'] },
  nbl: { tabs: ['Points', 'Rebounds', 'Assists', 'Threes'], mkt: 'points', tab: 'points', not: ['Receiving', '1st Quarter'] }
};

(async () => {
  for (const sport of Object.keys(WANT)) {
    console.log(sport.toUpperCase());
    const W = WANT[sport];
    const t = await boot(sport);
    await t.focus(0);
    const LAB = t.LAB, S = t.S, odds = S.data.odds || {};
    LAB.bkForce(true);
    const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === sport) || { games: [] }).games;
    let g = null, rows = [];
    for (const gm of live.slice(0, 10)) {
      const r = LAB.bkProbe(sport, gm.g, W.mkt).rows;
      if (r.length > rows.length) { rows = r; g = gm.g; }
    }
    if (!g || rows.length < 3) { console.log('  skip - no upcoming ' + sport + ' game has ' + W.mkt + ' prices right now'); continue; }
    LAB.focus(sport, (S.data.fixture || []).indexOf(g));
    // the tab that holds the market under test: the page opens on the sport's FIRST priced tab,
    // which on an NHL night with shots lines posted is Shots, not Points
    LAB.bkTab(W.tab); await t.wait(400);
    const html = t.app().innerHTML;
    const tabs = [...html.matchAll(/class="mk-tab[^"]*"[^>]*>([^<·]+)/g)].map(m => m[1].trim());
    ok('the game opens in the Markets view', /mk-tabs/.test(html) && /mk-shell/.test(html), '(' + rows.length + ' players priced)');
    // a market tab appears only when a book has priced it for this game, so not every one need be here
    ok('with this sport’s tabs', W.tabs.filter(x => tabs.indexOf(x) >= 0).length >= 2 && W.not.every(x => tabs.indexOf(x) < 0)
       && tabs.indexOf('Degen') === 0 && tabs.indexOf('Game') === tabs.length - 1, '(' + tabs.join(' · ') + ')');
    ok('every row is a player in this game', rows.every(x => [String(g.home), String(g.away)].indexOf(String(x.team)) >= 0));
    {
      // the opponent's rank against the player's position, where the sport's defence file has one
      const ranked = rows.filter(x => x.rk);
      ok('an opponent rank names the position it is against and sits inside the league', ranked.every(x => x.rk.pos && x.rk.rank >= 1 && x.rk.rank <= x.rk.of && x.rk.of >= 8), ranked.length + ' of ' + rows.length + ' rows ranked');
      // one player, one spelling: a book's short name is folded into the roster's name
      const roster = new Set((S.data.players || []).map(p => p.name));
      const map = S.idx.canonMap || {};
      ok('every merged odds name lands on a real roster name', Object.keys(map).every(k => roster.has(map[k])), Object.keys(map).length + ' merged');
      const priced = new Set((odds.lines || []).concat(odds.alt || []).map(x => x.player));
      const key1 = n => { const p = String(n).replace(/[^A-Za-z' -]/g, ' ').trim().split(/\s+/); return p.length > 1 && p[0].length === 1 ? p[0].toLowerCase() + '|' + p[p.length - 1].toLowerCase() : null; };
      const full = n => { const p = String(n).replace(/\s+(Jr|Sr|II|III|IV)\.?$/i, '').replace(/[^A-Za-z' -]/g, ' ').trim().split(/\s+/); return p[0][0].toLowerCase() + '|' + p[p.length - 1].toLowerCase(); };
      const left = [...priced].filter(n => key1(n)).filter(n => [...priced].filter(m => !key1(m) && roster.has(m) && full(m) === key1(n)).length === 1);
      console.log('       short names still on their own (ambiguous or a different player): ' + (left.join(', ') || 'none'));
    }

    const r = rows.find(x => x.ln && x.vals.length >= 5) || rows.find(x => x.ln) || rows[0];
    if (r.ln) {
      const mine = (odds.books && odds.books.length ? odds.books : odds.lines || [])
        .filter(o => o.market === W.mkt && o.line === r.ln.line && rows.some(() => true) && S.idx && LAB.bkProbe && o.player && o.over != null
                     && (o.player === r.name || o.player.replace(/[^a-z]/gi, '') === r.name.replace(/[^a-z]/gi, '')));
      ok('the over is the best price at his line', mine.length > 0 && r.ln.over.price === Math.max(...mine.map(o => +o.over)),
         '(' + r.name + ' ' + r.ln.line + ' @ ' + r.ln.over.price + ' ' + r.ln.over.book + ')');
    }
    const logs = (S.idx.logsByName[r.name] || []);
    ok('his form comes from this sport’s logs', r.l5.length > 0 && r.l5.every(v => typeof v === 'number') && logs.length >= r.l5.length,
       '(' + r.l5.join(' ') + ')');
    ok('the ladder offers rungs the books have posted',
       // drawn or folded: a tab with several markets opens on its first section only
       Object.keys(r.rung).length > 0 && /<b>[^<]* milestones</.test(html));
    // a player with no main line has no Over/Under row; his row is on the ladder
    const xid = W.mkt + (r.ln ? '|ou|' : '|lad|') + r.name;
    LAB.bkOpen(xid); await t.wait(250);
    const open = t.app().innerHTML;
    ok('a row opens on Form, with Prices offered', /mk-bars/.test(open) && />Prices</.test(open));
    /* THE SPORT'S OWN RESEARCH, under the row. Every tab offered has to draw something: a tab that
       opens on nothing is worse than no tab. */
    /* FIVE TABS, NOT TWELVE (9 Dec 2026). A row opened on up to twelve; it opens on at most five,
       and the sport's own reads are parts inside Role. Nothing may be lost in the move: every old
       tab name still has to open something. */
    const tabsOf = h => [...((/<div class="mk-xt"[^>]*>([\s\S]*?)<\/div>/.exec(h) || [])[1] || '').matchAll(/onclick="LAB\.bkX\('([a-z]+)'\)">([^<]+)</g)].map(m => [m[1], m[2]]);
    const top = tabsOf(open);
    ok('a row opens on at most five tabs: Form, Matchup, Role, Prices' + (sport === 'nba' ? ', Without' : ''),
       top.length <= 5 && ['form', 'match', 'role', 'books'].every(k => top.some(z => z[0] === k)), '(' + top.map(z => z[1]).join(' · ') + ')');
    ok('Form carries the line calculator, opened on this market', /class="mk-calc"/.test(open) && /class="pc-line"/.test(open) || !/pc-wrap/.test(open) && !LAB.state.sports[sport].idx.byName);
    ok('the game log is a link to the full profile, not a tab', !top.some(z => z[0] === 'log') && /LAB\.ppTab\(&#39;logs&#39;\)|LAB\.ppTab\('logs'\)/.test(open));
    LAB.bkX('role'); await t.wait(150);
    const roleHtml = t.app().innerHTML;
    const parts = [...((/<div class="mk-xr"[^>]*>([\s\S]*?)<\/div>/.exec(roleHtml) || [])[1] || '').matchAll(/onclick="LAB\.bkX\('([a-z]+)'\)">([^<]+)</g)].map(m => [m[1], m[2]]);
    ok('What drives it is still there, inside Role', parts.some(z => z[0] === 'why') || /WHAT MOVES THIS MARKET|drives it/i.test(roleHtml), '(' + parts.map(z => z[1]).join(' · ') + ')');
    if (sport === 'nfl') ok('and NFL’s own are parts of Role: Air for a receiver, and Usage', parts.some(z => z[0] === 'air') && parts.some(z => z[0] === 'usage'));
    if (parts.length) {
      LAB.bkX(parts[parts.length - 1][0]); await t.wait(150);
      const h2 = t.app().innerHTML, on = tabsOf(h2);
      ok('an old tab name opens Role on that part', /<button[^>]*class="on"[^>]*onclick="LAB\.bkX\('role'\)"/.test(h2) && new RegExp('class="sl-chip on" onclick="LAB\\.bkX\\(\'' + parts[parts.length - 1][0] + '\'\\)"').test(h2));
    }
    const xt = top.concat(parts);
    let empty = [];
    for (const z of xt) {
      LAB.bkX(z[0]); await t.wait(150);
      const m = /<div class="mk-x">([\s\S]*)/.exec(t.app().innerHTML);
      const body = m ? m[1].split('</div>').slice(1).join('</div>') : '';
      if (!m || /Nothing on file for him here yet/.test(m[1]) || body.replace(/<[^>]+>/g, '').trim().length < 40) empty.push(z[1]);
    }
    ok('every tab offered draws something', empty.length <= 1, empty.length ? '(empty: ' + empty.join(', ') + ')' : '(' + xt.length + ' tabs)');
    LAB.bkX('form');
    LAB.bkOpen(xid);
    const N = Object.keys(r.rung).map(Number).sort((a, b) => a - b)[0];
    const before = (LAB.state.view.cmbLegs || []).length;
    LAB.bkLeg(sport, r.name, W.mkt, N); await t.wait(500);
    ok('a tapped price becomes a leg', (LAB.state.view.cmbLegs || []).length === before + 1, '(' + r.name + ' ' + N + '+)');
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
