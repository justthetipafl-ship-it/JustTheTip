/* MY BETS - 29 Dec 2026
 *
 *   node tests/mybets_test.js
 *
 * Bets saved from the slip, settled from real rows in the frozen game logs, with the sums and the
 * closing price worked again here. Nothing may leave the browser.
 */
const { boot } = require('./harness');
let render_live = '';
let pass = 0, fail = 0;
const ok = (what, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + ' ' + String(extra === undefined ? '' : extra).slice(0, 500)); } };
(async () => {
  const t = await boot('nba'); await t.focus(0); const LAB = t.LAB, S = t.S, w = t.w; LAB.bkForce(true); LAB.stagedForce(true); LAB.mbtPut(null);
  // ---- from the slip
  const lines = [].concat(S.data.odds.lines || [], S.data.odds.books || []).filter((o) => o.market === 'points' && o.over > 1), uniq = (a) => a.filter((o, i) => a.findIndex((x) => x.player === o.player) === i);
  const inG = (g) => uniq(lines.filter((o) => { const p = S.idx.byName[o.player]; return p && [g.home, g.away].includes(p.team); }));
  const gi = S.data.fixture.findIndex((x) => inG(x).length > 1), g = S.data.fixture[gi], od = g ? inG(g) : []; if (g) await t.focus(gi);
  ok('the frozen prices hold two players in this game', od.length > 1, od.length);
  LAB.bkLeg('nba', od[0].player, 'points', Math.ceil(od[0].line), 'over');
  let P = LAB.mbtProbe();
  ok('the slip offers to save', /Save it to My bets/.test(P.slip) && P.legs.length === 1);
  ok('the leg names its own game, by id', P.legs[0].matchId === String(g.gameId) && P.legs[0].player === od[0].player && !!P.legs[0].start, JSON.stringify(P.legs[0]));
  LAB.mbtAdd('rail'); ok('no stake, no bet', LAB.mbtProbe().A.bets.length === 0 && /what you staked/.test(LAB.mbtProbe().slip));
  LAB.mbtType('rail', 'stake', '$20'); LAB.mbtType('rail', 'odds', 'abc'); LAB.mbtAdd('rail'); ok('nor without a price', LAB.mbtProbe().A.bets.length === 0);
  LAB.mbtType('rail', 'odds', '1.95'); LAB.mbtAdd('rail'); P = LAB.mbtProbe();
  ok('saved at the price he took, not the one on the page', P.A.bets.length === 1 && P.A.bets[0].odds === 1.95 && P.A.bets[0].stake === 20);
  ok('the slip is cleared and says so', !(S && LAB.state.view.cmbLegs.length) && /Saved/.test(P.slip));
  LAB.bkLeg('nba', od[0].player, 'points', Math.ceil(od[0].line), 'over'); LAB.bkLeg('nba', od[1].player, 'points', Math.ceil(od[1].line), 'over'); P = LAB.mbtProbe();
  ok('a same-game multi is never given a multiplied price', P.start.same === true && P.start.odds === null && /price the bookmaker gave you/.test(P.slip)); LAB.state.view.cmbLegs = [];
  // ---- a signal counts only when it was for this very bet
  const bk = LAB.bkProbe('nba', g, 'points').sig;
  if (bk) { const ask = Math.ceil(od[0].line); bk.list.push({ title: 'SameBet', name: od[0].player, bet: ask + '+ Points @ 1.90 TAB' }, { title: 'OtherLine', name: od[0].player, bet: (ask - 6) + '+ Points @ 1.20 TAB' }, { title: 'OtherMarket', name: od[0].player, bet: ask + '+ Rebounds @ 1.90' });
    LAB.bkLeg('nba', od[0].player, 'points', ask, 'over'); const sg = LAB.mbtProbe().legs[0].sig; ok('a signal is noted only for the same line and market', sg.includes('SameBet') && !sg.includes('OtherLine') && !sg.includes('OtherMarket'), sg.join()); LAB.state.view.cmbLegs = []; } else ok('the game has its signals worked out', false);
  // ---- a bet on the game itself
  const kinds = { 'line:home': [g.home, 'over'], 'line:away': [g.away, 'over'], 'total:under': [null, 'under'], 'h2h:away': [g.away, 'over'] }; let gl = 0; const wrong = [];
  Object.keys(kinds).forEach((id) => { LAB.state.view.gmLegs = []; LAB.gmLeg('nba', id); const l = LAB.mbtProbe().legs[0]; if (!l) return; gl++; const mk = id.split(':')[0]; if (l.kind !== 'team' || l.market !== mk || l.team !== kinds[id][0] || l.side !== kinds[id][1] || l.matchId !== String(g.gameId) || (mk !== 'h2h' && !isFinite(l.line)) || (mk !== 'h2h' && l.line == null)) wrong.push(id + JSON.stringify(l)); });
  ok('game bets carry the team, the line and the side', gl > 0 && !wrong.length, gl + wrong.join()); LAB.state.view.gmLegs = [];
  // ---- settling, on real rows
  const day = 864e5, now = Date.now(), res = S.data.results.filter((r) => r.hs != null).slice(-40), ids = new Set(res.map((r) => String(r.gameId)));
  const rows = S.data.gamelogs.filter((r) => ids.has(String(r.MatchId)) && +r.minutes >= 28 && +r.points >= 10); const seen = {}, pick = rows.filter((r) => !seen[r.Player] && (seen[r.Player] = 1)).slice(0, 12);
  const start = new Date(now - 2 * day).toISOString(), leg = (r, line, side, o) => Object.assign({ sport: 'nba', player: r.Player, market: 'points', label: 'Points', line, side, matchId: String(r.MatchId), date: r.Date, game: '', opp: r.Opp, start, sig: [] }, o || {});
  let n = 0; const bet = (legs, o) => Object.assign({ id: 'test' + (n++), at: start, odds: 2.1, stake: 10, book: 'TAB', legs }, o || {}), want = [], bets = [], add = (b, x) => { bets.push(b); want.push(x); };
  pick.forEach((r) => { add(bet([leg(r, r.points - 0.5, 'over', { sig: ['Volumes'] })]), 'win'); add(bet([leg(r, r.points + 0.5, 'over')]), 'loss'); add(bet([leg(r, r.points + 0.5, 'under')]), 'win'); add(bet([leg(r, +r.points, 'over')]), 'void'); });
  add(bet([leg(pick[0], 1.5, 'over'), leg(pick[1], 1.5, 'over')]), 'win'); add(bet([leg(pick[0], 1.5, 'over'), leg(pick[1], 99.5, 'over')]), 'loss');
  add(bet([leg(pick[0], 1.5, 'over'), leg(pick[1], +pick[1].points, 'over')]), null);                                   // void leg in a multi
  const other = S.data.gamelogs.find((r) => +r.minutes >= 28 && !S.data.gamelogs.some((x) => x.Player === r.Player && String(x.MatchId) === String(pick[0].MatchId)));
  add(bet([leg(other, 5.5, 'over', { matchId: String(pick[0].MatchId) })]), null);                                         // not in that box score
  add(bet([leg(pick[0], 5.5, 'over', { start: new Date(now + day).toISOString() })]), null);                               // not started
  const gm = res[res.length - 1]; add(bet([{ sport: 'nba', kind: 'team', market: 'h2h', label: 'x to win', team: gm.home, home: gm.home, away: gm.away, matchId: String(gm.gameId), date: gm.date, start, side: 'over' }]), gm.hs > gm.as ? 'win' : 'loss');
  add(bet([leg(pick[2], pick[2].points - 0.5, 'over')], { bonus: true, odds: 3 }), 'win'); add(bet([leg(pick[2], pick[2].points + 0.5, 'over')], { bonus: true, odds: 3 }), 'loss');
  LAB.mbtPut({ unit: '$', bets }); LAB.mbtTickProbe(now); P = LAB.mbtProbe(now);
  const got = P.A.bets.map((b) => b.res), off = got.map((x, i) => x === want[i] ? null : i + ':' + x + ' v ' + want[i]).filter(Boolean);
  ok(want.length + ' bets settle as they should, and the unclear ones do not', !off.length, off.join(', '));
  ok('a void leg in a multi asks for the new price', /A leg was void/.test((P.read[50] || {}).ask), JSON.stringify(P.read[50])); ok('a player not in the box score is asked about, not guessed', /no line in the box score/.test((P.read[51] || {}).ask), JSON.stringify(P.read[51]));
  ok('a game to come waits', !!P.read[52].wait);
  const cash = P.A.bets.filter((b) => b.res), pl = cash.reduce((s, b) => s + (b.res === 'win' ? b.stake * (b.odds - 1) : b.res === 'loss' && !b.bonus ? -b.stake : 0), 0), cost = cash.filter((b) => b.res !== 'void' && !b.bonus).length * 10;
  ok('staked, profit and return add up, bonus bets costing nothing', Math.abs(P.sum.pl - pl) < 1e-9 && P.sum.cost === cost && Math.abs(P.sum.roi - pl / cost) < 1e-9, [P.sum.pl, pl, P.sum.cost, cost].join());
  const by = P.by('signal'); ok('split by signal', by.find((x) => x.k === 'Volumes').s.w === pick.length && by.some((x) => x.k === 'Multis') && by.some((x) => x.k === 'No signal'));
  ok('every split holds every settled bet', ['sport', 'market', 'side', 'book'].every((k) => P.by(k).reduce((s, x) => s + x.s.n, 0) === cash.length));
  ok('nothing is printed with a hole in it', !/undefined|NaN|\bnull\b(?!\))/.test(P.html.replace(/onclick="[^"]*"/g, '')), (P.html.replace(/onclick="[^"]*"/g, '').match(/.{40}(undefined|NaN|null).{20}/) || [])[0]);
  const id = P.A.bets[50].id; LAB.mbtEdit(id); LAB.mbtType('ed', 'odds', '1.50'); LAB.mbtSettle(id, 'win'); P = LAB.mbtProbe(now); ok('settled by hand at the changed price', P.A.bets[50].res === 'win' && P.A.bets[50].odds === 1.5 && P.A.bets[50].by === 'hand');
  // ---- closing price
  const st = Date.parse('2026-12-20T00:30:00Z'), iso = (h) => new Date(st + h * 36e5).toISOString(), r0 = pick[0], cb = (line) => bet([leg(r0, line, 'over', { start: iso(0) })], { odds: 2 });
  const row = (line, over, h) => ({ player: r0.Player, market: 'points', line, over, under: 1.8, seen: iso(h) });
  LAB.mbtArcPut('nba|2026-12-19', { odds: [row(20.5, 1.9, -1), row(21.5, 1.7, -2), row(22.5, 1.6, -9)] }); LAB.mbtArcPut('nba|2026-12-20', { odds: [row(20.5, 1.8, -0.2), row(21.5, 1.5, 1)] });
  LAB.mbtPut({ bets: [cb(20.5), cb(21.5), cb(22.5), cb(23.5)] }); LAB.mbtTickProbe(now); const cl = LAB.mbtProbe(now).A.bets.map((b) => b.close);
  ok('the last price before the start, never one after it', cl[0].p === 1.8 && cl[1].p === 1.7, JSON.stringify(cl)); ok('a line gone hours earlier has no closing price', cl[2].p == null && cl[2].why === 'gone' && cl[3].why === 'noline');
  ok('beat it on two, by the average gap', (() => { const s = LAB.mbtProbe(now).sum; return s.cl === 2 && s.beat === 2 && Math.abs(s.gap - ((2 / 1.8 - 1) + (2 / 1.7 - 1)) / 2) < 1e-9; })());
  // ---- backup, and a hostile file
  LAB.mbtPut({ bets }); LAB.mbtTickProbe(now); const file = JSON.stringify({ jtt: 'mybets', unit: '$', bets: LAB.mbtProbe(now).A.bets }); LAB.mbtPut(null); LAB.mbtLoad(file); ok('a backup loads whole', LAB.mbtProbe(now).A.bets.length === bets.length); LAB.mbtLoad(file); ok('and twice adds nothing', LAB.mbtProbe(now).A.bets.length === bets.length);
  LAB.mbtPut(null); const X = '<img src=x onerror=alert(1)>'; LAB.mbtLoad(JSON.stringify({ bets: [{ id: 'constructor', odds: 2, stake: 1, text: X, book: 'constructor', res: 'win', legs: [] }, { id: "a');alert(1);('", odds: 2, stake: 1, text: 'x', legs: [] }, { id: 'aaaa1', odds: 2, stake: 1, legs: [{ sport: 'constructor' }, leg(r0, 3.5, 'over', { player: X, sig: [X] })] }, null, 7] })); P = LAB.mbtProbe(now);
  const el = w.document.createElement('div'); el.innerHTML = P.html; ok('a hostile file cannot put anything on the page', P.A.bets.length === 2 && !el.querySelector('img') && P.by('book').length === 1); LAB.mbtLoad('nope'); ok('a wrong file is refused', /not a My Bets backup/.test(LAB.mbtProbe(now).html));
  const src = require('fs').readFileSync(__dirname + '/index.html', 'utf8'), blk = src.slice(src.indexOf('/* MY BETS (built'), src.indexOf('function bkTips(){')); ok('it only ever fetches the price archive', (blk.match(/fetch\(/g) || []).length === 1 && /fetch\(sportPath\(key, 'odds-history/.test(blk) && !/sendBeacon|XMLHttp|WebSocket/.test(blk));
  // ---- Live Bets and Results, his and yours
  LAB.mbtPut({ bets }); LAB.mbtTickProbe(now); LAB.state.view.focus = null; LAB.tab('mybets'); await t.wait(150); const page = () => t.app().textContent, V = LAB.state.view;
  ok('the old My Bets address opens my open bets on Live Bets', V.tab === 'tips' && V.who === 'me' && /Live Bets/.test(page()) && !/Live Tips/.test(page()) && /Add a bet by hand/.test(page()) && !/Where it comes from/.test(page()));
  LAB.tab('results'); await t.wait(150); ok('Results keeps to mine, settled only', V.who === 'me' && /Where it comes from/.test(page()) && !/Add a bet by hand/.test(page()) && !/Open, /.test(page()), V.tab + V.who + page().slice(0, 300) + ['Where it comes from','Add a bet by hand','Open, '].map((x) => page().includes(x)));
  LAB.lbWho('jtt'); await t.wait(150); ok('and switches to JustTheTip\'s', /What JustTheTip has actually bet on/.test(page()) && !/Where it comes from/.test(page()));
  LAB.tab('tips'); await t.wait(150); ok('his page speaks of bets, not tips', !/\btips?\b/i.test(page().replace(/JustTheTip/g, '')), (page().replace(/JustTheTip/g, '').match(/.{30}\btips?\b.{20}/i) || [])[0]);
  ok('it is switched on for everyone', /var MBT_LIVE = true,/.test(require('fs').readFileSync(__dirname + '/index.html', 'utf8')));
  LAB.stagedForce(false); render_live = (LAB.tab('tips'), await t.wait(100), page()); ok('with it off, Live Tips is as it was, with no switch', /Live Tips/.test(render_live) && !/JTT bets/.test(render_live));
  LAB.tab('mybets'); ok('gone when it is switched off', LAB.mbtProbe(now).on === false && LAB.mbtProbe(now).slip === '' && LAB.state.view.tab !== 'mybets');
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.stack); process.exit(1); });
