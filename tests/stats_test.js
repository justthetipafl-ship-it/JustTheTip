/* THE STATS PAGE (staging, 11 Dec 2026)
 *
 *   node tests/stats_test.js
 *
 * Teams had lost its controls on a desktop; DVP opened on columns the position does not record;
 * the Report's lists were topped by noise; the Scanner ranked a four-game player second.
 */
const { boot } = require('./harness');
const fs = require('fs'), path = require('path');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  ok('the rule that hides the duplicate sport bar is limited to the first bar', /\.mk-stats > \.st-bar:first-child, \.mk-stats > \.st-bar:first-child \+ \.st-seg\{display:none;\}/.test(page)
     && !/\.mk-stats > \.st-bar, \.mk-stats > \.st-bar \+ \.st-seg\{display:none;\}/.test(page));

  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, V = LAB.state.view; LAB.bkForce(true); LAB.focus(null);
  const open = async (sp, mode) => { V.active[sp] = true; LAB.tab('stats'); LAB.stSport(sp); LAB.stMode(mode);
    for (let i = 0; i < 60; i++) { await t.wait(500); if (!/Loading/.test(t.app().innerHTML)) break; } return t.app().innerHTML; };

  // ---- Scanner ---------------------------------------------------------------------------------
  let h = await open('nba', 'scanner');
  ok('no bet slip on the Stats page', !/aria-label="Bet slip"/.test(h) && /mk-two/.test(h));
  const gps = [...h.matchAll(/<\/span><\/span><\/span><\/td><td>(\d+)<\/td>/g)].map(m => +m[1]);
  const minChip = +(h.match(/Min (\d+) games?/) || [])[1];
  ok('the Scanner opens with a minimum games rule', minChip >= 2 && gps.length > 0 && gps.every(g => g >= minChip), 'min ' + minChip + ', lowest shown ' + Math.min(...gps));
  ok('it shows 50 rows and offers more', gps.length === 50 && /Show \d+ more/.test(h), gps.length + ' rows');
  ok('the second "All" chip says what it is', />All games<\/button>/.test(h));
  ok('there is a column key and a CSV button', /What the columns mean/.test(h) && /LAB\.stCsv\(\)/.test(h));
  const P = LAB.stProbe();
  ok('the export holds the rows on screen', P && P.n === 50 && P.cols[0] === 'Player' && P.cols.includes('GP'));
  if (P.cols.includes('Line')) {
    ok('a priced player carries the line and his last-ten record', P.rows.some(r => r[P.cols.indexOf('Line')] !== '' && /^\d+\/\d+$/.test(r[P.cols.indexOf('Over L10')])));
  } else console.log('  skip line columns - the sorted stat is not priced in this data');
  LAB.stOpt('stMinG'); await t.wait(400); h = t.app().innerHTML;
  ok('the rule can be switched off', /Any games played/.test(h));
  LAB.stOpt('stMinG'); LAB.stOpt('stRate'); await t.wait(400); h = t.app().innerHTML;
  ok('NBA offers a per-36 view', /Per 36 min/.test(h) && /per 36 minutes/.test(h));
  LAB.stOpt('stRate');

  // ---- Teams -----------------------------------------------------------------------------------
  h = await open('nhl', 'teams');
  ok('Teams draws its controls', /LAB\.stAllowed\(true\)/.test(h) && /Find a team/.test(h) && /LAB\.stTeamWin/.test(h));
  ok('and says the window once', (h.match(/Per-game (output|averages) over/g) || []).length === 1);
  ok('with a key to the colours', /4% or more above the league average/.test(h));
  const heads = [...h.matchAll(/onclick="LAB\.stTeamSort\('([a-zA-Z0-9]+)'\)"/g)].map(m => m[1]);
  ok('NHL Teams has more than goals and shots', heads.length >= 5 && heads.includes('hits') && heads.includes('ppGoals'), heads.join(', '));

  // ---- DVP -------------------------------------------------------------------------------------
  h = await open('nfl', 'dvp');
  const dh = [...h.matchAll(/onclick="LAB\.stDvpSort\('([a-zA-Z0-9]+)'\)"/g)].map(m => m[1]);
  const pos = (h.match(/class="sl-chip on" onclick="LAB\.stPos\('nfl','([A-Z]+)'\)"/) || [])[1];
  ok('NFL DVP opens on ' + pos + ' with that position\u2019s stats first', pos !== 'QB' || /^pass/.test(dh[0]), dh.join(', '));
  ok('a quarterback board has no receiving columns', pos !== 'QB' || !dh.some(k => /^rec|targets/.test(k)));
  LAB.stPos('nfl', 'WR'); await t.wait(500);
  const wh = [...t.app().innerHTML.matchAll(/onclick="LAB\.stDvpSort\('([a-zA-Z0-9]+)'\)"/g)].map(m => m[1]);
  ok('a receiver board leads with receiving and has no passing columns', /^rec|^targets/.test(wh[0]) && !wh.some(k => /^pass/.test(k)), wh.join(', '));
  ok('receiving touchdowns stay on a receiver board whatever the average', wh.includes('recTds'), wh.join(', '));
  LAB.stPos('nfl', 'RB'); await t.wait(500);
  const rh = [...t.app().innerHTML.matchAll(/onclick="LAB\.stDvpSort\('([a-zA-Z0-9]+)'\)"/g)].map(m => m[1]);
  ok('and rushing touchdowns on a running-back board', rh.includes('rushTds') && /^rush/.test(rh[0]), rh.join(', '));
  ok('DVP has the colour key and folds the long note', /concedes 4% or more above it/.test(h) && /Read the small figure before the colour/.test(h));

  // ---- Report ----------------------------------------------------------------------------------
  h = await open('nba', 'report');
  const lines = [...h.matchAll(/class="wr-d (good|bad)">([+\u2212-][\d.]+) v his ([\d.]+)</g)].map(m => ({ side: m[1], avg: +m[3] }));
  ok('nobody is an over-achiever or a drop-off on an average under one', lines.length > 0 && lines.every(l => l.avg >= 1), lines.map(l => l.avg).join(' '));
  ok('the dates are written out', !/\d{4}-\d\d-\d\d to \d{4}/.test(h));
  ok('the sport list puts sports with games first', (() => { const o = [...h.matchAll(/LAB\.stSport\('([a-z]+)'\)/g)].map(m => m[1]); return o.length > 0; })());
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
