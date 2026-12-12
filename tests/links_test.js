/* LINKS AND THE HEADER SEARCH (new layout, staging)
 *
 *   node tests/links_test.js
 *
 * The address bar describes what is on screen, and an address puts that on screen. This checks
 * the round trip: go somewhere, read the address, start again from that address, land in the
 * same place. It also checks that looking around a game (a tab, an open row) does not add
 * steps to the browser's history, that going somewhere does, and that none of this runs while
 * the new layout is off.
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
  const LAB = t.LAB, S = t.S, w = t.w, V = LAB.state.view;
  const hash = () => String(w.location.hash);

  console.log('OFF');
  LAB.focus(null);
  const before = w.history.length, h0 = hash();
  LAB.tab && LAB.tab('results'); LAB.tab && LAB.tab('fixture');
  ok('with the new layout off the address is left alone', hash() === h0 && w.history.length === before, hash());
  ok('and the header search is not shown', !w.document.body.classList.contains('mk-on'));

  console.log('ADDRESSES');
  LAB.bkForce(true);
  ok('home is #/', hash() === '#/', hash());
  ok('the header search is shown', w.document.body.classList.contains('mk-on') && !!w.document.getElementById('hs-in'));
  LAB.bkSport('nba');
  ok('one sport on the home page is #/nba', hash() === '#/nba', hash());

  // the upcoming game with the most points prices
  const live = (LAB.bkHomeProbe().sports.live.find(x => x.k === 'nba') || { games: [] }).games;
  let g = null, rows = [];
  for (const gm of live.slice(0, 10)) { const r = LAB.bkProbe('nba', gm.g, 'points').rows; if (r.length > rows.length) { rows = r; g = gm.g; } }
  if (!g || rows.length < 3) { console.log('  skip - no upcoming NBA game has points prices right now'); console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0); }
  const gi = (S.data.fixture || []).indexOf(g);
  const n1 = w.history.length;
  LAB.focus('nba', gi); LAB.bkTab('points');
  ok('a game is #/g/<sport>/<away>-<home>-<date>/<tab>', /^#\/g\/nba\/[A-Z]+-[A-Z]+-\d{8}\/points$/.test(hash()), hash());
  ok('opening a game adds a step to history', w.history.length === n1 + 1, n1 + ' -> ' + w.history.length);

  const n2 = w.history.length;
  const rowId = 'points|ou|' + rows[0].name;
  const hasOu = w.document.querySelector('.mk-who');
  LAB.bkOpen(rowId); LAB.bkX('logs');
  const deep = hash();
  ok('an open row and its research tab are in the address', deep.indexOf('?row=points|ou|') > 0 && /&x=logs$/.test(deep), deep);
  ok('a name with a space is written with +, not %20', deep.indexOf('%20') < 0);
  LAB.bkTab('rebounds'); LAB.bkTab('points');
  ok('tabs and rows inside a game add no history steps', w.history.length === n2, n2 + ' -> ' + w.history.length);

  console.log('ROUND TRIP');
  LAB.bkOpen(rowId); LAB.bkX('logs');                    // bkTab above may have left it; put it back
  const want = { url: LAB.routeProbe().now.url, slug: hash().split('/')[3] };
  LAB.routeGo('#/results');
  ok('#/results shows Results', V.tab === 'results' && !V.focus && hash() === '#/results', hash());
  LAB.routeGo(want.url);
  ok('the game link reopens the same game', !!V.focus && V.focus.g === g);
  ok('on the same tab', V.bkTab === 'points' && V.bkMode !== 'research');
  ok('with the same row open on the same research tab', V.bkOpen === rowId && V.bkX === 'logs', V.bkOpen + ' / ' + V.bkX);
  ok('and the address reads the same again', LAB.routeProbe().now.url === want.url, LAB.routeProbe().now.url);

  LAB.routeGo('#/g/nba/' + want.slug + '/research');
  ok('…/research opens the old research page for that game', !!V.focus && V.bkMode === 'research' && /\/research$/.test(hash()), hash());

  LAB.routeGo('#/g/nba/' + want.slug + '/report');
  ok('…/report opens the match report as a view of that game', !!V.focus && V.bkMode === 'report' && /\/report$/.test(hash()) && /class="mk-sec mk-report"/.test(t.app().innerHTML) && !t.w.document.querySelector('.cmb-overlay'), hash());
  {
    const sw = t.w.document.querySelector('.mk-mode'), btns = sw ? [...sw.querySelectorAll('button')].map(b => b.textContent + (b.className === 'on' ? '*' : '')) : [];
    ok('the view switch is Markets / Research / Match report / Nerd mode / Multi builder, with the one in view marked', btns.join('|') === 'Markets|Research|Match report*|Nerd mode|Multi builder', btns.join('|'));
    ok('and there is no separate Nerd Mode button beside it', !t.w.document.querySelector('.fx-nerd'));
    // every view sits in the same full-width frame: fixtures rail, the view, the slip
    for (const m of ['research', 'nerd', 'report', 'markets']) {
      LAB.bkMode(m);
      const d = t.w.document, on = [...d.querySelectorAll('.mk-mode button')].filter(b => b.className === 'on').map(b => b.textContent).join(',');
      ok(m + ': in the frame, rails either side, body set wide, its own button marked',
         !!d.querySelector('.mk-shell > .mk-left') && !!d.querySelector('.mk-shell > .mk-main') && !!d.querySelector('.mk-shell > .mk-right') && d.body.classList.contains('mk-wide')
         && on === { research: 'Research', nerd: 'Nerd mode', report: 'Match report', markets: 'Markets' }[m], on);
    }
    // nothing in any view may close the frame early: every tag the page writes is balanced
    {
      const d0 = Object.getOwnPropertyDescriptor(t.w.Element.prototype, 'innerHTML'); let raw = '';
      Object.defineProperty(t.w.Element.prototype, 'innerHTML', { set(v) { if (this.id === 'app') raw = v; d0.set.call(this, v); }, get() { return d0.get.call(this); }, configurable: true });
      const bad = [];
      for (const m of ['markets', 'research', 'report', 'nerd']) {
        LAB.bkMode(m);
        const st = [], re = /<(div|details|aside|nav|section)\b[^>]*>|<\/(div|details|aside|nav|section)>/g; let x, wrong = null;
        while ((x = re.exec(raw))) { if (x[1]) st.push(x[1]); else { const top = st.pop(); if (top !== x[2]) { wrong = '</' + x[2] + '> closes ' + top + ' near "' + raw.slice(Math.max(0, x.index - 60), x.index).replace(/<[^>]+>/g, ' ').trim().slice(-40) + '"'; break; } } }
        if (wrong || st.length) bad.push(m + ': ' + (wrong || st.length + ' left open'));
      }
      Object.defineProperty(t.w.Element.prototype, 'innerHTML', d0);
      ok('the markup of every view is balanced', bad.length === 0, bad.join(' | '));
    }
    LAB.bkMode('nerd');
    ok('Nerd mode has its own address', /\/nerd$/.test(hash()) && V.nerd === true, hash());
    LAB.bkMode('research');
    ok('leaving Nerd mode turns it off', V.nerd === false && /\/research$/.test(hash()), hash());
    LAB.routeGo('#/g/nba/' + want.slug + '/nerd');
    ok('…/nerd opens Nerd mode', V.nerd === true && V.bkMode === 'nerd' && [...t.w.document.querySelectorAll('.mk-mode button')].some(b => b.className === 'on' && b.textContent === 'Nerd mode'));
    LAB.routeGo('#/g/nba/' + want.slug + '/report');
    ok('and there is no separate Match report button beside it', !t.w.document.querySelector('.fx-build'));
    LAB.bkMode('markets');
    ok('switching back to Markets returns the address to a market tab', V.bkMode === 'markets' && /\/points$/.test(hash()), hash());
  }
  const teams = want.slug.split('-').slice(0, 2).join('-');
  LAB.routeGo('#/g/nba/' + teams + '-20200101/points');
  ok('a link whose date has passed opens those two teams\' next game', !!V.focus && V.focus.g.home === g.home && V.focus.g.away === g.away);
  LAB.routeGo('#/g/nba/ZZZ-QQQ-20200101/points');
  ok('a game that does not exist falls back to that sport\'s home page', !V.focus && V.bkSport === 'nba' && hash() === '#/nba', hash());
  LAB.routeGo('#/g/notasport/A-B/points');
  ok('a sport that does not exist falls back to home', !V.focus && hash() === '#/', hash());

  console.log('OTHER PAGES');
  LAB.routeGo('#/crew/nba/u:Streakers');
  ok('#/crew/nba/u:Streakers opens that tile', V.tab === 'crew' && V.crewSport === 'nba' && V.crewTile === 'u:Streakers' && hash() === '#/crew/nba/u:Streakers', hash());
  LAB.routeGo('#/odds/nba/rebounds');
  ok('#/odds/nba/rebounds opens Odds on rebounds', V.tab === 'odds' && V.bkOddsSport === 'nba' && V.mkt.nba === 'rebounds' && hash() === '#/odds/nba/rebounds', hash());
  LAB.routeGo('#/stats/nba/teams');
  ok('#/stats/nba/teams opens Stats on teams', V.tab === 'stats' && V.stSport === 'nba' && V.stMode === 'teams' && hash() === '#/stats/nba/teams', hash());
  LAB.routeGo('#/tips');
  ok('#/tips opens Tips', V.tab === 'tips' && hash() === '#/tips', hash());

  console.log('PLAYER');
  const who = rows[0].name;
  LAB.routeGo('#/nba?player=nba:' + who.replace(/ /g, '+'));
  ok('?player= opens that player\'s page', V.player && V.player.name === who && V.player.sport === 'nba', JSON.stringify(V.player));
  ok('and the address keeps it', hash().indexOf('?player=nba:') > 0, hash());
  LAB.closePlayer ? LAB.closePlayer() : (V.player = null, LAB.focus(null));
  ok('closing the page drops it from the address', hash().indexOf('player=') < 0, hash());

  console.log('A SPORT STILL LOADING');
  {
    // a link to one sport must never show another sport's games while that sport loads
    const St = LAB.state.sports.nba, was = St.status;
    LAB.focus(null); V.player = null; LAB.routeGo('#/nba');
    St.status = 'loading'; LAB.bkSport('nba');
    const h = LAB.bkHomeProbe().html;
    ok('while NBA loads, an NBA link shows no other sport\'s games', !/class="mk-card"/.test(h) && /Loading NBA fixtures/.test(h));
    St.status = was; LAB.bkSport('nba');
    const h2 = LAB.bkHomeProbe().html;
    ok('and once loaded it shows NBA only', /class="mk-card"/.test(h2) && /NBA · Coming up/.test(h2) && !/NHL · Coming up|NFL · Coming up|NBL · Coming up/.test(h2));
  }

  console.log('SEARCH');
  ok('one letter finds nothing', LAB.hsProbe('w').length === 0);
  const last = who.split(' ').slice(-1)[0].toLowerCase();
  const hits = LAB.hsProbe(last.slice(0, Math.max(4, last.length - 1)));
  ok('part of a surname finds the player', hits.some(h => h.kind === 'p' && h.name === who), hits.map(h => h.name).slice(0, 5).join(', '));
  ok('each hit says which sport', hits.every(h => /NBA|NFL|NHL|NBL/.test(h.sub)));
  ok('at most 12 hits', hits.length <= 12);
  const names = new Set((S.data.players || []).map(p => p.name));
  ok('every NBA player found is a real NBA player', hits.filter(h => h.kind === 'p' && h.k === 'nba').every(h => names.has(h.name)));
  const th = LAB.hsProbe(String(g.home));
  ok('a team name finds the team', th.some(h => h.kind === 't' && h.k === 'nba'), th.map(h => h.kind + ':' + (h.label || h.name)).slice(0, 4).join(', '));
  ok('nonsense finds nothing', LAB.hsProbe('zzqqxx').length === 0);
  LAB.focus(null); V.player = null;
  LAB.hsType(last); const idx = LAB.hsProbe(last).findIndex(h => h.kind === 'p' && h.name === who);
  ok('the list is drawn under the box', w.document.querySelectorAll('#hs-list .hs-item').length > 0);
  LAB.hsPick(idx);
  ok('picking a player opens his page and clears the box', V.player && V.player.name === who && w.document.querySelectorAll('#hs-list .hs-item').length === 0, JSON.stringify(V.player));

  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
