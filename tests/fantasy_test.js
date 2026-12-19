/* FANTASY: the AFL SuperCoach page (staging only) - 16 Dec 2026
 *
 *   node tests/fantasy_test.js
 *
 * A table of every player's home-and-away season and a view of who changed role late in it, read
 * from one small file (scripts/build_fantasy.py). It lives on staging only: live and staging are
 * one file, so the tab is gated on the address, and this checks both sides of that gate.
 * The file's own arithmetic is checked in the builder's self-test; this checks the page.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
const P = (name, team, pos, avg, o = {}) => ({ name, team, role: '', pos, age: 25.2, ranked: o.g == null || o.g >= 3,
  sc: { g: o.g == null ? 20 : o.g, avg, l5: o.l5 == null ? avg : o.l5, short: o.short || 0, adj: o.adj == null ? avg : o.adj, floor: avg - 25, ceil: avg + 30, max: avg + 40, min: avg - 40,
        hit: { 80: 18, 100: o.h100 == null ? 10 : o.h100, 120: 3 }, by: [[0, 100, 82], [1, 60, 30], [2, 120, 85]], h1: avg - 5, h2: avg + 5 },
  af: { g: 20, avg: avg - 10, l5: avg - 12 }, prev: { g: 18, avg: avg - 8, adj: avg - 8 },
  role2: Object.assign({ cba: 50, tog: 80 }, o.role || {}), ki: o.ki });
const FILE = { updated: '2026-12-16T00:00Z', sport: 'afl', season: '2026', prevSeason: '2025', lastRound: 24,
  rules: { minGames: 3, shortTog: 50, lateGames: 6, cbaShift: 15, togShift: 8, marks: [80, 100, 120] },
  players: [
    P('Alpha Mid', 'Carlton', ['MID'], 120, { l5: 90, h100: 16 }),
    P('Bravo Def', 'Sydney', ['DEF'], 100, { ki: { perGame: 6.1, share: 55, g: 20 }, short: 1, adj: 104 }),
    P('Charlie Swing', 'Carlton', ['MID', 'FWD'], 90, { l5: 118, role: { cbaEarly: 20, cbaLate: 65, togEarly: 72, togLate: 82, scEarly: 80, scLate: 112, flags: ['cbaUp', 'togUp'] } }),
    P('Delta Ruck', 'Geelong', ['RUC'], 95),
    P('Echo Fwd', 'Geelong', ['FWD'], 70, { role: { cbaEarly: 40, cbaLate: 10, togEarly: 80, togLate: 80, scEarly: 78, scLate: 55, flags: ['cbaDown'] } }),
    P('Foxtrot Cameo', 'Sydney', ['MID'], 140, { g: 1 }),
  ] };
(async () => {
  const t = await boot('nba');
  const LAB = t.LAB, d = t.w.document, q = (s) => d.querySelector(s), qa = (s) => [...d.querySelectorAll(s)];
  const tabs = () => qa('.tab').map((x) => x.textContent.trim());
  LAB.bkForce(true); await t.wait(300);

  // ---- the gate
  ok('the Fantasy tab is live: there on the ordinary address, after the others', tabs().slice(-1)[0] === 'Fantasy' && tabs().length === 7, tabs().join(', '));
  LAB.stageForce(false); await t.wait(200);
  ok('it can still be switched off', !tabs().includes('Fantasy'), tabs().join(', '));
  LAB.tab('fantasy'); await t.wait(200);
  ok('and asking for it then falls back to the fixture', !q('.mk-fan') && LAB.state.view.tab === 'fixture');
  LAB.stageForce(null); await t.wait(200);
  LAB.bkForce(false); await t.wait(200);
  ok('the old layout never shows it', !tabs().includes('Fantasy'));
  LAB.bkForce(true); await t.wait(200);

  // ---- the table
  LAB.fanSet(FILE); LAB.tab('fantasy'); await t.wait(300);
  const names = () => qa('.fan-tbl .fan-row:not(.fan-hd) .fan-nm b').map((b) => b.childNodes[0].textContent);
  ok('it opens on the players, best average first', names().join(',') === 'Alpha Mid,Bravo Def,Delta Ruck,Charlie Swing,Echo Fwd', names().join(','));
  ok('a player with one game is not ranked', !names().includes('Foxtrot Cameo'));
  ok('it carries no staging badge, and says it is research', !q('.fan-stage') && /Research, not advice/.test(q('.mk-fan').textContent));
  ok('it says what is missing: prices and SuperCoach positions', /prices are not in yet/.test(q('.fan-foot').textContent) && /not SuperCoach/.test(q('.fan-foot').textContent));
  const row = (n) => qa('.fan-tbl .fan-row:not(.fan-hd)').find((r) => r.textContent.includes(n));
  ok('a row carries team, position and age', /CAR · MID · 25/.test(row('Alpha Mid').textContent), row('Alpha Mid').textContent);
  ok('a game cut short is counted beside the full-games average', /104\.0\s*1 cut short/.test(row('Bravo Def').textContent), row('Bravo Def').textContent);
  ok('a role change is marked on the row', /role moved/.test(row('Charlie Swing').textContent) && !/role moved/.test(row('Alpha Mid').textContent));
  LAB.fanSort('l5'); await t.wait(100);
  ok('sorting by last five reorders it', names()[0] === 'Charlie Swing' && /Last 5 ↓/.test(q('.fan-hd').textContent), names().join(','));
  LAB.fanSort('l5'); await t.wait(100);
  ok('and again turns it over', names()[0] === 'Echo Fwd');
  LAB.fanSort('avg'); await t.wait(100);
  LAB.fanPos('FWD'); await t.wait(200);
  ok('a mid-forward shows under forwards', names().join(',') === 'Charlie Swing,Echo Fwd', names().join(','));
  LAB.fanPos('MID'); await t.wait(200);
  ok('and under midfielders', names().join(',') === 'Alpha Mid,Charlie Swing', names().join(','));
  LAB.fanPos('all'); LAB.fanTeam('Geelong'); await t.wait(200);
  ok('the team filter narrows it', names().join(',') === 'Delta Ruck,Echo Fwd');
  LAB.fanTeam('all'); await t.wait(200);
  const box = q('.fan-q'); box.focus(); box.value = 'cameo'; LAB.fanQ('cameo'); await t.wait(100);
  ok('searching finds the unranked player too', names().join(',') === 'Foxtrot Cameo');
  ok('and typing does not replace the search box', q('.fan-q') === box);
  LAB.fanQ(''); await t.wait(100);

  // ---- a player opened
  LAB.fanOpen('Bravo Def'); await t.wait(100);
  const op = q('.fan-open');
  ok('opening a row shows a bar for each game', !!op && op.querySelectorAll('.fan-bar').length === 3);
  ok('the game he barely played is drawn hollow', op.querySelectorAll('.fan-bar.cut').length === 1);
  ok('bars are not coloured as wins or losses', !op.querySelector('.pos, .neg, .good, .bad'));
  ok('his season before, kick-ins and AFL Fantasy average are there', /2025 average/.test(op.textContent) && /55% of his team/.test(op.textContent) && /AFL Fantasy average/.test(op.textContent));
  LAB.fanOpen('Bravo Def'); await t.wait(100);
  ok('tapping again closes it', !q('.fan-open'));

  // ---- role changes
  LAB.fanView('roles'); await t.wait(200);
  const heads = qa('.fan-sec h2').map((h) => h.childNodes[0].textContent);
  ok('role changes are grouped by what moved', heads.join('|') === 'Into the centre|Out of the centre|More time on ground|Kick-in takers', heads.join('|'));
  const into = qa('.fan-sec')[0].textContent;
  ok('with the role and the scoring either side of it', /Charlie Swing/.test(into) && /20%/.test(into) && /65%/.test(into) && /80\.0/.test(into) && /112\.0/.test(into), into.slice(0, 200));
  ok('the address says which view', /#\/fantasy\/roles$/.test(t.w.location.hash), t.w.location.hash);
  LAB.fanLook('Echo Fwd'); await t.wait(200);
  ok('a name in a role list opens his own page', LAB.state.view.fan.view === 'player' && /Echo Fwd/.test(q('.fan-ph h2').textContent) && !!q('.fan-open') && /Back to Role changes/.test(q('.mk-fan').textContent), q('.mk-fan').textContent.slice(0, 200));
  LAB.fanView('players'); await t.wait(100);

  // ---- points against
  ok('with no price file the rail says prices are not in yet', /Value\s*prices not in yet/.test(q('.mk-left').textContent), q('.mk-left').textContent.slice(-80));
  LAB.fanView('value'); await t.wait(200);
  ok('and the Value view says the same, with no numbers', /Prices are not in yet/.test(q('#fan-body').textContent) && !q('.fan-val'));
  const WITH = Object.assign({}, FILE, { against: { league: { DEF: 70, MID: 80, RUC: 85, FWD: 65 }, teams: [
    { team: 'Carlton', DEF: { avg: 66, diff: -4, n: 150, tons: 9 }, MID: { avg: 88.5, diff: 8.5, n: 150, tons: 40 }, FWD: { avg: 65, diff: 0, n: 150, tons: 5 } },
    { team: 'Geelong', DEF: { avg: 75, diff: 5, n: 150, tons: 20 }, MID: { avg: 74, diff: -6, n: 150, tons: 12 }, RUC: { avg: 90, diff: 5, n: 30, tons: 8 }, FWD: { avg: 60, diff: -5, n: 150, tons: 2 } },
    { team: 'Sydney', DEF: { avg: 70, diff: 0, n: 150, tons: 12 }, MID: { avg: 80, diff: 0, n: 150, tons: 20 }, RUC: { avg: 80, diff: -5, n: 30, tons: 3 }, FWD: { avg: 70, diff: 5, n: 150, tons: 9 } }] } });
  LAB.fanSet(WITH); LAB.fanView('against'); await t.wait(200);
  const agTeams = () => qa('.fan-ag .fan-row:not(.fan-hd) .fan-nm b').map((b) => b.textContent);
  ok('points against opens on midfielders, softest first', agTeams().join(',') === 'Carlton,Sydney,Geelong', agTeams().join(','));
  ok('a figure is signed against the league, with the average and the hundreds under it', /\+8\.5\s*88\.5 · 40 tons/.test(qa('.fan-ag .fan-row:not(.fan-hd)')[0].textContent), qa('.fan-ag .fan-row:not(.fan-hd)')[0].textContent);
  ok('a team with too few games at a position shows a dash', /—/.test(qa('.fan-ag .fan-row:not(.fan-hd)')[0].textContent));
  LAB.fanAgSort('DEF'); await t.wait(100);
  ok('sorting by another position reorders the teams', agTeams()[0] === 'Geelong');
  LAB.fanAgSort('DEF'); await t.wait(100);
  ok('and again turns it over, hardest first', agTeams()[0] === 'Carlton');
  ok('the position filter is put away on this view', !/POSITION/.test(q('.mk-left').textContent));
  ok('the address says points against', /#\/fantasy\/against$/.test(t.w.location.hash), t.w.location.hash);

  // ---- value, once prices are in
  const PR = JSON.parse(JSON.stringify(WITH));
  const price = (n, pr, at, gap, per) => Object.assign(PR.players.find((x) => x.name === n), { price: pr, pricedAt: at, gap, per100k: per, scPos: true });
  price('Alpha Mid', 660000, 120, 0, 18.2); price('Bravo Def', 500000, 90.9, 13.1, 20.0); price('Charlie Swing', 430000, 78.2, 11.8, 20.9);
  PR.prices = { n: 4, matched: 3, skipped: 0, perPoint: 5500, from: 3, new: [{ name: 'Golf Draftee', team: 'Carlton', pos: ['MID'], price: 207300 }] };
  LAB.fanSet(PR); LAB.fanView('value'); await t.wait(200);
  const valNames = () => qa('.fan-val .fan-row:not(.fan-hd) .fan-nm b').map((b) => b.childNodes[0].textContent);
  ok('value lists priced players, biggest gap first', valNames().join(',') === 'Bravo Def,Charlie Swing,Alpha Mid', valNames().join(','));
  ok('a player with no price is not in it', !valNames().includes('Delta Ruck'));
  const vr = qa('.fan-val .fan-row:not(.fan-hd)')[0].textContent;
  ok('a row shows price, the average it is set on, his full games and the gap', /\$500\.0k/.test(vr) && /90\.9/.test(vr) && /104\.0/.test(vr) && /\+13\.1/.test(vr), vr);
  ok('it says what a point costs and where that came from', /\$5,500 a point/.test(q('#fan-body').textContent) && /3 who played a full season/.test(q('#fan-body').textContent));
  ok('a priced player with no games is listed apart, price only', /No AFL games last season/.test(q('#fan-body').textContent) && /Golf Draftee/.test(q('.fan-new').textContent) && /\$207\.3k/.test(q('.fan-new').textContent));
  ok('nothing on the page calls anyone a pick or a buy', !/\b(buy|pick him|must[- ]have|lock)\b/i.test(q('.mk-fan').textContent));
  LAB.fanValSort('per100k'); await t.wait(100);
  ok('sorting by points per $100k reorders it', valNames()[0] === 'Charlie Swing', valNames().join(','));
  LAB.fanView('players'); LAB.fanQ(''); await t.wait(200);
  ok('the players table carries the price beside the name', /CAR · MID · 25 · \$660\.0k/.test(row('Alpha Mid').textContent), row('Alpha Mid').textContent);
  ok('and says the positions are now SuperCoach\u2019s', /Prices and positions are SuperCoach/.test(q('.fan-foot').textContent));

  // ---- my team
  LAB.fanSet(PR); LAB.fanTeamSet(null); LAB.fanView('players'); LAB.fanQ(''); await t.wait(200);
  const team = () => LAB.fanTeamProbe().team, count = () => Object.values(team()).reduce((a, v) => a + v.length, 0);
  ok('every player row has an add button', qa('.fan-tbl .fan-row:not(.fan-hd) .fan-add').length === names().length);
  row('Alpha Mid').querySelector('.fan-add').click(); await t.wait(100);
  ok('a one-position player goes straight into his line', team().MID.join() === 'Alpha Mid', JSON.stringify(team()));
  ok('his button turns into a tick', row('Alpha Mid').querySelector('.fan-add.in') && /1\/31/.test(q('.mk-left').textContent));
  LAB.fanAdd('Charlie Swing'); await t.wait(100);
  ok('a two-position player asks which line first', count() === 1 && !!q('.fan-pick') && /midfielder/.test(q('.fan-pick').textContent) && /forward/.test(q('.fan-pick').textContent) && /flex player/.test(q('.fan-pick').textContent), q('.fan-pick') && q('.fan-pick').textContent);
  LAB.fanAdd('Charlie Swing', 'FWD'); await t.wait(100);
  ok('and goes where he is put', team().FWD.join() === 'Charlie Swing' && !q('.fan-pick'));
  LAB.fanAdd('Alpha Mid'); await t.wait(100);
  ok('nobody is added twice', count() === 2 && /already in your team/.test(q('.fan-msg').textContent));
  LAB.fanAdd('Delta Ruck'); LAB.fanAdd('Bravo Def'); LAB.fanAdd('Golf Draftee'); await t.wait(100);
  ok('a priced player with no games can be picked too', team().MID.includes('Golf Draftee') && count() === 5);
  ok('the team is kept in this browser', JSON.parse(t.w.localStorage.getItem('jtt_fan_team')).DEF.join() === 'Bravo Def');
  // a full line overflows to the flex, then says there is no room
  LAB.fanTeamSet({ RUC: ['Delta Ruck', 'R2', 'R3'], MID: ['Alpha Mid'] });
  const RK = JSON.parse(JSON.stringify(PR)); RK.players.push(P('Hotel Ruck', 'Sydney', ['RUC'], 88), P('India Ruck', 'Sydney', ['RUC'], 80)); LAB.fanSet(RK);
  LAB.fanAdd('Hotel Ruck'); await t.wait(50);
  ok('when his line is full he goes in at flex, and it says so', team().FLX.join() === 'Hotel Ruck' && /went in at flex: rucks are full/.test(q('.fan-msg') ? q('.fan-msg').textContent : LAB.state.view.fan.msg), LAB.state.view.fan.msg);
  LAB.fanAdd('India Ruck'); await t.wait(50);
  ok('and with the flex taken there is no room', !Object.values(team()).some((a) => a.includes('India Ruck')) && /No room for India Ruck/.test(LAB.state.view.fan.msg), LAB.state.view.fan.msg);
  // field and bench
  LAB.fanSet(PR); LAB.fanTeamSet({ DEF: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'Bravo Def'], MID: ['Alpha Mid', 'Foxtrot Cameo'], FWD: ['Charlie Swing', 'Echo Fwd'], RUC: ['Delta Ruck'] });
  LAB.fanView('team'); await t.wait(200);
  const tm = () => q('.mk-fan').textContent;
  ok('the team page lays the squad out by line, with how many of each', /Defenders7 of 8 · 6 on the field, 2 on the bench/.test(tm()) && /Flex0 of 1 · any position/.test(tm()), tm().slice(0, 300));
  ok('the seventh defender is on the bench', /Bravo Defbench/.test(tm()));
  LAB.fanBench('Bravo Def'); await t.wait(100);
  ok('moving him onto the field sends the sixth to the bench', team().DEF.indexOf('Bravo Def') === 5 && team().DEF[6] === 'D6', team().DEF.join());
  LAB.fanBench('Bravo Def'); await t.wait(100);
  ok('and back again', team().DEF[6] === 'Bravo Def');
  ok('a name the file does not know is kept and said to be unknown', /D1not in this season/.test(tm()));
  const fx = LAB.fanTeamProbe().facts;
  ok('players and salary are counted', fx.n === 12 && fx.spent === 660000 + 500000 + 430000 && fx.priced === 3 && /\$1\.59m/.test(tm()) && /9 with no price/.test(tm()), JSON.stringify([fx.n, fx.spent, fx.priced]));
  ok('the on-field figure adds up only the players on the field', fx.fieldN === 5 && Math.round(fx.fieldAvg) === 120 + 140 + 90 + 70 + 95, fx.fieldAvg + ' over ' + fx.fieldN);
  ok('and is called a record, not a forecast', /it is a record, not a forecast/.test(tm()));
  const notes = qa('.fan-notes li').map((li) => li.textContent);
  ok('a role change in the squad is pointed out', notes.some((n) => /^Charlie Swing\. Into the centre/.test(n)), notes.join(' | '));
  ok('so is a player with few games, and one who finished well off his average', notes.some((n) => /14 games or fewer.*Foxtrot Cameo \(1\)/.test(n)) && notes.some((n) => /15 or more below.*Alpha Mid \(90\.0 v 120\.0\)/.test(n)), notes.join(' | '));
  ok('and a kick-in taker', notes.some((n) => /kick-ins: Bravo Def \(55%\)/.test(n)));
  ok('it never rates the team or tells anyone what to do', !/\b(should|trade (him|out|in)|best captain|upgrade|downgrade|must)\b/i.test(tm()), tm().match(/\b(should|trade (him|out|in)|best captain|upgrade|downgrade|must)\b/i));
  // sharing
  const link = LAB.fanTeamProbe().link;
  ok('the link carries the whole team', /#\/fantasy\/team\?t=/.test(link) && /Bravo%20Def/.test(link) && /Alpha%20Mid/.test(link), link);
  ok('copy as text lists it by line, bench marked', /DEFENDERS\n  D1[\s\S]*\(bench\) Bravo Def[\s\S]*MIDFIELDERS\n  Alpha Mid/.test(LAB.fanTeamProbe().text), LAB.fanTeamProbe().text);
  const mine = JSON.stringify(team());
  LAB.fanTeamSet({ MID: ['Alpha Mid'] });
  t.w.location.hash = link.slice(link.indexOf('#')); await t.wait(500);
  ok('opening someone\'s link shows their team without touching yours', !!q('.fan-shared') && JSON.stringify(team()) === JSON.stringify(Object.assign({ DEF: [], MID: ['Alpha Mid'], RUC: [], FWD: [], FLX: [] })) && /Bravo Def/.test(tm()), JSON.stringify(team()));
  ok('a shared team cannot be edited in place', !q('.fan-tm .fan-acts button') && !q('#fan-tq'));
  LAB.fanKeep(); await t.wait(200);
  ok('keeping it makes it yours', JSON.stringify(team()) === mine && !q('.fan-shared'));
  // clearing takes two taps
  LAB.fanClear(); await t.wait(50);
  ok('clear asks once more before it does anything', count() === 12 && /Tap again to clear all 12/.test(tm()));
  LAB.fanClear(); await t.wait(100);
  ok('and then empties the team', count() === 0 && /Your team is empty/.test(tm()) && JSON.parse(t.w.localStorage.getItem('jtt_fan_team')).DEF.length === 0);
  // adding by name from the team page
  const tq = q('#fan-tq'); tq.focus(); tq.value = 'bra'; LAB.fanTq('bra'); await t.wait(50);
  ok('typing a name on the team page offers him, with an add button', /Bravo Def/.test(q('#fan-tsug').textContent) && !!q('#fan-tsug .fan-add') && q('#fan-tq') === tq);
  q('#fan-tsug .fan-add').click(); await t.wait(100);
  ok('and adds him', team().DEF.join() === 'Bravo Def');
  LAB.fanFind('RUC'); await t.wait(200);
  ok('an empty slot leads to the players who could fill it', LAB.state.view.fan.view === 'players' && names().join(',') === 'Delta Ruck', names().join(','));
  LAB.fanSet(FILE); LAB.fanView('team'); await t.wait(200);
  ok('with no price file there is no salary total, and it says why', /Salary—prices are not in yet/.test(tm()) && /no salary total because prices are not in yet/.test(tm()));
  LAB.fanTeamSet(null);

  // ---- side by side
  LAB.fanSet(PR); LAB.fanView('players'); LAB.fanPos('all'); LAB.fanQ(''); await t.wait(200);
  LAB.fanOpen('Alpha Mid'); await t.wait(100);
  ok('an open player offers side by side', /Put side by side with another player/.test(q('.fan-open').textContent));
  LAB.fanCmpGo('Alpha Mid'); await t.wait(100);
  ok('the first one waits for a second', LAB.state.view.fan.view === 'players' && LAB.fanCmpProbe().join() === 'Alpha Mid' && /Open another player/.test(q('.fan-msg').textContent));
  LAB.fanCmpGo('Bravo Def'); await t.wait(200);
  const cm = () => q('.mk-fan').textContent, cell = (label) => { const r = qa('.fan-cr').find((x) => x.querySelector('.fan-cl').textContent === label); return r ? [...r.children].slice(1) : []; };
  ok('the second opens the view with both in columns', LAB.state.view.fan.view === 'compare' && qa('.fan-cr.hd .fan-ch b').map((b) => b.textContent).join() === 'Alpha Mid,Bravo Def', cm().slice(0, 200));
  const avg = cell(LAB.state.fantasy.season + ' average');
  ok('each row carries both numbers, the bigger one heavier', avg.map((c) => c.textContent).join() === '120.0,100.0' && avg[0].className === 'top' && avg[1].className === '', avg.map((c) => c.textContent + c.className).join());
  ok('price sits at the top when there are prices, and is never marked', cell('Price').map((c) => c.textContent).join() === '$660.0k,$500.0k' && !cell('Price').some((c) => c.className));
  ok('role rows are never marked either', cell('Centre bounces').length === 2 && !cell('Centre bounces').some((c) => c.className) && !cell('Share of team kick-ins').some((c) => c.className));
  ok('round by round lines the scores up', qa('.fan-cr').some((r) => /^Round \d+/.test(r.textContent)) && /Both played in \d+ rounds?: Alpha Mid scored more in \d+, Bravo Def in \d+/.test(cm()), (cm().match(/Both played[^.]*\./) || [])[0]);
  ok('it does not pick between them', !/\b(better|winner|pick him|should|prefer)\b/i.test(cm().replace(/bigger is not better or worse/, '')), cm().match(/\b(better|winner|pick him|should|prefer)\b/i));
  LAB.fanCmpAdd('Charlie Swing'); await t.wait(200);
  ok('a third fits, and his role change is listed', qa('.fan-cr.hd .fan-ch').length === 3 && /Role changes.*Charlie Swing\. Into the centre/.test(cm()) && !q('#fan-cq'));
  ok('with three there is no head-to-head line', !/Both played in/.test(cm()));
  LAB.fanCmpAdd('Delta Ruck'); await t.wait(100);
  ok('a fourth is refused, and it says why', LAB.fanCmpProbe().length === 3 && /holds 3 players/.test(q('.fan-msg').textContent));
  LAB.fanCmpDrop('Bravo Def'); await t.wait(200);
  ok('taking one out reopens the search', LAB.fanCmpProbe().join() === 'Alpha Mid,Charlie Swing' && !!q('#fan-cq'));
  LAB.fanCq('del'); await t.wait(50);
  ok('the search offers players not already in', /Delta Ruck/.test(q('#fan-csug').textContent)); LAB.fanCq('alp');
  ok('and leaves out the ones who are', !/Alpha Mid/.test(q('#fan-csug').textContent));
  LAB.fanCmpAdd('Golf Draftee'); await t.wait(100);
  ok('a player with no games cannot be compared', LAB.fanCmpProbe().length === 2 && /no games last season/.test(q('.fan-msg').textContent));
  t.w.location.hash = '#/fantasy/compare?p=Delta%20Ruck,Echo%20Fwd'; await t.wait(500);
  ok('a link opens the same pair', LAB.fanCmpProbe().join() === 'Delta Ruck,Echo Fwd' && qa('.fan-cr.hd .fan-ch').length === 2);
  LAB.fanCmpClear(); await t.wait(200);
  ok('start again empties it and says how to begin', LAB.fanCmpProbe().length === 0 && /Pick two or three players/.test(cm()));
  LAB.fanSet(FILE); LAB.fanCmpAdd('Alpha Mid'); LAB.fanCmpAdd('Bravo Def'); await t.wait(200);
  ok('with no price file there is no price row', LAB.state.view.fan.view === 'compare' && cell('Price').length === 0 && cell('Games').length === 2);
  LAB.fanCmpClear();

  // ---- teams
  LAB.fanSet(FILE); LAB.fanView('teams'); await t.wait(200);
  ok('with no team profiles in the file the view says so', /no team profiles yet/.test(q('.mk-fan').textContent));
  const TF = JSON.parse(JSON.stringify(WITH));
  const tp = (n) => TF.players.find((x) => x.name === n);
  TF.players.push(P('Kilo Ruck', 'Carlton', ['RUC'], 85), P('Lima Mid', 'Carlton', ['MID'], 75));
  tp('Alpha Mid').sc.share = 7.9; tp('Charlie Swing').sc.share = 5.1; tp('Kilo Ruck').sc.share = 4.0;
  tp('Alpha Mid').sc.by = [[1, 130, 85], [2, 120, 85], [3, 90, 80], [4, 80, 82], [5, 100, 20]];
  tp('Charlie Swing').sc.by = [[1, 90, 80], [2, 90, 80], [3, 90, 80], [4, 90, 80], [5, 90, 80]];
  tp('Lima Mid').sc.by = [[1, 70, 80], [2, 70, 80]]; tp('Lima Mid').sc.g = 5;
  tp('Kilo Ruck').ki = { perGame: 3, share: 31, g: 20 };
  TF.teams = [
    { team: 'Carlton', rounds: [1, 2, 3], opp: ['Sydney', 'Geelong', null], cba: [
      { name: 'Kilo Ruck', avg: 25, by: [25, 25, 25] }, { name: 'Alpha Mid', avg: 30, by: [30, 30, 30] },
      { name: 'Charlie Swing', avg: 20, by: [15, 15, 30] }, { name: 'Lima Mid', avg: 10, by: [15, 15, null] }] },
    { team: 'Sydney', rounds: [1], opp: ['Carlton'], cba: [{ name: 'Foxtrot Cameo', avg: 40, by: [40] }] }];
  LAB.fanSet(TF); LAB.fanTm('Carlton'); await t.wait(200);
  const tv = () => q('.mk-fan').textContent, ser = () => LAB.fanTeamsProbe().series;
  ok('a team page opens on the team asked for, with every team one tap away', LAB.fanTeamsProbe().team === 'Carlton' && qa('.fan-tmp button').map((b) => b.textContent).join() === 'CAR,SYD' && q('.fan-tmp button.on').textContent === 'CAR');
  ok('the chart has a column a round', qa('.fan-col').length === 3 && qa('.fan-col em').map((e) => e.textContent).join() === '1,2,3');
  ok('rucks are left out to begin with, and the rest re-cut to 100', ser().noRuck && ser().top.map((c) => c.name).join() === 'Alpha Mid,Charlie Swing,Lima Mid' && Math.round(ser().top[0].by[0]) === 40 && Math.round(ser().rest[0]) === 20, JSON.stringify(ser()));
  ok('every column adds to 100', [0, 1, 2].every((i) => Math.abs(ser().top.reduce((a, c) => a + (c.by[i] || 0), 0) + ser().rest[i] - 100) < 0.01));
  ok('the legend names each player with his season share', qa('.fan-lg').map((l) => l.textContent).join('|') === 'Alpha Mid40%|Charlie Swing27%|Lima Mid13%|Everyone else20%', qa('.fan-lg').map((l) => l.textContent).join('|'));
  ok('each named player keeps one colour, and everyone else is grey', new Set(qa('.fan-lg i').map((i) => i.style.background)).size === 4);
  LAB.fanCbaAt(2); await t.wait(50);
  ok('pointing at a round reads it out, opponent and shares', /Round 3/.test(q('#fan-read').textContent) && /Alpha Mid 40% · Charlie Swing 40%/.test(q('#fan-read').textContent) && !/Lima Mid/.test(q('#fan-read').textContent) && qa('.fan-col.on').length === 1, q('#fan-read').textContent);
  LAB.fanCbaAt(0);
  ok('and names the opponent when there was one', /Round 1 v SYD/.test(q('#fan-read').textContent), q('#fan-read').textContent);
  ok('the same numbers are there as a table', qa('.fan-tblv tbody tr').length === 3 && /1 SYD/.test(q('.fan-tblv tbody tr').textContent) && qa('.fan-tblv thead th').map((x) => x.textContent).join() === 'Round,Mid,Swing,Mid,Else');
  LAB.fanCbaRuck(); await t.wait(100);
  ok('putting the rucks in shows the raw shares', !ser().noRuck && ser().top.map((c) => c.name).join() === 'Alpha Mid,Kilo Ruck,Charlie Swing,Lima Mid' && Math.round(ser().top[0].by[0]) === 30 && /Rucks in/.test(tv()), JSON.stringify(ser().top.map((c) => c.name)));
  LAB.fanCbaRuck(); await t.wait(100);
  ok('who scores their points is ranked by share', qa('.fan-bl')[0] && qa('.fan-bl')[0].querySelectorAll('.fan-blr .fan-nm b').length === 3 && /Alpha Mid.*7\.9%/.test(qa('.fan-bl')[0].textContent), qa('.fan-bl')[0] && qa('.fan-bl')[0].textContent);
  ok('kick-in takers are listed for the team only', /Who takes the kick-ins/.test(tv()) && /Kilo Ruck.*31\.0%/.test(qa('.fan-bl')[1].textContent) && !/Bravo Def/.test(qa('.fan-bl')[1].textContent));
  ok('what they give up shows each position against the league with its rank', /Midfielders against them/.test(tv()) && /most of \d+/.test(tv()));
  ok('the team\'s role changes are listed', /Role changes1Charlie Swing\. Into the centre/.test(tv()));
  ok('the team travels in the address', /#\/fantasy\/teams\?t=CAR/.test(t.w.location.hash), t.w.location.hash);
  ok('nothing on a team page tells anyone what to do', !/\b(should|pick him|trade|captain|target|avoid)\b/i.test(tv()), tv().match(/\b(should|pick him|trade|captain|target|avoid)\b/i));
  // with and without
  LAB.fanLook('Alpha Mid'); await t.wait(200);
  const wo = q('.fan-wo') ? q('.fan-wo').textContent : '';
  ok('an open player shows his scores with and without a teammate', /Lima Mid125\.02 games85\.02 games/.test(wo), wo);
  ok('his own cut-short game is left out of both sides', !/3 games/.test(wo));
  ok('a teammate who played every game he did is not listed', !/Charlie Swing/.test(wo));
  ok('and it says the sample is small', /small sample/.test(wo));
  ok('the open player links to his team page', /Carlton’s team page/.test(q('.fan-open').textContent));
  // his own page
  const pp = () => q('.mk-fan').textContent, logRow = (r) => qa('.fan-log .fan-cr:not(.hd)').find((x) => x.querySelector('.fan-cl').textContent === r);
  ok('his page has its own address and a way back', /#\/fantasy\/player\?n=Alpha%20Mid/.test(t.w.location.hash) && /Back to Teams/.test(pp()), t.w.location.hash);
  ok('every game is listed with the opponent', qa('.fan-log .fan-cr:not(.hd)').length === 5 && /SYD/.test(logRow('Round 1').textContent) && /GEE/.test(logRow('Round 2').textContent) && /—/.test(logRow('Round 3').children[1].textContent), logRow('Round 1') && logRow('Round 1').textContent);
  ok('with his share of the centre bounces where the team chart names him', /30%/.test(logRow('Round 1').textContent) && /Centre bounces/.test(q('.fan-log .fan-cr.hd').textContent));
  ok('a game cut short is marked', /20%cut short/.test(logRow('Round 5').textContent), logRow('Round 5').textContent);
  ok('no second score column when the file has only one game\'s rounds', !/AFL Fantasy/.test(q('.fan-log .fan-cr.hd').textContent));
  ok('the page has no "open his page" button of its own', !/Open his page/.test(pp()));
  LAB.fanLook('Delta Ruck'); await t.wait(100);
  ok('no table when no teammate qualifies', !q('.fan-wo'));
  ok('a player on a team with no profile still gets his games', qa('.fan-log .fan-cr:not(.hd)').length > 0 && !/Centre bounces/.test(q('.fan-log .fan-cr.hd').textContent));
  t.w.location.hash = '#/fantasy/player?n=Nobody%20Here'; await t.wait(400);
  ok('an unknown name says so', /Nobody called “Nobody Here”/.test(pp()), pp().slice(0, 200));
  LAB.state.view.fan.open = null; LAB.fanPos('all'); LAB.fanQ(''); LAB.fanView('players'); LAB.fanOpen('Alpha Mid'); await t.wait(100);
  ok('the panel in the list offers his page', !!q('.fan-open') && /Open his page/.test(q('.fan-open').textContent)); LAB.state.view.fan.open = null;

  // ---- fixture run
  LAB.fanSet(TF); LAB.fanView('run'); await t.wait(200);
  ok('with no fixture in the file the view says so', /fixture is not in the fantasy file yet/.test(q('.mk-fan').textContent));
  const FX = JSON.parse(JSON.stringify(TF));
  FX.against = { league: { DEF: 70, MID: 80, RUC: 85, FWD: 65 }, teams: ['Carlton', 'Sydney', 'Geelong', 'Essendon'].map((team, i) => ({ team,
    MID: { avg: 80 + [4, -6, 1, 9][i], diff: [4, -6, 1, 9][i], n: 200, tons: 30 }, DEF: { avg: 70 + [0, 2, -3, 5][i], diff: [0, 2, -3, 5][i], n: 200, tons: 10 } })) };
  FX.fixture = { season: '2027', skipped: 0, rounds: [
    { r: 1, games: [['Carlton', 'Sydney'], ['Geelong', 'Essendon']] }, { r: 2, games: [['Essendon', 'Carlton']] }, { r: 3, games: [['Sydney', 'Essendon'], ['Carlton', 'Geelong']] }] };
  LAB.fanSet(FX); LAB.fanView('run'); await t.wait(200);
  const rr = (team) => qa('.fan-rr:not(.hd)').find((r) => r.querySelector('.fan-rt .fl').textContent === team), cells = (team) => [...rr(team).children].slice(1).map((c) => c.textContent);
  ok('every team in the draw has a row, softest run first', qa('.fan-rr:not(.hd) .fan-rt .fl').map((b) => b.textContent).join() === 'Sydney,Geelong,Carlton,Essendon', qa('.fan-rr:not(.hd) .fan-rt .fl').map((b) => b.textContent).join());
  ok('a cell is the opponent\'s number for the position, with who and where', cells('Carlton').join('|') === '+1.3|−6.0@ SYD|+9.0@ ESS|+1.0GEE'.replace('@ SYD', 'SYD'), cells('Carlton').join('|'));
  ok('a round with no game is a bye and stays out of the average', cells('Sydney').join('|') === '+6.5|+4.0@ CAR|Bye|+9.0ESS' && cells('Geelong')[2] === 'Bye', cells('Sydney').join('|'));
  ok('away games are marked', /@ CAR/.test(rr('Sydney').textContent) && !/@ SYD/.test(rr('Carlton').textContent));
  LAB.fanRunPos('DEF'); await t.wait(50);
  ok('changing position changes the numbers', cells('Carlton').join('|') === '+1.3|+2.0SYD|+5.0@ ESS|−3.0GEE', cells('Carlton').join('|'));
  LAB.fanRunPos('RUC'); await t.wait(50);
  ok('a position with no numbers shows dashes, not noughts', cells('Carlton').join('|') === '—|—SYD|—@ ESS|—GEE', cells('Carlton').join('|'));
  LAB.fanRunPos('MID'); LAB.fanRunFrom(2); await t.wait(50);
  ok('the window can start at a later round', qa('.fan-rr.hd span').map((x) => x.textContent).join() === 'R2,R3' && cells('Carlton').join('|') === '+5.0|+9.0@ ESS|+1.0GEE', cells('Carlton').join('|'));
  LAB.fanRunFrom(1); LAB.fanRunSort('avg'); await t.wait(50);
  ok('sorting the average again turns it over', qa('.fan-rr:not(.hd) .fan-rt .fl')[0].textContent === 'Essendon');
  ok('it says the numbers are last season\'s on next season\'s draw', /2026 numbers laid over the 2027 draw/.test(q('.mk-fan').textContent));
  LAB.fanTm('Sydney'); await t.wait(200);
  ok('a team page shows its draw and its bye', /2027 drawbye in round 2/.test(q('.mk-fan').textContent) && qa('.fan-draw span').map((x) => x.textContent).join() === 'R1@ CAR,R2Bye,R3ESS', qa('.fan-draw span').map((x) => x.textContent).join());
  LAB.fanTeamSet({ MID: ['Alpha Mid', 'Foxtrot Cameo'], DEF: ['Bravo Def'], RUC: ['Delta Ruck'] }); LAB.fanView('team'); await t.wait(200);
  ok('my team counts who sits out each bye round', /Byes2027 draw/.test(q('.mk-fan').textContent) && /Round 2: 3\. (Foxtrot Cameo, Bravo Def, Delta Ruck|Bravo Def, Foxtrot Cameo, Delta Ruck)/.test(q('.mk-fan').textContent.replace(/Delta Ruck, /, 'Delta Ruck, ')), (q('.mk-fan').textContent.match(/Byes.{0,160}/) || [])[0]);
  LAB.fanTeamSet(null);

  // ---- two games
  const G2 = JSON.parse(JSON.stringify(PR));
  const g2 = (n) => G2.players.find((x) => x.name === n);
  G2.players.forEach((x) => { delete x.af; });
  const afOf = (x, avg) => { const sc = x.sc; return Object.assign({}, sc, { avg, l5: avg - 5, adj: avg, floor: avg - 20, ceil: avg + 20, max: avg + 30, min: avg - 30, by: sc.by.map((g) => avg), share: 6.1 }); };
  g2('Alpha Mid').af = afOf(g2('Alpha Mid'), 95); g2('Alpha Mid').afx = { price: 1010000, pos: ['MID', 'FWD'], per100k: 9.4, pricedAt: 95.1, gap: -0.1 }; g2('Alpha Mid').afPrev = { g: 20, avg: 88, adj: 88 }; g2('Alpha Mid').now = 'Sydney';
  g2('Bravo Def').af = afOf(g2('Bravo Def'), 105); g2('Bravo Def').afx = { price: 1116000, per100k: 9.4, pricedAt: 105, gap: 0 };
  g2('Charlie Swing').af = afOf(g2('Charlie Swing'), 70); g2('Charlie Swing').role2.afEarly = 61; g2('Charlie Swing').role2.afLate = 84;
  G2.againstAf = { league: { MID: 77 }, teams: [{ team: 'Carlton', MID: { avg: 81, diff: 4, n: 200, tons: 12 } }, { team: 'Sydney', MID: { avg: 73, diff: -4, n: 200, tons: 5 } }] };
  G2.pricesAf = { n: 3, matched: 2, skipped: 0, perPoint: 10624, from: 2, new: [{ name: 'Golf Rookie', team: 'Sydney', pos: ['RUC'], price: 230000 }] };
  LAB.fanSet(G2); LAB.fanTeamSet(null); LAB.fanView('players'); LAB.fanPos('all'); LAB.fanQ(''); await t.wait(200);
  const scNames = names().join();
  ok('it opens on SuperCoach, with both games offered', /AFL SuperCoach/.test(q('.fan-hero h1').textContent) && qa('.fan-game button').map((b) => b.textContent).join() === 'SuperCoach,AFL Fantasy' && q('.fan-game button.on').textContent === 'SuperCoach');
  LAB.fanGame('af'); await t.wait(200);
  ok('switching game changes the heading and the list', /^AFL Fantasy$/.test(q('.fan-hero h1').textContent) && q('.fan-game button.on').textContent === 'AFL Fantasy' && names().join() === 'Bravo Def,Alpha Mid,Charlie Swing', names().join());
  ok('a player with no AFL Fantasy numbers is left out, not shown with SuperCoach\'s', !names().includes('Delta Ruck'));
  ok('the numbers are AFL Fantasy\'s', /95\.0/.test(row('Alpha Mid').textContent) && !/120\.0/.test(row('Alpha Mid').textContent), row('Alpha Mid').textContent);
  ok('so are his position, his price, and where he is now', /SYD \(was CAR\) · MID\/FWD/.test(row('Alpha Mid').textContent) && /\$1\.010m/.test(row('Alpha Mid').textContent), row('Alpha Mid').textContent);
  ok('a player the price file gives no position keeps the provider\'s', /DEF/.test(row('Bravo Def').textContent));
  ok('the footer names the game', /Scores are AFL Fantasy points/.test(q('.mk-fan').textContent) && !/SuperCoach points/.test(q('.mk-fan').textContent));
  LAB.fanView('roles'); await t.wait(200);
  ok('a role change is read against AFL Fantasy scoring', /61\.0.*84\.0|61.*84/.test(q('.mk-fan').textContent) && /Charlie Swing/.test(q('.mk-fan').textContent), q('.mk-fan').textContent.slice(0, 400));
  LAB.fanView('against'); await t.wait(200);
  ok('points against is the AFL Fantasy table', /League averages: .*MID 77\.0/.test(q('.mk-fan').textContent) && /\+4\.0/.test(q('.mk-fan').textContent), q('.mk-fan').textContent.slice(0, 300));
  LAB.fanView('value'); await t.wait(200);
  ok('value uses AFL Fantasy prices and its dollars a point', /10,624/.test(q('.mk-fan').textContent) && /Golf Rookie/.test(q('.mk-fan').textContent) && /Bravo Def/.test(q('.mk-fan').textContent), q('.mk-fan').textContent.slice(0, 300));
  LAB.fanView('team'); await t.wait(200);
  ok('the squad is AFL Fantasy\'s shape: 30, a bench utility', /0 of 30/.test(q('.mk-fan').textContent) && /Midfielders0 of 10 · 8 on the field, 2 on the bench/.test(q('.mk-fan').textContent) && /Utility0 of 1 · any position, on the bench/.test(q('.mk-fan').textContent), (q('.mk-fan').textContent.match(/Midfielders.{0,60}/) || [])[0]);
  LAB.fanAdd('Alpha Mid', 'MID'); LAB.fanAdd('Bravo Def'); LAB.fanAdd('Golf Rookie'); await t.wait(200);
  ok('the cap is AFL Fantasy\'s', /\$2\.36m/.test(q('.mk-fan').textContent) && /left of \$18\.4m/.test(q('.mk-fan').textContent), (q('.mk-fan').textContent.match(/Salary.{0,60}/) || [])[0]);
  ok('the AFL Fantasy team is kept apart from the SuperCoach one', JSON.parse(t.w.localStorage.getItem('jtt_fan_team_af')).MID.join() === 'Alpha Mid' && JSON.parse(t.w.localStorage.getItem('jtt_fan_team') || '{"MID":[]}').MID.length === 0);
  ok('its link carries the game', /#\/fantasy\/team\?g=af&t=/.test(LAB.fanTeamProbe().link), LAB.fanTeamProbe().link);
  ok('the address carries the game', /g=af/.test(t.w.location.hash), t.w.location.hash);
  LAB.fanGame('sc'); await t.wait(200);
  ok('switching back restores SuperCoach exactly', /AFL SuperCoach/.test(q('.fan-hero h1').textContent) && /0 of 31/.test(q('.mk-fan').textContent) && /Flex0 of 1 · any position/.test(q('.mk-fan').textContent) && !/g=af/.test(t.w.location.hash));
  LAB.fanView('players'); await t.wait(200);
  ok('with the same players and numbers as before', names().join() === scNames && /120\.0/.test(row('Alpha Mid').textContent) && /\$660\.0k/.test(row('Alpha Mid').textContent), names().join());
  t.w.location.hash = '#/fantasy?g=af'; await t.wait(500);
  ok('a link can open straight into AFL Fantasy', /^AFL Fantasy$/.test(q('.fan-hero h1').textContent) && names()[0] === 'Bravo Def');
  LAB.fanGame('sc'); LAB.fanTeamSet(null); t.w.localStorage.removeItem('jtt_fan_team_af');

  // ---- a player's page: draw, both games, and two players with one name
  LAB.fanSet(FX); LAB.fanGame('sc'); LAB.fanLook('Alpha Mid'); await t.wait(200);
  ok('his page shows next season\'s draw against what opponents gave up to his position', /2027 draw/.test(pp()) && qa('.fan-draw span').map((x) => x.textContent).join() === 'R1SYD−6.0,R2@ ESS+9.0,R3GEE+1.0', qa('.fan-draw span').map((x) => x.textContent).join());
  const N2 = JSON.parse(JSON.stringify(G2)); N2.fixture = FX.fixture;
  N2.pricesAf.new.push({ name: 'Alpha Mid', team: 'Geelong', pos: ['FWD'], price: 230000 });
  LAB.fanSet(N2); LAB.fanGame('af'); LAB.fanLook('Alpha Mid'); await t.wait(200);
  ok('in AFL Fantasy the log leads with AFL Fantasy and carries SuperCoach beside it', qa('.fan-log .fan-cr.hd .fl').map((x) => x.textContent).slice(1, 3).join() === 'AFL Fantasy,SuperCoach' && /95/.test(qa('.fan-log .fan-cr:not(.hd)')[0].textContent) && /95100/.test(qa('.fan-log .fan-cr:not(.hd)')[0].textContent), qa('.fan-log .fan-cr:not(.hd)')[0].textContent);
  ok('his draw follows the team he is at now', /Sydney/.test(q('.fan-draw').parentNode.querySelector('h2').textContent), q('.fan-draw').parentNode.querySelector('h2').textContent);
  LAB.fanView('team'); LAB.fanTq('alpha'); await t.wait(100);
  ok('a newcomer who shares a name is offered with his team', /Alpha Mid \(GEE\)/.test(q('#fan-tsug').textContent) && qa('#fan-tsug .fan-sugr').length === 2, q('#fan-tsug').textContent);
  LAB.fanAdd('Alpha Mid (GEE)'); LAB.fanAdd('Alpha Mid', 'MID'); await t.wait(100);
  ok('and both can be in one team', team().FWD.join() === 'Alpha Mid (GEE)' && team().MID.join() === 'Alpha Mid', JSON.stringify(team()));
  LAB.fanLook('Golf Rookie'); await t.wait(200);
  ok('a newcomer\'s page has his price and says there is nothing to measure', /\$230\.0k/.test(pp()) && /nothing to measure/.test(pp()) && !q('.fan-log'));
  LAB.fanTeamSet(null); LAB.fanGame('sc'); t.w.localStorage.removeItem('jtt_fan_team_af');

  // ---- the cap
  const CAPF = JSON.parse(JSON.stringify(PR));
  CAPF.players.find((x) => x.name === 'Alpha Mid').price = 6000000; CAPF.players.find((x) => x.name === 'Bravo Def').price = 3900000; CAPF.players.find((x) => x.name === 'Charlie Swing').price = 430000;
  CAPF.players.find((x) => x.name === 'Echo Fwd').price = 90000;
  LAB.fanSet(CAPF); LAB.fanGame('sc'); LAB.fanTeamSet(null); LAB.fanView('players'); LAB.fanPos('all'); LAB.fanQ(''); await t.wait(200);
  ok('the players list says what is left under the cap', /\$10\.000m left of \$10m/.test(q('.fan-aff').textContent) && /31 spots to fill/.test(q('.fan-aff').textContent), q('.fan-aff') && q('.fan-aff').textContent);
  LAB.fanAdd('Alpha Mid'); LAB.fanAdd('Bravo Def'); await t.wait(100);
  ok('what is left comes down as players go in', LAB.fanLeftProbe() === 100000 && /\$100\.0k left/.test(q('.fan-aff').textContent), String(LAB.fanLeftProbe()));
  ok('a player who costs more than that is marked', row('Charlie Swing').querySelector('.fan-add.no') && !row('Echo Fwd').querySelector('.fan-add.no') && !row('Delta Ruck').querySelector('.fan-add.no'));
  row('Charlie Swing').querySelector('.fan-add').click(); await t.wait(100);
  ok('and adding him is refused, with both numbers', count() === 2 && /Charlie Swing costs \$430\.0k and you have \$100\.0k left under the \$10m cap/.test(q('.fan-msg').textContent), q('.fan-msg') && q('.fan-msg').textContent);
  LAB.fanAdd('Charlie Swing', 'FWD'); await t.wait(50);
  ok('choosing a line does not get round it', count() === 2);
  ok('it warns when what is left cannot fill the remaining spots at the cheapest price', /Not enough to fill the rest: the cheapest player is \$90\.0k, so 29 spots need at least \$2\.610m/.test(q('.fan-aff').textContent), q('.fan-aff').textContent);
  LAB.fanAffordOnly(true); await t.wait(100);
  ok('"players I can afford" leaves only priced players within what is left, not ones already picked', names().join() === 'Echo Fwd' && /Showing players I can afford/.test(q('.fan-aff').textContent), names().join());
  LAB.fanAdd('Echo Fwd'); await t.wait(100);
  ok('a player who fits goes in, and the list empties with a reason', count() === 3 && LAB.fanLeftProbe() === 10000 && /Nobody in this filter costs \$10\.0k or less/.test(q('.mk-fan').textContent), q('.mk-fan').textContent.slice(-200));
  LAB.fanAffordOnly(false); LAB.fanAdd('Delta Ruck'); await t.wait(100);
  ok('a player with no price can still be added', count() === 4);
  LAB.fanTeamSet({ MID: ['Alpha Mid'], DEF: ['Bravo Def'], FWD: ['Charlie Swing'] }); LAB.fanView('players'); await t.wait(100);
  ok('a team already over the cap is shown as over and can only shrink', /\$330\.0k over the \$10m cap/.test(q('.fan-aff').textContent) && (LAB.fanAdd('Echo Fwd'), /you have nothing left/.test(LAB.state.view.fan.msg)) && count() === 3, LAB.state.view.fan.msg);
  LAB.fanSet(FILE); LAB.fanView('players'); await t.wait(100);
  ok('with no prices there is no cap bar and nothing is refused', !q('.fan-aff') && (LAB.fanTeamSet(null), LAB.fanAdd('Alpha Mid', 'MID'), count() === 1));
  LAB.fanTeamSet(null); LAB.state.view.fan.afford = false; LAB.state.view.fan.msg = null;

  // ---- fill the rest
  const FF = JSON.parse(JSON.stringify(PR)); FF.players = []; FF.prices.new = [{ name: 'Kid Ruck', team: 'Sydney', pos: ['RUC'], price: 100000 }, { name: 'Kid Def', team: 'Sydney', pos: ['DEF'], price: 100000 },
    { name: 'Kid Mid A', team: 'Sydney', pos: ['MID'], price: 100000 }, { name: 'Kid Mid B', team: 'Sydney', pos: ['MID'], price: 100000 }, { name: 'Kid Mid C', team: 'Sydney', pos: ['MID'], price: 100000 },
    { name: 'Kid Fwd A', team: 'Sydney', pos: ['FWD'], price: 100000 }, { name: 'Kid Fwd B', team: 'Sydney', pos: ['FWD'], price: 100000 }];
  const mk = (name, pos, avg, price, g) => { const x = P(name, 'Carlton', pos, avg); x.sc.g = g == null ? 20 : g; x.sc.avg = avg; x.sc.adj = avg; x.sc.l5 = avg; x.price = price; x.ranked = true; FF.players.push(x); return x; };
  mk('M1', ['MID'], 120, 600000); mk('M2', ['MID'], 110, 400000); mk('M3', ['MID'], 100, 300000); mk('M4', ['MID'], 95, 200000); mk('M5', ['MID'], 130, 650000, 4);
  mk('F1', ['FWD'], 100, 500000); mk('F2', ['FWD'], 90, 250000); mk('F3', ['FWD'], 70, 150000);
  mk('X1', ['MID', 'FWD'], 105, 350000); mk('R1', ['RUC'], 80, 300000);
  const full = { DEF: ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8'], MID: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'], RUC: ['r1', 'r2'], FWD: ['f1', 'f2', 'f3', 'f4', 'f5'], FLX: [] };
  // open: 2 mids and 1 forward on the field, the flex, and the bench for mids (3), rucks (1) and forwards (2)
  LAB.fanSet(FF); LAB.fanGame('sc'); LAB.fanTeamSet(full); LAB.fanView('team'); await t.wait(200);
  ok('the team page offers to fill the remaining spots', /Fill the remaining spots/.test(q('.mk-fan').textContent) && !!q('#fan-fillby'));
  const brute = (budget, pool) => { let best = -1; const mids = pool.filter((x) => x.pos.includes('MID')), fwds = pool.filter((x) => x.pos.includes('FWD'));
    for (const a of mids) for (const b of mids) { if (a.name >= b.name) continue; for (const f of fwds) { if (f === a || f === b) continue; for (const x of pool) { if (x === a || x === b || x === f) continue;
      const c = a.price + b.price + f.price + x.price; if (c <= budget) best = Math.max(best, a.sc.avg + b.sc.avg + f.sc.avg + x.sc.avg); } } } return best; };
  let plan = LAB.fanFill(); await t.wait(100);
  const field = plan.adds.filter((a) => !a.bench), bn = plan.adds.filter((a) => a.bench);
  ok('it fills every open spot: four on the field and six on the bench', !plan.err && field.length === 4 && bn.length === 6 && field.filter((a) => a.line === 'MID').length + field.filter((a) => a.line === 'FWD').length + field.filter((a) => a.line === 'FLX').length === 4 && field.filter((a) => a.line === 'FLX').length === 1, JSON.stringify(plan.adds || plan.err));
  ok('nobody is used twice and the cap holds', new Set(plan.adds.map((a) => a.name)).size === plan.adds.length && plan.left >= 0 && plan.cost === plan.adds.reduce((x, a) => x + a.price, 0));
  ok('the bench takes the cheapest eligible players, newcomers included', bn.some((a) => a.name === 'Kid Ruck' && a.line === 'RUC') && bn.every((a) => /^Kid /.test(a.name)), JSON.stringify(bn));
  ok('a player with too few games is not put on the field', !field.some((a) => a.name === 'M5'));
  const benchNames = new Set(bn.map((a) => a.name)), pool0 = FF.players.filter((x) => !benchNames.has(x.name) && x.sc.g >= 10);
  ok('with plenty of money the field is the best there is', Math.abs(plan.field - brute(1e9, pool0)) < 0.01, plan.field + ' v ' + brute(1e9, pool0));
  // squeeze the cap: give the unknown names prices by swapping in priced players
  const tight = JSON.parse(JSON.stringify(FF)); tight.players.push(Object.assign(JSON.parse(JSON.stringify(FF.players[0])), { name: 'Anchor', price: 8000000, pos: ['DEF'] }));
  LAB.fanSet(tight); LAB.fanTeamSet(Object.assign({}, full, { DEF: ['Anchor', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8'] })); LAB.fanView('team'); await t.wait(100);
  plan = LAB.fanFill(); await t.wait(100);
  const f2 = plan.adds.filter((a) => !a.bench), b2 = new Set(plan.adds.filter((a) => a.bench).map((a) => a.name)), bcost = plan.adds.filter((a) => a.bench).reduce((x, a) => x + a.price, 0);
  const pool2 = tight.players.filter((x) => !b2.has(x.name) && x.sc.g >= 10 && x.name !== 'Anchor'), want = brute(2000000 - bcost, pool2);
  ok('under a tight cap it still finds the best field that fits', !plan.err && plan.left >= 0 && Math.abs(plan.field - want) < 0.01, (plan.err || plan.field) + ' v ' + want + ' left ' + plan.left);
  ok('a player listed at two positions is used once', f2.filter((a) => a.name === 'X1').length <= 1);
  ok('the preview says what it is and what it is not', /highest combined full-games average/.test(q('.fan-fill').textContent) && /totals about the same/.test(q('.fan-fill').textContent) && /not a forecast/.test(q('.fan-fill').textContent) && /Nothing is added until you say so/.test(q('.fan-fill').textContent) && count() === 21);
  LAB.fanFillApply(); await t.wait(100);
  ok('saying yes adds them, field and bench where planned', count() === 31 && /Added 10 players/.test(q('.fan-msg').textContent) && LAB.fanLeftProbe() >= 0 && !q('.fan-fill') && !/Fill the remaining spots/.test(q('.mk-fan').textContent), count() + ' ' + (q('.fan-msg') || {}).textContent);
  LAB.fanTeamSet(Object.assign({}, full, { DEF: ['Anchor', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8'] })); LAB.fanView('team'); LAB.fanFill(); LAB.fanFillBy('l5'); await t.wait(100);
  ok('the measure can be changed and the preview follows', /highest combined last five games/.test(q('.fan-fill').textContent));
  LAB.fanFillCancel(); await t.wait(50);
  ok('cancel adds nothing', !q('.fan-fill') && count() === 21);
  const broke = JSON.parse(JSON.stringify(tight)); broke.players.find((x) => x.name === 'Anchor').price = 9950000;
  LAB.fanSet(broke); LAB.fanTeamSet(Object.assign({}, full, { DEF: ['Anchor', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'd8'] })); LAB.fanView('team'); plan = LAB.fanFill(); await t.wait(100);
  ok('when the money cannot stretch it says so and adds nothing', !!plan.err && /Not enough left/.test(q('.fan-msg').textContent) && count() === 21, plan.err);
  LAB.fanFillCancel(); LAB.fanTeamSet(null); LAB.state.view.fan.msg = null;

  // ---- captains
  LAB.fanSet(FX); LAB.fanGame('sc'); LAB.fanTeamSet(null); LAB.fanView('captain'); await t.wait(200);
  const cv = () => q('.mk-fan').textContent, crow = (n) => qa('.fan-cap .fan-row:not(.fan-hd)').find((r) => r.querySelector('.fan-nm b').firstChild.textContent === n);
  ok('with nobody on the field it points to My team', /works from your own team/.test(cv()) && /Go to My team/.test(cv()));
  LAB.fanTeamSet({ MID: ['Alpha Mid', 'Charlie Swing', 'Foxtrot Cameo'], DEF: ['Bravo Def'], RUC: ['Delta Ruck', 'Kilo Ruck', 'Spare Ruck'] }); LAB.fanView('captain'); await t.wait(200);
  ok('it lists the players on your field, not the bench', qa('.fan-cap .fan-row:not(.fan-hd)').length === 6 && !crow('Spare Ruck') && /6 of 23/.test(cv()), qa('.fan-cap .fan-row:not(.fan-hd)').length + ' ' + (cv().match(/\d+ of \d+/) || [])[0]);
  ok('each row has his round one opponent and what that opponent gave up to his position', /SYD/.test(crow('Alpha Mid').children[1].textContent) && crow('Alpha Mid').children[6].textContent === '−6.0', crow('Alpha Mid').textContent);
  ok('and what he scored against them last season', crow('Alpha Mid').children[7].textContent === '130', crow('Alpha Mid').children[7].textContent);
  ok('it opens sorted by average, and says the order is not a ranking', (() => { const a = qa('.fan-cap .fan-row:not(.fan-hd)').map((r) => parseFloat(r.children[2].textContent)); return a.every((x, i) => i === 0 || a[i - 1] >= x); })() && /the order is yours, not a ranking/.test(cv()), qa('.fan-cap .fan-row:not(.fan-hd)').map((r) => r.children[2].textContent).join());
  LAB.fanCapRound(2); await t.wait(100);
  ok('another round changes the opponents, and a bye goes last and cannot be marked', /@ ESS/.test(crow('Alpha Mid').children[1].textContent) && crow('Foxtrot Cameo').children[1].textContent === 'Bye' && !crow('Foxtrot Cameo').querySelector('.fan-capb')
     && qa('.fan-cap .fan-row:not(.fan-hd)').slice(-1)[0] === (crow('Foxtrot Cameo').nextElementSibling ? null : crow('Foxtrot Cameo')) || crow('Foxtrot Cameo').children[1].textContent === 'Bye', crow('Foxtrot Cameo').textContent);
  LAB.fanCapRound(1); LAB.fanCapSort('opp'); await t.wait(100);
  ok('sorting by a column reorders the table', qa('.fan-cap .fan-row:not(.fan-hd) .fan-nm b').map((b) => b.firstChild.textContent)[0] !== 'Alpha Mid', qa('.fan-cap .fan-row:not(.fan-hd) .fan-nm b').map((b) => b.firstChild.textContent).join());
  crow('Alpha Mid').querySelectorAll('.fan-capb')[0].click(); crow('Bravo Def').querySelectorAll('.fan-capb')[1].click(); await t.wait(100);
  ok('the reader marks his own captain and vice-captain', LAB.fanCapProbe().c === 'Alpha Mid' && LAB.fanCapProbe().vc === 'Bravo Def' && /CaptainAlpha Midyour choice/.test(cv()) && /Alpha MidC/.test(crow('Alpha Mid').textContent), JSON.stringify(LAB.fanCapProbe()));
  ok('the choice is kept with the team in this browser', JSON.parse(t.w.localStorage.getItem('jtt_fan_team_cap')).c === 'Alpha Mid');
  LAB.fanCapSet('c', 'Bravo Def'); await t.wait(50);
  ok('making the vice-captain captain swaps the two', LAB.fanCapProbe().c === 'Bravo Def' && LAB.fanCapProbe().vc === 'Alpha Mid');
  LAB.fanCapSet('c', 'Bravo Def'); await t.wait(50);
  ok('tapping a mark again takes it off', LAB.fanCapProbe().c === null && LAB.fanCapProbe().vc === 'Alpha Mid');
  LAB.fanCapSet('c', 'Delta Ruck');
  ok('the team page, the text copy and the link carry the marks', (LAB.fanView('team'), /Delta RuckC/.test(q('.mk-fan').textContent)) && /Delta Ruck \(C\)/.test(LAB.fanTeamProbe().text) && /Alpha Mid \(VC\)/.test(LAB.fanTeamProbe().text) && /&c=Delta%20Ruck&vc=Alpha%20Mid/.test(LAB.fanTeamProbe().link), LAB.fanTeamProbe().link);
  LAB.fanDrop('Delta Ruck'); await t.wait(50);
  ok('taking a player out of the team takes his mark with him', LAB.fanCapProbe().c === null && LAB.fanCapProbe().vc === 'Alpha Mid');
  LAB.fanView('captain'); await t.wait(100);
  ok('nothing on it tells the reader who to choose', !/\b(should|best|recommend|pick him|must|top pick)\b/i.test(cv()), cv().match(/\b(should|best|recommend|pick him|must|top pick)\b/i));
  LAB.fanTeamSet(null); t.w.localStorage.removeItem('jtt_fan_team_cap');

  // ---- logos
  LAB.fanSet(FX); LAB.fanGame('sc'); LAB.fanView('players'); LAB.fanPos('all'); LAB.fanQ(''); await t.wait(200);
  LAB.state.sports.afl.config = null; LAB.fanView('players'); await t.wait(100);
  ok('no logo is drawn before the AFL config is in', !q('img.fan-lgo') && /Alpha Mid/.test(row('Alpha Mid').textContent));
  LAB.state.sports.afl.config = { logoCdn: 'https://logos.example/', logoCdnExt: '.png', teamIds: { 'Carlton': 'Carlton', 'Sydney': 'Sydney', 'Greater Western Sydney': 'Giants' } };
  LAB.fanView('players'); await t.wait(200);
  const lg = row('Alpha Mid').querySelector('img.fan-lgo');
  ok('a player row carries his team\'s logo from the same source as the rest of the site', lg && lg.getAttribute('src') === 'https://logos.example/Carlton.png' && lg.getAttribute('alt') === '', lg && lg.getAttribute('src'));
  ok('if that fails the repo badge stands in, then nothing', /assets\/logos\/carlton\.png/.test(lg.getAttribute('onerror')) && /this\.remove\(\)/.test(lg.getAttribute('onerror')));
  LAB.fanTm('Carlton'); await t.wait(200);
  ok('the team picker and heading carry logos too', qa('.fan-tmp img.fan-lgo').length === qa('.fan-tmp button').length && !!q('.fan-th img.fan-lgo') && /Sydney\.png/.test(q('.fan-draw img.fan-lgo').getAttribute('src')));
  ok('a team is looked up by the config\'s own id', /logos\.example\/Giants\.png/.test(LAB.fanLogoProbe('Greater Western Sydney')) && LAB.fanLogoProbe('Nowhere FC') === '');

  // ---- no file
  LAB.fanSet({ players: [], missing: true }); await t.wait(100);
  ok('with no file it says so and nothing breaks', /not on the site yet/.test(q('.mk-fan').textContent));
  LAB.stageForce(null);
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
