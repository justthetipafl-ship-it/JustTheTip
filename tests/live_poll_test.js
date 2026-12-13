/* LIVE TIPS KEEP POLLING AFTER YOU LEAVE AND COME BACK - 14 Dec 2026
 *
 *   node tests/live_poll_test.js
 *
 * On the first NFL Sunday of the new layout the live bars froze: the feed was answering, the tips
 * were on file, and the page had simply stopped asking. Leaving Live tips by opening a game or
 * picking a sport let the poll end without clearing the latch that says it is running, so coming
 * back started nothing. This walks those routes and checks the poll is armed again each time.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const t = await boot('nfl'); await t.focus(0);
  const LAB = t.LAB, st = LAB.state;
  LAB.bkForce(true);
  st.results = { unitSize: 1, updated: null, bets: [{ id: 'x1', date: '2026-12-06', sport: 'NFL', type: 'Prop', bet: 'Somebody 50+ Rush Yds', stake: 1, odds: 1.9, units: 1, result: 'pending',
    legs: [{ sport: 'nfl', player: 'Somebody', market: 'rushYds', label: 'Rush Yds', line: 49.5, side: 'over', date: '2026-12-06', opp: 'X', game: 'A @ B' }] }] };
  const open = () => { LAB.focus(null); LAB.tab('tips'); };
  open(); await t.wait(300);
  let p = LAB.livePubEnsureProbe();
  ok('opening Live tips with a pending tip arms the poll', p.pubOn && p.armed, JSON.stringify(p));

  // route 1: open a game (the tab never changes), let a tick pass while away, come back
  await t.focus(0); LAB.livePollTick();
  p = LAB.livePollProbe();
  ok('away in a game, the poll ends and says so', !p.armed && !p.pubOn, JSON.stringify(p));
  open(); await t.wait(300); p = LAB.livePubEnsureProbe();
  ok('back on Live tips, it is polling again', p.pubOn && p.armed, JSON.stringify(p));

  // route 2: pick a sport in the side rail (sets the tab without the old tab buttons)
  LAB.bkSport('nfl'); LAB.livePollTick();
  p = LAB.livePollProbe();
  ok('away on a sport\'s fixture, the poll ends and says so', !p.armed && !p.pubOn, JSON.stringify(p));
  open(); await t.wait(300); p = LAB.livePubEnsureProbe();
  ok('and back again, it is polling', p.pubOn && p.armed, JSON.stringify(p));

  // route 3: the old tab buttons still stop and restart it
  LAB.tab('fixture'); p = LAB.livePollProbe();
  ok('the tab buttons still stop it', !p.pubOn, JSON.stringify(p));
  open(); await t.wait(300); p = LAB.livePubEnsureProbe();
  ok('and start it', p.pubOn && p.armed, JSON.stringify(p));

  // staying put: a tick while Live tips is open keeps the chain going, with no second start
  LAB.livePollTick(); p = LAB.livePollProbe();
  ok('a tick while Live tips is open re-arms the poll', p.pubOn && p.armed, JSON.stringify(p));
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
