/* MY SIGNALS - a reader's own rule, tested on settled prices and matched to today's. */
const { boot, ok, wait } = require('./harness');
let pass = 0, fail = 0;
const o = (n, c, d) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (d !== undefined ? '  ' + d : '')); } };
const COLS = ['d', 'p', 'm', 'ln', 'o', 'u', 'w', 'h5', 'h10', 'h20', 'av', 'op', 'mn', 'mt', 'hm', 'rs', 'a0', 'a1', 'a2', 't0', 't1', 't2', 'ls', 'pc', 'tt', 'sp', 'px', 'ml'];
const MK = ['points', 'rebounds', 'assists', 'threes', 'steals', 'blocks', 'pra', 'pr', 'pa', 'ra'];
function file(rows, now, extra) {
  const cols = {}; COLS.forEach((c, i) => { cols[c] = rows.map((r) => r[i]); });
  return Object.assign({ updated: '2026-12-22T00:00Z', sport: 'nba', markets: MK, base: MK.slice(0, 6), dates: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], players: Array.from({ length: 900 }, (_, i) => 'P' + i),
    n: rows.length, minGames: 5, teams: 30, cols, now: now || {}, opp: {}, last: {} }, extra || {});
}
(async () => {
  const t = await boot('nba'); const LAB = t.LAB, d = t.w.document, q = (s) => d.querySelector(s), qa = (s) => [...d.querySelectorAll(s)], txt = () => (q('.mk-cs') || { textContent: '' }).textContent;
  LAB.bkForce(true); await t.wait(200);
  const grid = () => (q('.cs-grid') || { textContent: '' }).textContent;
  LAB.tab('crew'); await t.wait(100); o('it is live: Degen Crew offers it without being asked', /New signal/.test(grid()), grid());
  LAB.crewOpen('mine'); await t.wait(60); o('with no staging label', !!q('.mk-cs') && !/Staging/.test(txt())); LAB.crewOpen(null);
  LAB.csForce(false); await t.wait(60); o('switched off, there is none of it on Degen Crew', !q('.cs-grid') && !/New signal/.test(q('#app').textContent));
  LAB.crewOpen('mine'); await t.wait(100); o('and asking for it there shows the tiles', !q('.mk-cs') && !!q('.ct-grid')); LAB.crewOpen(null);
  LAB.csForce(true); await t.wait(100);
  o('switched on, it is a group on Degen Crew, not a tab', /New signal/.test(grid()) && !qa('.tab').some((x) => /My signals/.test(x.textContent)), grid());

  // 800 points overs at 2.00: the 400 in form win 60%, the rest 40%. 40 rebounds rows beside them.
  const rows = [];
  for (let i = 0; i < 800; i++) { const hot = i < 400, k = i % 10; rows.push([Math.floor(i % 4), i, 0, 205, 200, 180, (hot ? k < 6 : k < 4) ? 1 : 0, hot ? 4 : 1, hot ? 8 : 3, null, 250, hot ? 3 : 28, 320, 0, i % 2, 1, hot ? 180 : 60, hot ? 70 : 10, 30, hot ? 35 : 0, 0, hot ? 15 : 0, hot ? 1 : 0, hot ? 2 : 29, i % 4 === 3 ? (hot ? 2355 : 2155) : null, i % 4 === 3 ? (hot ? -75 : 75) : null]); }
  for (let i = 0; i < 40; i++) rows.push([3, i, 1, 55, 190, 190, 1, null, null, null, null, null, null, null, 0, null]);
  LAB.csSet(file(rows)); LAB.csNew(); await t.wait(100);
  o('a blank rule asks for a condition and offers examples', /Add a condition to test it on 840 settled/.test(txt()) && /not recommendations/.test(txt()) && q('.cs-save .fan-btn').disabled);
  LAB.csMkt('points'); LAB.csCondAdd('hit'); await t.wait(50);
  let P = LAB.csProbe();
  o('a rule picks out the lines that fit it', P.run.n === 400 && P.run.w === 240, JSON.stringify([P.run.n, P.run.w]));
  o('and returns what level stakes would have', Math.abs(P.run.roi - 20) < 1e-6, P.run.roi);
  o('beside what every over in that market returned', Math.abs(P.run.base) < 1e-6 && P.run.baseN === 800, P.run.base);
  o('and the range luck alone lands in', P.run.lo < -9 && P.run.lo > -11 && P.run.hi > 9 && P.run.hi < 11, P.run.lo + ' ' + P.run.hi);
  o('better than luck is still called possibly luck', /better than luck alone usually manages\. It can still be luck/.test(txt()));
  LAB.csSide('under'); LAB.csCond(0, 1, 80); await t.wait(50); P = LAB.csProbe();
  o('an under wins where the over lost, and counts his form the other way round', P.run.n === 0 && /No settled bet this season fits/.test(txt()), P.run.n);
  LAB.csCond(0, 1, 60); await t.wait(50); P = LAB.csProbe();
  o('an under rule uses the under price', P.run.n === 400 && P.run.w === 240 && Math.abs(P.run.roi - (0.6 * 1.8 - 1) * 100) < 1e-6, JSON.stringify([P.run.n, P.run.w, P.run.roi]));
  LAB.csSide('over'); LAB.csCond(0, 1, 70); LAB.csCondAdd('venue'); await t.wait(50); P = LAB.csProbe();
  o('conditions stack', P.run.n === 200, P.run.n);
  o('under 300 bets the return is held back', /ReturnNot yetshows at 300 bets, 100 to go/.test(txt()) && /Too few to judge/.test(txt()) && !/\+\d+\.\d%on level/.test(txt()));
  o('the hits are still shown', /Hit\d+ of 200/.test(txt()));
  LAB.csCondOff(1); LAB.csMkt(null); await t.wait(50); P = LAB.csProbe();
  o('a line whose facts were not known never passes', P.run.n === 400 && P.run.baseN === 840, P.run.n);
  LAB.csCondOff(0); LAB.csCondAdd('opp'); LAB.csCond(0, 0, 'least'); await t.wait(50);
  o('the fewest given up is the bottom of the ranking', LAB.csProbe().run.n === 400 && LAB.csProbe().run.w === 160, JSON.stringify(LAB.csProbe().run.w));
  ['min$', 'max$', 'avg', 'mins', 'trend'].forEach((k) => LAB.csCondAdd(k)); await t.wait(50);
  o('five conditions is the most', LAB.csProbe().rule.c.length === 5 && !q('.cs-add'));
  o('it counts the versions tried', LAB.csProbe().tried > 3 && /You have tried \d+ versions/.test(txt()), LAB.csProbe().tried);

  // attempts, pace, starts, line, total and spread
  const only = async (k, vals) => { LAB.csNew(); LAB.csMkt('points'); LAB.csCondAdd(k); (vals || []).forEach((v, j) => { if (v != null) LAB.csCond(0, j, v); }); await t.wait(30); const p = LAB.csProbe(); return p.run ? [p.run.n, p.run.w].join() : null; };
  o('shots a game', await only('att', ['fga', 'min', 15]) === '400,240');
  o('threes and free throws read their own numbers', await only('att', ['threesAtt', 'min', 7]) === '400,240' && await only('att', ['fta', 'min', 3]) === '800,400' && await only('att', ['fta', 'min', 4]) === '0,0');
  o('or at most', await only('att', ['fga', 'max', 10]) === '400,160');
  o('shots up is three or more', await only('attt', ['up', 'fga']) === '400,240' && await only('attt', ['flat', 'fga']) === '400,160');
  o('free throws up is one and a half or more', await only('attt', ['up', 'fta']) === '400,240' && await only('attt', ['up', 'threesAtt']) === '0,0');
  o('started or came off the bench', await only('start', ['yes']) === '400,240' && await only('start', ['no']) === '400,160');
  o('fast and slow opponents', await only('pace', ['fast', 5]) === '400,240' && await only('pace', ['slow', 5]) === '400,160');
  o('the size of the line', await only('lnmin', [20.5]) === '800,400' && await only('lnmin', [25.5]) === '0,0' && await only('lnmax', [20.5]) === '800,400');
  o('the spread is read from his own team\'s side', await only('spread', ['fav', 7]) === '100,40' || (await only('spread', ['fav', 7])).startsWith('100,'), await only('spread', ['fav', 7]));
  const tot = await only('total', ['min', 235.5]); P = LAB.csProbe();
  o('a game total only counts games that had one saved, and so does what it is compared with', tot.startsWith('100,') && P.run.baseN === 200, tot + ' ' + P.run.baseN);
  o('and it says how far back they go', /saved since 4 Dec only/.test(txt()) && /no conditions, since 4 Dec/.test(txt()), (txt().match(/saved since.{0,20}/) || [])[0]);
  LAB.csNew(); ['att', 'att', 'att', 'att'].forEach((k) => LAB.csCondAdd(k)); await t.wait(30);
  o('attempts can be asked three times, each starting on a different stat', LAB.csProbe().rule.c.map((c) => c[1]).join() === 'fga,threesAtt,fta', JSON.stringify(LAB.csProbe().rule.c));

  LAB.csNew(); ['attt', 'attt', 'attt'].forEach((k) => LAB.csCondAdd(k)); await t.wait(30);
  o('and so can their trend', LAB.csProbe().rule.c.map((c) => c.join()).join('|') === 'attt,up,fga|attt,up,threesAtt|attt,up,fta', JSON.stringify(LAB.csProbe().rule.c));

  // saving
  LAB.csNew(); LAB.csMkt('points'); LAB.csCondAdd('hit'); LAB.csName('Hot <b>hand</b>'); LAB.csSave(); await t.wait(100); P = LAB.csProbe();
  o('it saves in the browser, dated', P.saved.length === 1 && /^\d{4}-\d\d-\d\d$/.test(P.saved[0].at) && JSON.parse(t.w.localStorage.getItem('jtt_my_signals'))[0].n === 'Hot <b>hand</b>');
  o('a name is text, never markup', !q('.mk-cs b b') && /Hot <b>hand<\/b>/.test(q('.mk-left').textContent), txt().slice(0, 200));
  o('nothing has settled since', /Since you saved it/.test(txt()) && /Nothing has settled since you saved it/.test(txt()));
  const st = JSON.parse(t.w.localStorage.getItem('jtt_my_signals')); st[0].at = '2026-12-02'; t.w.localStorage.setItem('jtt_my_signals', JSON.stringify(st)); LAB.csReload(); LAB.csOpen(st[0].id); await t.wait(100);
  o('results after saving are counted apart from the test', /200 bets/.test(qa('.mk-cs .fan-sec h2')[1].textContent) && /400 bets/.test(qa('.mk-cs .fan-sec h2')[2].textContent), qa('.mk-cs .fan-sec h2').map((x) => x.textContent).join('|'));
  o('a saved signal opens on who fits and its record, not the form', !q('.cs-box') && /Since you saved it/.test(txt()) && /Edit/.test(txt()));
  LAB.csEdit(); LAB.csName('Renamed'); LAB.csSave(); await t.wait(50);
  o('a new name keeps that record', LAB.csProbe().saved[0].at === '2026-12-02' && LAB.csProbe().saved[0].n === 'Renamed');
  LAB.csEdit(); LAB.csCond(0, 1, 80); await t.wait(50); o('a changed rule warns first', /starts its .since you saved it. record again/.test(txt()));
  LAB.csSave(); await t.wait(50); o('and then starts it again', LAB.csProbe().saved[0].at !== '2026-12-02');
  LAB.tab('crew'); LAB.crewOpen(null); await t.wait(100); o('saved signals show on Degen Crew as the reader\'s own', /Renamed/.test(grid()));

  // links
  LAB.csOpen(LAB.csProbe().saved[0].id); const u = LAB.csShare(); LAB.csNew(); await t.wait(50);
  t.w.location.hash = u.slice(u.indexOf('#')); await t.wait(400); P = LAB.csProbe();
  o('a link opens the same rule without saving it', P.id === null && P.rule.n === 'Renamed' && P.rule.c[0].join() === 'hit,10,80' && P.saved.length === 1 && /came from a link/.test(txt()), JSON.stringify(P.rule));
  const bad = encodeURIComponent(JSON.stringify(['x', 'sideways', ['points', '<img>'], [['hit', 7, '"><img src=x onerror=1>'], ['constructor', 1], ['opp', 'most', 5]]]));
  t.w.location.hash = '#/mysignals?s=' + bad; await t.wait(400); P = LAB.csProbe();
  o('a doctored link is cut back to what the page offers', P.rule.s === 'over' && P.rule.m.join() === 'points' && JSON.stringify(P.rule.c) === '[["hit",10,70],["opp","most",5]]' && !q('.mk-cs img'), JSON.stringify(P.rule));
  t.w.location.hash = '#/mysignals?s=nonsense'; await t.wait(400); o('and nonsense says so', /does not hold a signal/.test(txt()));
  LAB.csOpen(LAB.csProbe().saved[0].id); LAB.csDel(); await t.wait(50); o('deleting asks first', LAB.csProbe().saved.length === 1 && /Tap again to delete/.test(txt()));
  LAB.csDel(); await t.wait(50); o('then deletes', LAB.csProbe().saved.length === 0);

  // today
  const N = LAB.state.sports.nba, keep = { f: N.data.fixture, o: N.data.odds }, W = t.w.Date, at = W.now() + 5 * 3600e3, et = (ms) => new Date(ms - 5 * 3600e3).toISOString().slice(0, 10);
  N.data.fixture = [{ home: 'BOS', away: 'NY', utc: new Date(at).toISOString() }, { home: 'BOS', away: 'LAL', utc: new Date(at + 24 * 3600e3).toISOString() }];
  N.data.odds = { lines: [{ player: 'Al One', market: 'points', line: 20.5, over: 1.9, under: 1.85, book: 'TAB' }, { player: 'Al One', market: 'points', line: 20.5, over: 1.95, under: 1.8, book: 'Bet365' }, { player: 'Al One', market: 'points', line: 24.5, over: 2.6, under: 1.45, book: 'TAB' },
    { player: 'Al One', market: 'pr', line: 26.0, over: 1.9, under: 1.9, book: 'TAB' }, { player: 'No Facts', market: 'points', line: 9.5, over: 1.9, under: 1.9, book: 'TAB' }], alt: [], books: [], matchOdds: [{ home: 'BOS', away: 'NY', start: new Date(at).toISOString(), total: { points: 228.5 }, line: { home: -6.5, away: 6.5 } }] };
  const g = Array.from({ length: 12 }, (_, i) => [i < 4 ? 15 : 25, 5, 5, 1, 1, 0]);
  LAB.csSet(file(rows, { 'Al One': { t: 'NY', pos: 'G', n: 12, mn: 330, mt: 40, a: [152, 61, 40], at: [31, 5, -20], ls: 1, s: [260, 60, 60, 12, 12, 0], g } }, { opp: { 'BOS|G': [2, 1, 1, 1, 1, 1, 1, 1, 1, 1] }, last: { NY: et(at - 24 * 3600e3) }, pace: { BOS: 29 } }));
  LAB.csNew(); LAB.csCondAdd('hit'); await t.wait(100); P = LAB.csProbe();
  o('today\'s main line is the closest pair, at the best price across bookmakers', P.today.length === 1 && P.today[0].line === 20.5 && P.today[0].over === 1.95 && P.today[0].overBook === 'Bet365' && P.today[0].under === 1.85, JSON.stringify(P.today));
  o('with the facts the test uses', JSON.stringify([P.today[0].x.h5, P.today[0].x.h10, P.today[0].x.h20, P.today[0].x.av, P.today[0].x.op, P.today[0].x.hm, P.today[0].x.rs]) === '[5,8,null,217,2,0,0]', JSON.stringify(P.today[0].x));
  o('and who fits is listed with his price and bookmaker', P.live.length === 1 && /Fits now1/.test(txt()) && /Al One/.test(q('.cs-live .gl-row').textContent) && /\$1\.95 Bet365/.test(q('.cs-live .gl-row').textContent) && /8\/10LAST 10/.test(q('.cs-live .gl-row').textContent), (q('.cs-live .gl-row') || {}).textContent);
  o('attempts, pace, total and spread come through for today', JSON.stringify(['a0', 'a1', 'a2', 't0', 't1', 't2', 'ls', 'pc', 'tt', 'sp'].map((k) => P.today[0].x[k])) === '[152,61,40,31,5,-20,1,29,2285,65]', JSON.stringify(P.today[0].x));
  LAB.csCondAdd('attt'); LAB.csCondAdd('pace'); LAB.csCond(2, 0, 'slow'); LAB.csCondAdd('spread'); LAB.csCond(3, 0, 'dog'); await t.wait(50);
  o('and the row shows what the rule asked about', /15\.2 shots a game, last 3 up 3\.1Opponent.s pace: 2nd slowestNY \+6\.5/.test((q('.cs-live .gl-row') || {}).textContent), (q('.cs-live .gl-row') || {}).textContent);
  LAB.csCondAdd('venue'); await t.wait(50); o('nobody fitting says so', LAB.csProbe().live.length === 0 && /Nobody fits it/.test(txt()));
  // on its game's own page, as the other signals are
  LAB.csNew(); LAB.csMkt('points'); LAB.csCondAdd('hit'); LAB.csName('Streakers'); LAB.csSave(); await t.wait(60);
  const G0 = N.data.fixture[0], G1 = N.data.fixture[1]; let S0 = LAB.bkProbe('nba', G0).sig;
  o('a saved signal fires on its game beside the site\'s, never under a site tile\'s name', (S0.by['Al One'] || []).includes('Streakers (yours)') && /^Over 20\.5 Points @ 1\.95 Bet365$/.test((S0.list.find((x) => x.title === 'Streakers (yours)') || {}).bet), JSON.stringify(S0.list));
  o('and not on another game', !(LAB.bkProbe('nba', G1).sig.list || []).some((x) => /yours/.test(x.title)));
  LAB.tab('crew'); LAB.crewOpen(null); await t.wait(60); o('Degen Crew shows its card with how many fit', /1Streakers \(yours\)/.test(grid()), grid());
  o('and the rail lists it under its sport', /Streakers \(yours\)1NBA/.test(q('.mk-left').textContent), q('.mk-left').textContent.slice(0, 200));
  LAB.csForce(false); await t.wait(40); o('none of that happens when it is switched off', !(LAB.bkProbe('nba', G0).sig.list || []).some((x) => /yours/.test(x.title))); LAB.csForce(true);
  LAB.csOpen(LAB.csProbe().saved[0].id); LAB.csDel(); LAB.csDel(); await t.wait(60);
  o('and it goes when he deletes it', !(LAB.bkProbe('nba', G0).sig.list || []).some((x) => /yours/.test(x.title)) && LAB.csProbe().saved.length === 0);
  N.data.fixture = keep.f; N.data.odds = keep.o;

  // the Cheat Sheet's code starts its names with cs too, and a second function of one name silently replaces the first
  const page = require('fs').readFileSync(require('path').join(__dirname, 'index.html'), 'utf8'), dup = (re) => { const n = {}; (page.match(re) || []).forEach((x) => { n[x] = (n[x] || 0) + 1; }); return Object.keys(n).filter((x) => n[x] > 1); };
  o('no function or setting beginning cs is defined twice', !dup(/^function cs\w+/gm).concat(dup(/^var CS_\w+/gm)).length, dup(/^function cs\w+/gm).concat(dup(/^var CS_\w+/gm)).join());

  // positions
  const names = file(rows, {}, {}).players, nowP = {}; names.forEach((n, i) => { nowP[n] = { t: 'NY', pos: i ? 'C' : 'G', n: 30, mn: 330, mt: 0, s: [600, 0, 0, 0, 0, 0], g: Array(20).fill([20, 0, 0, 0, 0, 0]) }; });
  const FP = file(rows, nowP, {}), who = rows.filter((r) => r[1] === 0).length; LAB.csSet(FP, 'nba'); LAB.csNew('nba'); await t.wait(40);
  o('positions are live', !!q('.cs-pos') && LAB.csPosLive()); LAB.stagedForce(false); await t.wait(40); o('and can be switched off', !q('.cs-pos')); LAB.stagedForce(true); await t.wait(40);
  o('three for basketball, and Any', qa('.cs-pos button').map((x) => x.textContent).join() === 'Any,Guards,Forwards,Centres', qa('.cs-pos button').map((x) => x.textContent).join());
  LAB.csMkt('points'); LAB.csPos('G'); await t.wait(40); P = LAB.csProbe(); const allP = P.run.baseN;
  o('a position is a rule on its own, tested on his lines and compared with everybody\'s', P.run.n > 0 && P.run.n < allP && P.run.n === rows.filter((r) => r[1] === 0 && r[2] === 0).length, [P.run.n, allP, who].join());
  LAB.csPos('C'); await t.wait(20); o('two positions is either of them', LAB.csProbe().run.n === allP, LAB.csProbe().run.n); LAB.csPos('G');
  o('it takes none of the five conditions', /0 of 5/.test(txt()) && LAB.csProbe().rule.p.join() === 'C');
  const u4 = LAB.csShare(); LAB.csName('Bigs'); LAB.csSave(); await t.wait(40); o('saved and said in words', /Overs in Points, centres only/.test(txt()) && LAB.csProbe().saved.slice(-1)[0].p.join() === 'C', txt().slice(0, 200));
  LAB.csDel(); LAB.csDel(); LAB.csNew('nba'); t.w.location.hash = u4.slice(u4.indexOf('#')); await t.wait(300); o('a link carries the position', LAB.csProbe().rule.p.join() === 'C' && LAB.csProbe().rule.b === 0, JSON.stringify(LAB.csProbe().rule));
  LAB.csSport('nfl'); await t.wait(20); o('and another sport does not inherit it', LAB.csProbe().rule.p.length === 0); LAB.csNew('nba');

  // alt overs
  const F2 = file(rows, {}, {}), alt = { updated: F2.updated, sport: 'nba', n: F2.n, bands: [1, 2, 3, 4].map(() => ({ i: [], ln: [], o: [], w: [], h5: [], h10: [], h20: [] })) };
  for (let i = 0; i < 400; i++) { const b = alt.bands[2]; b.i.push(i ? 2 : 0); b.ln.push(275); b.o.push(250); b.w.push(i % 4 === 0 ? 1 : 0); b.h5.push(3); b.h10.push(i % 2 ? 8 : 2); b.h20.push(null); }
  LAB.csSet(F2, 'nba'); LAB.csSetAlt(alt, 'nba'); LAB.csNew('nba'); await t.wait(40);
  o('the alt line switch is live', /Main lineAlt line/.test(txt())); LAB.stagedForce(false); await t.wait(40);
  o('and can be switched off', !/Alt line/.test(txt())); LAB.stagedForce(true); await t.wait(40);
  o('and back on', /Main lineAlt line/.test(txt()));
  LAB.csSide('under'); LAB.csLine('alt'); LAB.csCondAdd('hit'); await t.wait(40); P = LAB.csProbe();
  o('alts are overs only, $2 to $3 to begin with', P.rule.s === 'over' && P.rule.b === 3 && !/UnderAny|Under\b.*Markets/.test(txt().slice(0, 300)), JSON.stringify(P.rule));
  o('tested on the alt: its own price, result and form', P.run.baseN === 400 && P.run.n === 200 && P.run.price === 2.5 && P.run.w === 0, [P.run.baseN, P.run.n, P.run.w, P.run.price].join());
  o('against every alt at that price, and says so', /Every alt over at \$2 to \$3/.test(txt()) && Math.abs(P.run.base - -37.5) < 1e-9, P.run.base);
  LAB.csBand('4'); await t.wait(20); o('another range is another test', LAB.csProbe().run.baseN === 0); LAB.csBand('3');
  const u3 = LAB.csShare(); LAB.csNew('nba'); t.w.location.hash = u3.slice(u3.indexOf('#')); await t.wait(300); o('a link keeps the alt range', LAB.csProbe().rule.b === 3);
  LAB.csSetAlt(Object.assign({}, alt, { updated: 'other' }), 'nba'); await t.wait(20); o('files from two different builds are never mixed', LAB.csProbe().run === null && /not on the site yet/.test(txt()));
  LAB.csLine('main'); await t.wait(20); o('and the main line still works', LAB.csProbe().run && LAB.csProbe().rule.b === 0);
  const pyB = [...require('fs').readFileSync(require('path').join(__dirname, '..', 'scripts', 'build_custom_signals.py'), 'utf8').match(/^BANDS = \[(.*)\]$/m)[1].matchAll(/\(([\d.]+), ([\d.]+), ([\d.]+)\)/g)].map((x) => x.slice(1).map(Number).join());
  o('the price ranges match the builder', pyB.join('|') === [...page.match(/CS_BANDS = \[(.*?)\]\];/)[1].matchAll(/, ([\d.]+), ([\d.]+), ([\d.]+)/g)].map((x) => x.slice(1).map(Number).join()).join('|'), pyB.join('|'));

  // the other sports
  const SP = LAB.csSpec(), py = require('fs').readFileSync(require('path').join(__dirname, '..', 'scripts', 'build_custom_signals.py'), 'utf8');
  const args = Object.keys(SP).map((k) => { const m = new RegExp("'" + k + "': \\{[\\s\\S]*?'wins': \\(([^)]*)\\), 'lv': (\\d+), 'rec': (\\d+)[\\s\\S]*?'vol': \\[([^\\]]*)\\][\\s\\S]*?'restCap': (\\d+)").exec(py); return [k, m && [m[1], m[2], m[3], m[4].replace(/'/g, ''), m[5]].join('|') === [SP[k].wins.join(', '), SP[k].lv, SP[k].rec, SP[k].vol.map((v) => v[0]).join(', '), SP[k].cap].join('|')]; });
  o('the page and the builder agree on each sport\'s numbers', args.length === 4 && args.every((x) => x[1]), JSON.stringify(args));
  const sports = { nfl: 'recYds', nhl: 'shots', nbl: 'points' };
  for (const k of Object.keys(sports)) {
    const F = file(rows.map((r) => r.concat([r[11], r[25] == null ? null : 150])), {}, { sport: k, markets: [sports[k], 'other'], base: [sports[k], 'other'], teams: k === 'nbl' ? 10 : 32 });
    const w = SP[k].wins; F.cols['h' + w[0]] = F.cols.h5; F.cols['h' + w[1]] = w[1] === 5 ? F.cols.h5 : F.cols.h10; LAB.csSet(F, k);
    LAB.csNew(k); await t.wait(60); const opts = qa('.cs-add option').map((x) => x.value).filter(Boolean); let bad = [];
    for (const c of opts) { LAB.csNew(k); LAB.csCondAdd(c); await t.wait(5); const r = LAB.csProbe().rule; if (r.c.length !== 1 || r.c[0].some((v) => v == null) || /undefined|NaN|\[object/.test(txt())) bad.push(c + ' ' + JSON.stringify(r.c)); }
    o(k + ': all ' + opts.length + ' conditions can be asked', opts.length >= 14 && !bad.length, bad.join('; '));
    let exs = []; for (let i = 0; i < SP[k].ex.length; i++) { LAB.csNew(k); LAB.csExample(i); const r = LAB.csProbe().rule; if (JSON.stringify(r.c) !== JSON.stringify(SP[k].ex[i][3]) || JSON.stringify(r.m) !== JSON.stringify(SP[k].ex[i][2])) exs.push(JSON.stringify(r)); }
    o(k + ': its examples are rules the page offers', !exs.length, exs.join('; '));
  }
  LAB.csNew('nfl'); LAB.csCondAdd('att'); LAB.csCond(0, 0, 'airYds'); await t.wait(20); let C = LAB.csProbe().rule.c[0];
  o('choosing air yards offers air-yard numbers', C[1] === 'airYds' && C[3] >= 20 && /80/.test(q('.cs-cond').textContent), C.join());
  o('a normal week is five to eight days off', (() => { LAB.csNew('nfl'); LAB.csCondAdd('rest'); LAB.csCond(0, 0, '1'); return LAB.csProbe().run.n; })() === 0);
  LAB.csNew('nfl'); LAB.csCondAdd('hit'); LAB.csCondAdd('att'); LAB.csSport('nhl'); await t.wait(20); C = LAB.csProbe().rule;
  o('changing sport keeps what still makes sense', C.k === 'nhl' && C.c.length === 1 && C.c[0][0] === 'hit', JSON.stringify(C));
  // anytime touchdowns: the yes only, and left out of "any"
  const td = file([[0, 1, 0, 5, 250, 0, 1], [0, 2, 0, 5, 300, 0, 0], [0, 4, 0, 5, 3400, 0, 0], [0, 3, 1, 505, 190, 190, 1]].map((r) => r.concat(Array(21).fill(1))), {}, { markets: ['anytimeTd', 'recYds'], base: ['anytimeTd', 'recYds'] });
  LAB.csSet(td, 'nfl'); LAB.csNew('nfl'); LAB.csCondAdd('venue'); const any = LAB.csProbe().run.n; LAB.csMkt('anytimeTd'); const yes = LAB.csProbe().run.n; LAB.csSide('under'); const no = LAB.csProbe().run.n;
  o('anytime touchdowns are asked for by name, and have no under to bet', any === 1 && yes === 2 && no === 0, [any, yes, no].join());
  LAB.csSide('over'); await t.wait(20); o('and a $34 backup is in neither the test nor what it is compared with', LAB.csProbe().run.baseN === 2 && /only at \$10 or shorter/.test(txt()), LAB.csProbe().run.baseN);
  const u2 = LAB.csShare(); LAB.csNew('nba'); t.w.location.hash = u2.slice(u2.indexOf('#')); await t.wait(400);
  o('a link carries its sport', LAB.csProbe().rule.k === 'nfl' && LAB.csProbe().rule.m.join() === 'anytimeTd');
  o('it never tells anyone to bet', !/\b(best bet|lock|must bet|you should|recommended)\b/i.test(txt()));
  LAB.csNew('nba'); LAB.csSet(null); await t.wait(50); o('with no file it says so', /not on the site yet/.test(txt()));
  LAB.csForce(null);
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(e.stack); process.exit(1); });
