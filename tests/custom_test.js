/* MY SIGNALS - a reader's own rule, tested on settled prices and matched to today's. */
const { boot, ok, wait } = require('./harness');
let pass = 0, fail = 0;
const o = (n, c, d) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + (d !== undefined ? '  ' + d : '')); } };
const COLS = ['d', 'p', 'm', 'ln', 'o', 'u', 'w', 'h5', 'h10', 'h20', 'av', 'op', 'mn', 'mt', 'hm', 'rs', 'a0', 'a1', 'a2', 't0', 't1', 't2', 'ls', 'pc', 'tt', 'sp'];
const MK = ['points', 'rebounds', 'assists', 'threes', 'steals', 'blocks', 'pra', 'pr', 'pa', 'ra'];
function file(rows, now, extra) {
  const cols = {}; COLS.forEach((c, i) => { cols[c] = rows.map((r) => r[i]); });
  return Object.assign({ updated: '2026-12-22T00:00Z', sport: 'nba', markets: MK, base: MK.slice(0, 6), dates: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'], players: Array.from({ length: 900 }, (_, i) => 'P' + i),
    n: rows.length, minGames: 5, teams: 30, cols, now: now || {}, opp: {}, last: {} }, extra || {});
}
(async () => {
  const t = await boot('nba'); const LAB = t.LAB, d = t.w.document, q = (s) => d.querySelector(s), qa = (s) => [...d.querySelectorAll(s)], txt = () => (q('.mk-cs') || { textContent: '' }).textContent;
  LAB.bkForce(true); await t.wait(200);
  const tabs = () => qa('.tab').map((x) => x.textContent.trim());
  o('the live address has no My signals tab', !tabs().includes('My signals'), tabs().join());
  LAB.tab('mysig'); await t.wait(100);
  o('and asking for it there falls back', !q('.mk-cs'));
  LAB.tab('crew'); await t.wait(100); o('nor a strip on Degen Crew', !q('.cs-strip'));
  LAB.csForce(true); await t.wait(100);
  o('on staging it sits after Degen Crew', tabs()[2] === 'My signals', tabs().join());
  o('and Degen Crew offers it', /My signals/.test((q('.cs-strip') || {}).textContent || ''));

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
  o('shots a game', await only('att', ['fga', 15]) === '400,240');
  o('threes and free throws read their own numbers', await only('att', ['threesAtt', 7]) === '400,240' && await only('att', ['fta', 3]) === '800,400' && await only('att', ['fta', 4]) === '0,0');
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
  o('a name is text, never markup', !q('.mk-cs b b') && /Hot <b>hand<\/b>/.test(q('.mk-left').textContent));
  o('nothing has settled since', /Since you saved it/.test(txt()) && /Nothing has settled since you saved it/.test(txt()));
  const st = JSON.parse(t.w.localStorage.getItem('jtt_my_signals')); st[0].at = '2026-12-02'; t.w.localStorage.setItem('jtt_my_signals', JSON.stringify(st)); LAB.csReload(); LAB.csOpen(st[0].id); await t.wait(100);
  o('results after saving are counted apart from the test', /200 bets/.test(qa('.mk-cs .fan-sec h2')[0].textContent) && /400 bets/.test(qa('.mk-cs .fan-sec h2')[1].textContent), qa('.mk-cs .fan-sec h2').map((x) => x.textContent).join('|'));
  LAB.csName('Renamed'); LAB.csSave(); await t.wait(50);
  o('a new name keeps that record', LAB.csProbe().saved[0].at === '2026-12-02' && LAB.csProbe().saved[0].n === 'Renamed');
  LAB.csCond(0, 1, 80); await t.wait(50); o('a changed rule warns first', /starts its .since you saved it. record again/.test(txt()));
  LAB.csSave(); await t.wait(50); o('and then starts it again', LAB.csProbe().saved[0].at !== '2026-12-02');
  LAB.tab('crew'); await t.wait(100); o('saved signals show on Degen Crew as the reader\'s own', /Renamed/.test(q('.cs-strip').textContent) && /not the site/.test(q('.cs-strip').textContent));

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
  o('and who fits is listed with his price and bookmaker', P.live.length === 1 && /Fits today1/.test(txt()) && /Al One/.test(q('.cs-row').textContent) && /\$1\.95Bet365/.test(q('.cs-row').textContent) && /8 of last 10/.test(q('.cs-row').textContent), (q('.cs-row') || {}).textContent);
  o('attempts, pace, total and spread come through for today', JSON.stringify(['a0', 'a1', 'a2', 't0', 't1', 't2', 'ls', 'pc', 'tt', 'sp'].map((k) => P.today[0].x[k])) === '[152,61,40,31,5,-20,1,29,2285,65]', JSON.stringify(P.today[0].x));
  LAB.csCondAdd('attt'); LAB.csCondAdd('pace'); LAB.csCond(2, 0, 'slow'); LAB.csCondAdd('spread'); LAB.csCond(3, 0, 'dog'); await t.wait(50);
  o('and the row shows what the rule asked about', /15\.2 shots a game, last 3 up 3\.1 · BOS 2nd slowest · NY \+6\.5/.test((q('.cs-row') || {}).textContent), (q('.cs-row') || {}).textContent);
  LAB.csCondAdd('venue'); await t.wait(50); o('nobody fitting says so', LAB.csProbe().live.length === 0 && /Nobody fits it/.test(txt()));
  N.data.fixture = keep.f; N.data.odds = keep.o;
  o('it never tells anyone to bet', !/\b(best bet|lock|must bet|you should|recommended)\b/i.test(txt()));
  LAB.csSet(null); await t.wait(50); o('with no file it says so', /not on the site yet/.test(txt()));
  LAB.csForce(null);
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(e.stack); process.exit(1); });
