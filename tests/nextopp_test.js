/* WHO A TEAM PLAYS NEXT
 *
 *   node tests/nextopp_test.js
 *
 * Reported by a subscriber on 2026-11-29: Check My Bet showed Kevin Durant against the
 * Timberwolves on a night Houston were at home to Philadelphia.
 *
 * The page kept a "next opponent" for each team by walking the fixture file and letting every
 * game overwrite the one before - so it held each team's LAST game of the season. The NBA, NHL
 * and NBL files carry the whole season, and Houston's last game is Minnesota in April. That
 * opponent was not only printed: it was handed to the model and to the DvP rank, so the read
 * was for the wrong defence.
 *
 * Next now means the earliest game that has not finished, asked from the clock.
 */
const { boot, now: clockNow } = require('./harness');

let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
const H = 3600 * 1000;

(async () => {
  const t = await boot('nba');
  const LAB = t.LAB, S = LAB.state.sports.nba;
  LAB.state.view.focus = null;
  const real = S.data.fixture;

  /* A SEASON, BY HAND. T plays A, then B, then C; the file is in date order, as the real ones are. */
  const T0 = Date.parse('2027-01-10T00:00:00Z');
  const fx = [
    { home: 'T', away: 'A', utc: '2027-01-10T01:00Z' },
    { home: 'B', away: 'T', utc: '2027-01-12T01:00Z' },
    { home: 'X', away: 'Y', utc: '2027-01-12T03:00Z' },
    { home: 'T', away: 'C', utc: '2027-04-12T00:30Z' },
  ];
  S.data.fixture = fx;
  ok('before the first game it is the first opponent', LAB.nextOppProbe('nba', 'T', T0) === 'A');
  ok('NOT the last game of the season, which is what it used to say', LAB.nextOppProbe('nba', 'T', T0) !== 'C');
  ok('while that game is being played it is still that game',
     LAB.nextOppProbe('nba', 'T', Date.parse('2027-01-10T03:00:00Z')) === 'A');
  ok('once it is over it moves on by itself',
     LAB.nextOppProbe('nba', 'T', Date.parse('2027-01-10T06:00:00Z')) === 'B');
  ok('home or away makes no difference', LAB.nextOppProbe('nba', 'B', T0) === 'T');
  ok('late in the season it is the last game, because that IS next',
     LAB.nextOppProbe('nba', 'T', Date.parse('2027-03-01T00:00:00Z')) === 'C');
  ok('after the season the most recent game is all there is',
     LAB.nextOppProbe('nba', 'T', Date.parse('2027-06-01T00:00:00Z')) === 'C');
  ok('a team with no game has no opponent', LAB.nextOppProbe('nba', 'ZZZ', T0) === null);

  /* THE FILE'S ORDER IS NOT TRUSTED - the clock is. */
  S.data.fixture = fx.slice().reverse();
  ok('a file in the wrong order gives the same answer', LAB.nextOppProbe('nba', 'T', T0) === 'A');

  /* NO TIMES AT ALL: first in the file, first. */
  S.data.fixture = [{ home: 'T', away: 'A' }, { home: 'T', away: 'C' }];
  ok('a fixture with no times falls back to file order', LAB.nextOppProbe('nba', 'T', T0) === 'A');
  /* A DATE WITH NO TIME is not over at four in the morning. */
  S.data.fixture = [{ home: 'T', away: 'A', date: '2027-01-10' }, { home: 'T', away: 'C', date: '2027-01-14' }];
  ok('a date-only game still counts on the evening of its own day',
     LAB.nextOppProbe('nba', 'T', Date.parse('2027-01-10T22:00:00Z')) === 'A');
  ok('and has gone two days later', LAB.nextOppProbe('nba', 'T', Date.parse('2027-01-12T12:00:00Z')) === 'C');

  /* THE REAL FILE. Every team's next game is its EARLIEST unfinished one. */
  S.data.fixture = real;
  const now = clockNow();   // the page's clock: real with live data, the snapshot's when frozen
  const teams = {};
  real.forEach((g) => { teams[g.home] = 1; teams[g.away] = 1; });
  let checked = 0, wrong = 0, season = 0;
  Object.keys(teams).forEach((tm) => {
    const mine = real.filter((g) => g.home === tm || g.away === tm)
      .map((g) => ({ g, ms: Date.parse(g.utc) })).filter((x) => !isNaN(x.ms)).sort((a, b) => a.ms - b.ms);
    const due = mine.filter((x) => x.ms + 4 * H >= now)[0];
    if (!due) return;
    checked++;
    const got = LAB.nextGameProbe('nba', tm);
    if (!got || got.gameId !== due.g.gameId) wrong++;
    // the old bug, named: the game it picks must not be the last one in the file while an
    // earlier one is still to be played
    if (mine.length > 1 && got && got.gameId === mine[mine.length - 1].g.gameId && due.g !== mine[mine.length - 1].g) season++;
  });
  ok('on today\'s file every team\'s next game is its earliest unfinished one (' + checked + ' teams)',
     checked >= 20 && wrong === 0, '(' + wrong + ' wrong)');
  ok('and none is its final game of the season by mistake', season === 0, '(' + season + ')');

  /* WHAT THE SUBSCRIBER SAW: a player's opponent in Check My Bet, with no game opened. */
  await t.focus(0);                                   // opening a game is what loads the players
  const g = LAB.state.view.focus.g;
  const pool = Object.keys(S.idx.playerTeam || {});
  const hp = pool.filter((n) => S.idx.playerTeam[n] === g.home)[0];
  ok('with a game opened, that game is the opponent', !!hp && LAB.ppOppProbe('nba', hp) === g.away);
  LAB.state.view.focus = null;
  const name = pool.filter((n) => teams[S.idx.playerTeam[n]])[0];
  ok('with no game opened, a player\'s opponent is his team\'s next one (' + name + ' v ' + LAB.ppOppProbe('nba', name) + ')',
     !!name && LAB.ppOppProbe('nba', name) === LAB.nextOppProbe('nba', S.idx.playerTeam[name]));
  if (S.idx.playerTeam['Kevin Durant']) {
    const kd = LAB.nextGameProbe('nba', S.idx.playerTeam['Kevin Durant']);
    ok('Kevin Durant\'s opponent is his team\'s next game, not its April finale (' + LAB.ppOppProbe('nba', 'Kevin Durant') + ')',
       LAB.ppOppProbe('nba', 'Kevin Durant') === (kd.home === S.idx.playerTeam['Kevin Durant'] ? kd.away : kd.home));
  }

  done();
  function done() {
    console.log('\n' + (fail ? 'FAILED ' : 'ALL GREEN ') + pass + '/' + (pass + fail));
    process.exit(fail ? 1 : 0);
  }
})();
