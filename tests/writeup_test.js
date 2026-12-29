/* WRITE THIS GAME UP (staging) - 29 Dec 2026
 *
 *   node tests/writeup_test.js
 *
 * Facts for a written piece on an NBA or NFL game. Every kind of figure is worked again here from
 * the game logs, results and team files; the opinion and the bet are only ever what he typed.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
const ok = (what, cond, extra) => { if (cond) { pass++; console.log('  ok   ' + what); } else { fail++; console.log('  FAIL ' + what + ' ' + String(extra === undefined ? '' : extra).slice(0, 500)); } };
const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1), avg = (a, f) => a.reduce((s, r) => s + (+r[f] || 0), 0) / a.length;
(async () => {
  for (const key of ['nba', 'nfl']) {
    console.log(key);
    const t = await boot(key); await t.focus(0); const LAB = t.LAB, S = t.S; LAB.bkForce(true); LAB.stagedForce(true);
    try { t.w.localStorage.removeItem('jtt_writeups'); } catch (e) {}
    const logs = S.data.gamelogs, yr = Math.max(...logs.map((r) => +r.Year)), res = S.data.results.filter((r) => +r.season === yr && r.hs != null);
    const act = key === 'nba' ? (r) => +r.minutes > 0 && +r.st !== 1 : (r) => +r.snapPct > 0 || (+r.passAtt || 0) + (+r.rushAtt || 0) + (+r.targets || 0) > 0;
    const cur = logs.filter((r) => +r.Year === yr && act(r)), games = S.data.fixture.slice(0, 14), all = [], bad = [], seen = {};
    const gid = (r) => r.gameId || r.season + '_' + String(r.week).padStart(2, '0') + '_' + r.away + '_' + r.home;
    for (const g of games) {
      const P = LAB.wuProbe(key, g); if (!P.on) { bad.push('off'); continue; }
      for (const f of P.F.facts) {
        all.push(f); seen[f.by] = (seen[f.by] || 0) + 1; let m;
        if (/undefined|NaN|null|Infinity/.test(f.txt)) bad.push('hole: ' + f.txt);
        if (f.by === 'record') for (const tm of [g.away, g.home]) {
          const G = res.filter((r) => r.home === tm || r.away === tm).map((r) => (r.home === tm ? 1 : -1) * (r.hs - r.as)), w = G.filter((x) => x > 0).length, l = G.filter((x) => x < 0).length;
          if (!f.txt.includes(' are ' + w + '-' + l) || !f.txt.includes(f1(Math.abs(G.reduce((a, b) => a + b, 0) / G.length)))) bad.push(tm + ' ' + f.txt);
        }
        if (f.by === 'without' && (m = f.txt.match(/^(.+) averages ([\d.]+) (\w+) without (.+?) and ([\d.]+) with him.*That is (\d+) games? without, (\d+) with/))) {
          const col = { points: 'points', carries: 'rushAtt', targets: 'targets' }[m[3]], tm = S.idx.byName[m[1]].team, star = cur.filter((r) => r.Player === m[4] && r.Team === tm), ids = new Set(star.map((r) => r.MatchId));
          const mine = res.filter((r) => r.home === tm || r.away === tm).sort((a, b) => a.date < b.date ? -1 : 1).map(gid), from = mine.findIndex((i) => ids.has(i)), h = cur.filter((r) => r.Player === m[1] && r.Team === tm && mine.indexOf(r.MatchId) >= from);
          const o = h.filter((r) => !ids.has(r.MatchId)), w = h.filter((r) => ids.has(r.MatchId));
          if (o.length !== +m[6] || w.length !== +m[7] || f1(avg(o, col)) !== m[2] || f1(avg(w, col)) !== m[5]) bad.push(f.txt + ' // ' + [o.length, w.length, avg(o, col), avg(w, col)]);
        }
        if (f.by === 'form' && (m = f.txt.match(/^(.+) has averaged ([\d.]+) (.+?) over his last (\d), (up|down) from ([\d.]+) in the (\d+) before/))) {
          const col = { points: 'points', 'receiving yards': 'recYds', 'rushing yards': 'rushYds' }[m[3]], h = cur.filter((r) => r.Player === m[1]).sort((a, b) => (key === 'nfl' ? a.Week - b.Week : a.Date < b.Date ? -1 : 1)), n = +m[4];
          if (h.length - n !== +m[7] || f1(avg(h.slice(-n), col)) !== m[2] || f1(avg(h.slice(0, -n), col)) !== m[6] || (m[5] === 'up') !== (+m[2] > +m[6])) bad.push(f.txt);
        }
        if (f.by === 'style' && (m = f.id.match(/^style:(\w+):(\w+)$/))) {
          const opp = m[2] === g.home ? g.away : g.home, T = S.data.teams, me = T.find((r) => r.team === m[2]), op = T.find((r) => r.team === opp), rk = (k, v) => 1 + T.filter((r) => +r[k] > v).length;
          if (rk(m[1], me[m[1]]) > 8 || rk(m[1] + '_a', op[m[1] + '_a']) > 8 || !f.txt.includes(' ' + f1(me[m[1]]) + ' ')) bad.push(f.txt);
        }
        if (f.by === 'vs' && (m = f.txt.match(/^(.+) averages ([\d.]+) (.+?) in (\d+) games/))) {
          const opp = S.idx.byName[m[1]].team === g.home ? g.away : g.home, h = logs.filter((r) => r.Player === m[1] && r.Opp === opp && act(r));
          if (h.length !== +m[4] || f1(avg(h, key === 'nba' ? 'points' : 'recYds')) !== m[2]) bad.push(f.txt);
        }
        if (f.kind === 'trap' && !/It means little|It rarely carries over|still lost/.test(f.txt)) bad.push('trap with no test: ' + f.txt);
        if (/\b(smash|lock|fade|back him|good bet|value|edge|men|clubs?)\b/i.test(f.txt)) bad.push('wording: ' + f.txt);
      }
    }
    ok('there are facts to use', all.length > games.length * 2, all.length); console.log('       ' + JSON.stringify(seen));
    ok('every figure is right when worked again', !bad.length, bad.slice(0, 4).join('\n'));
    const g = games.find((x) => LAB.wuProbe(key, x).F.facts.filter((f) => f.kind === 'find').length >= 4) || games[0]; S.data.fixture.indexOf(g) && await t.focus(S.data.fixture.indexOf(g));
    let P = LAB.wuProbe(key, g); const ticks = Object.keys(P.v.auto);
    ok('at most two of the story, three finds and one trap to start', ticks.length <= 6 && P.F.facts.filter((f) => P.v.auto[f.id] && f.kind === 'find').length <= 3);
    ok('the opinion is left to him', !/My take/.test(P.x) && /take is still empty/.test(P.html));
    const off = ticks[0], txt = P.F.facts.find((f) => f.id === off).txt; ok('a ticked fact is in the piece', P.x.includes(txt)); LAB.wuTick(off); P = LAB.wuProbe(key, g); ok('untick it and it goes', !P.x.includes(txt) && Object.keys(P.v.on).length === ticks.length - 1);
    LAB.wuType('take', 'I like <b>both</b> & "neither"'); LAB.wuType('bet', '1u over 20.5 at $1.90'); LAB.wuType('head', 'my line'); P = LAB.wuProbe(key, g);
    ok('his words go in as typed, and are escaped on the page', P.x.includes('I like <b>both</b> & "neither"') && !P.html.includes('<b>both</b>') && /: my line\n/.test(P.x));
    ok('the bet is in the DubClub copy only', P.dub.includes('1u over 20.5 at $1.90') && !P.x.includes('1.90') && !/bet from me/i.test(P.x));
    ok('it is kept for next time', JSON.parse(t.w.localStorage.getItem('jtt_writeups'))[Object.keys(JSON.parse(t.w.localStorage.getItem('jtt_writeups')))[0]].take.startsWith('I like'));
    LAB.wuType('bet', ''); ok('no bet is said, to subscribers only', /No bet from me/.test(LAB.wuProbe(key, g).dub));
    ok('18+ on both', /18\+/.test(P.x) && /18\+/.test(P.dub));
    LAB.stagedForce(false); P = LAB.wuProbe(key, g); ok('nothing of it at the live address', !P.on && P.btn === '' && P.html === '');
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.stack); process.exit(1); });
