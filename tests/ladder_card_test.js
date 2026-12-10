/* THE LADDER CARD (staging, 10 Dec 2026)
 *
 *   node tests/ladder_card_test.js
 *
 * The ladder sat on rung 1 from 29 September for ten weeks and the card gave no sign. It says so
 * now, shows each leg's own sport and record, and shows the climb so far.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 260) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB; LAB.bkForce(true);
  const now = Date.parse('2026-12-10T12:00:00Z');
  const old = { bank: null, start: 10, target: 10000, attempt: 1, days: [
    { date: '2026-09-29', rung: 1, sport: 'nfl', type: 'sgm', odds: 1.9, book: 'Sportsbet', result: 'win', bank_after: 19,
      legs: [{ name: 'Pat Freiermuth', market: 'recYds', line: 14.5, odds: 1.22, team: 'PIT', opp: 'CLE' }] }] };
  const A = LAB.ladderProbe(old, now);
  ok('a rung settled ten weeks ago is called out', A.quiet === true && A.age === 72 && /No rung has been struck for 72 days/.test(A.html), 'age ' + A.age);
  ok('an old-format file with no bank still draws', /\$10\.00/.test(A.html));
  const cur = { bank: 19, start: 10, target: 10000, attempt: 2, past: [{ attempt: 1, rungs: 3 }], days: [
    { date: '2026-12-09', rung: 1, odds: 1.9, result: 'win', bank_after: 19, legs: [] },
    { date: '2026-12-10', rung: 2, sport: null, type: 'multi', rule: 2, odds: 1.86, book: 'Unibet', result: 'pending', game_date: '2026-12-10',
      legs: [{ name: 'Tyrese Maxey', market: 'assists', line: 3.5, odds: 1.32, opp: 'DET', sport: 'nba', hits: 37, of: 40, result: 'win' },
             { name: 'Someone Else', market: 'shots', line: 1.5, odds: 1.41, opp: 'MTL', sport: 'nhl', hits: 34, of: 40 },
             { name: 'No Sport', market: 'points', line: 9.5, odds: 1.3, sport: 'zzz' }] }] };
  const B = LAB.ladderProbe(cur, now);
  ok('a pending rung is not called quiet', B.quiet === false && !/No rung has been struck/.test(B.html));
  ok('each leg shows his record', /cleared 37 of his last 40/.test(B.html) && /cleared 34 of his last 40/.test(B.html));
  ok('a ticket across sports names both', /NBA \+ NHL/.test(B.html), (B.html.match(/One ladder, every sport[^<]*/) || [''])[0]);
  ok('a leg from a sport the page does not know still draws', /No Sport/.test(B.html));
  ok('a settled leg is ticked', /lad-ok/.test(B.html));
  ok('the climb so far is listed', B.climb.length === 2 && /Rung 1 · \$1\.90 · won/.test(B.html) && /Rung 2 · \$1\.86 · pending/.test(B.html));
  ok('earlier attempts are counted', /1 earlier attempt\./.test(B.html));
  ok('the rule is stated without a promise', /One leg a game/.test(B.html) && !/will land|lands \d/.test(B.html));
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
