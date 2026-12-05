/* HOW THE PAGE LOADS ITS DATA
 *
 *   node tests/loading_test.js
 *
 * What the December 2026 audit measured, and what this pins:
 *   - nothing is fetched in the browser's "reload" mode, which re-downloads a file the browser
 *     already has. Opening an NBA game used to pull 33 MB on every visit.
 *   - with the deploy-time manifest a sport asks only for files it has. It used to ask for every
 *     optional file any sport has: 15 to 21 not-found responses per game opened.
 *   - a file is stored under a hash of its content, so a second visit downloads nothing that
 *     has not changed, and a file that HAS changed is fetched once and its old copy dropped.
 *   - with no manifest, or no Cache Storage, the page still loads everything by plain fetch.
 */
const { boot, MISSES, FETCHED, MODES, RAW, STORE } = require('./harness');

let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + extra : '')); }
}
const nbaData = p => /^\/nba\/data\//.test(p);
const reset = () => { MISSES.length = 0; FETCHED.length = 0; RAW.length = 0; Object.keys(MODES).forEach(k => delete MODES[k]); };
const uniq = a => [...new Set(a)];

(async () => {
  // ---- first visit: manifest and an empty store ------------------------------------------------
  let t = await boot('nba', { manifest: true, cacheApi: true });
  await t.focus(0);
  const asked = uniq(FETCHED.filter(nbaData));
  const logs = (t.S.data.meta && t.S.data.meta.gamelogFiles) || [];
  ok('the manifest is fetched, and re-checked every time',
     FETCHED.indexOf('/data-manifest.json') >= 0 && MODES['/data-manifest.json'] === 'no-cache');
  ok('no NBA data request misses', uniq(MISSES.filter(nbaData)).length === 0,
     '(' + (uniq(MISSES.filter(nbaData)).join(' ') || 'none') + ')');
  ok('the files it has are all fetched',
     ['players.json', 'odds.json', 'fixture.json', 'quarters.json', 'without.json', 'scoring.json']
       .every(f => asked.indexOf('/nba/data/' + f) >= 0), '(' + asked.length + ' files)');
  ok('every season of game logs loads', logs.length > 0 && logs.every(f => asked.indexOf('/nba/data/' + f) >= 0)
     && (t.S.data.gamelogs || []).length > 1000, '(' + logs.join(' ') + ')');
  ok('each is requested under its content hash',
     RAW.filter(u => /\/nba\/data\//.test(u)).every(u => /\?h=[0-9a-f]{10}$/.test(u)));
  ok('nothing is fetched in "reload" mode', Object.keys(MODES).every(k => MODES[k] !== 'reload'));
  ok('no request carries a one-off cache-buster', !RAW.some(u => /[?&]cb=\d+/.test(u)));
  const stored = [...STORE.keys()].filter(k => /^\/nba\/data\//.test(k));
  ok('and each is stored', stored.length === asked.length, '(' + stored.length + ' stored)');
  const players1 = (t.S.data.players || []).length, logs1 = (t.S.data.gamelogs || []).length;

  // ---- second visit: nothing has changed -------------------------------------------------------
  reset();
  t = await boot('nba', { manifest: true, cacheApi: true });
  await t.focus(0);
  ok('a second visit downloads no NBA data at all', FETCHED.filter(nbaData).length === 0,
     '(' + FETCHED.filter(nbaData).length + ' requests)');
  ok('and the page is the same', (t.S.data.players || []).length === players1
     && (t.S.data.gamelogs || []).length === logs1 && !!t.LAB.sectionHtmlProbe('nba', 'q1'));

  // ---- third visit: the odds have changed ------------------------------------------------------
  reset();
  const before = [...STORE.keys()].filter(k => k.indexOf('/nba/data/odds.json?h=') === 0);
  t = await boot('nba', { cacheApi: true, manifest: files => { files.nba['odds.json'] = 'aaaaaaaaaa'; } });
  await t.focus(0);
  await t.wait(300);
  ok('a changed file is fetched, and only that file',
     uniq(FETCHED.filter(nbaData)).join(' ') === '/nba/data/odds.json', '(' + uniq(FETCHED.filter(nbaData)).join(' ') + ')');
  const after = [...STORE.keys()].filter(k => k.indexOf('/nba/data/odds.json?h=') === 0);
  ok('its old copy is dropped from the store',
     before.length === 1 && after.length === 1 && after[0] === '/nba/data/odds.json?h=aaaaaaaaaa' && after[0] !== before[0]);

  // ---- no Cache Storage: plain fetches, still only what exists -----------------------------------
  reset();
  t = await boot('nba', { manifest: true });
  await t.focus(0);
  ok('without Cache Storage it fetches plainly and still misses nothing',
     FETCHED.filter(nbaData).length > 20 && uniq(MISSES.filter(nbaData)).length === 0
     && MODES['/nba/data/odds.json'] === 'no-cache');

  // ---- no manifest: the old behaviour, intact ----------------------------------------------------
  reset();
  t = await boot('nba');
  await t.focus(0);
  const missed = uniq(MISSES.filter(nbaData));
  ok('without a manifest it asks for everything and takes the misses', missed.length >= 3, '(' + missed.length + ' misses)');
  ok('and still loads the game', (t.S.data.players || []).length === players1 && (t.S.data.gamelogs || []).length === logs1);
  ok('still never in "reload" mode', Object.keys(MODES).every(k => MODES[k] !== 'reload'));

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
