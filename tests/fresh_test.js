/* HOW FRESH IS THIS (new layout, staging)
 *
 *   node tests/fresh_test.js
 *
 * The line under a game says when its prices were checked, when its stats were built and which
 * season they are for, and turns amber on the same rules as the site health job. Checked here
 * with the clock set by hand, so "9 hours old" is 9 hours and not whatever today happens to be.
 */
const { boot, now: clockNow } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
(async () => {
  const t = await boot('nba');
  await t.focus(0);
  const LAB = t.LAB, S = t.S; LAB.bkForce(true);
  const H = 3600000, od = S.data.oddsAll || S.data.odds, meta = S.data.meta;
  const priced = Date.parse(od.updated), built = Date.parse(meta.created);
  const g = { utc: new Date(priced + 10 * H).toISOString() };          // a game ten hours after the last price check
  const at = (h, health) => LAB.bkFreshProbe('nba', g, priced + h * H, health).facts;

  let f = at(0.2);
  ok('says when the prices were checked', f.parts[0] === 'Prices checked 12 min ago', f.parts[0]);
  ok('says when the stats were built', /^stats built (\d+ (min|h|days) ago|just now)$/.test(f.parts[1]), f.parts[1]);
  ok('names the season the way people say it', f.parts[2] === (+meta.currentSeason - 1) + '-' + String(meta.currentSeason).slice(2) + ' season', f.parts[2]);
  ok('freshly checked prices raise nothing', !f.warn.some(w => /prices/.test(w)));

  f = at(5.9); ok('prices 5.9 hours old before a game: still quiet', !f.warn.some(w => /prices/.test(w)));
  f = at(7);   ok('prices 7 hours old with the game inside a day: amber, and says why', f.warn.some(w => w === 'prices are 7 hours old with this game inside a day'), f.warn.join('; '));
  const far = { utc: new Date(priced + 80 * H).toISOString() };
  ok('the same prices for a game three days off are not a problem', !LAB.bkFreshProbe('nba', far, priced + 7 * H).facts.warn.some(w => /prices/.test(w)));
  ok('a game already under way is not judged on price age', !LAB.bkFreshProbe('nba', { utc: new Date(priced - H).toISOString() }, priced + 7 * H).facts.warn.some(w => /prices/.test(w)));

  const late = LAB.bkFreshProbe('nba', far, built + 40 * H).facts;
  ok('stats not rebuilt for 40 hours: amber', late.warn.some(w => w === 'stats have not been rebuilt for 40 hours'), late.warn.join('; '));

  const probs = [{ where: 'NBA', what: 'no game logs for the current season (2028)' }, { where: 'NFL', what: 'odds are 40 hours old' }, { where: 'Jobs', what: 'x' }];
  const looked = Math.max(priced, built) + 0.5 * H, iso = ms => new Date(ms).toISOString();
  const withHealth = (nowMs, checkedMs) => LAB.bkFreshProbe('nba', far, nowMs, { checked: iso(checkedMs), problems: probs }).facts;
  f = withHealth(looked + 0.2 * H, looked);
  ok('a problem the health job found for this sport is shown', f.warn.filter(w => /no game logs for the current season/.test(w)).length === 1, f.warn.join('; '));
  ok('another sport\'s problem is not', !f.warn.some(w => /40 hours/.test(w)));
  // 8 Dec 2026: the feed came back and the page said "checked 2 min ago" and "37 hours old" at once
  ok('8 Dec: a health finding from before the prices were refreshed is not repeated',
     !withHealth(looked + 0.2 * H, priced - 9 * H).warn.some(w => /no game logs/.test(w)));
  ok('8 Dec: nor one from a check more than six hours ago', !withHealth(looked + 7 * H, looked).warn.some(w => /no game logs/.test(w)));
  ok('8 Dec: nor a file with no time on it', !LAB.bkFreshProbe('nba', far, looked + 0.2 * H, { problems: probs }).facts.warn.some(w => /no game logs/.test(w)));

  // the 1 December incident: the tool rebuilt on last season
  const was = meta.currentSeason; meta.currentSeason = String(+was - 1);
  ok('1 Dec: a tool pointed at last season says so in plain sight', at(0.2).parts[2] === (+was - 2) + '-' + String(+was - 1).slice(2) + ' season', at(0.2).parts[2]);
  meta.currentSeason = was;

  LAB.focus('nba', 0);
  const html = t.app().innerHTML;
  ok('the line is on the game page', /class="mk-fresh/.test(html) && /Prices checked /.test(html));
  LAB.bkMode('report');
  ok('and on the match report view', /class="mk-fresh/.test(t.app().innerHTML));
  LAB.bkMode('markets');

  const n = await boot('nfl'); await n.focus(0); n.LAB.bkForce(true);
  const nf = n.LAB.bkFreshProbe('nfl', null, clockNow()).facts;
  ok('NFL names its season by a single year', nf.parts.some(p => p === n.S.data.meta.currentSeason + ' season'), nf.parts.join(' · '));

  // 6 Dec 2026: the odds subscription lapsed. Game pages warned; the home page, the Crew and the
  // Odds table showed day-old prices as if they were fresh.
  let st = LAB.bkStaleProbe(['nba'], priced + 0.5 * H);
  ok('6 Dec: fresh prices raise no site-wide warning', st.stale.length === 0 && st.text === '');
  st = LAB.bkStaleProbe(['nba'], priced + 5.9 * H);
  ok('6 Dec: 5.9 hours old is still quiet', st.stale.length === 0);
  st = LAB.bkStaleProbe(['nba'], priced + 7 * H);
  // on live data NBA can have a blank night (9 Dec 2026): then there is nothing to warn about, and
  // the rule is checked the other way round
  const fx = Array.isArray(t.S.data.fixture) ? t.S.data.fixture : [];
  const gameNear = fx.some(g => { const d = (Date.parse(g.utc) - (priced + 7 * H)) / H; return d > -4 && d <= 24; });
  if (gameNear) ok('6 Dec: 7 hours old with games inside a day is said, with the sport and the age',
     st.stale.length === 1 && st.stale[0].hours === 7 && /^Prices for NBA were last checked 7 hours ago and may have moved\./.test(st.text), st.text);
  else ok('6 Dec: 7 hours old with no NBA game inside a day is not a warning', st.stale.length === 0, st.text);
  ok('6 Dec: and it does not tell anyone what to do with a bet', !/\b(back|fade|avoid|don.t bet)\b/i.test(st.text));
  st = LAB.bkStaleProbe(['nba'], priced + 30 * 24 * H);
  ok('6 Dec: old prices with no game inside a day are not a warning', st.stale.length === 0);
  st = LAB.bkStaleProbe(['nba', 'mlb', 'nope'], priced + 7 * H);
  ok('6 Dec: a sport that has not loaded, or does not exist, is skipped', st.stale.length === (gameNear ? 1 : 0) && st.stale.every(x => x.k === 'nba'));
  LAB.focus(null); LAB.tab('fixture');
  ok('6 Dec: nothing is shown on the home page while prices are fresh', !/were last checked/.test(t.app().innerHTML));

  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
