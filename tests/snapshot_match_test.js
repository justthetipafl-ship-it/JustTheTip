/* THE ODDS ARCHIVE KEEPS GAME MARKETS (12 Dec 2026)
 *
 *   node tests/snapshot_match_test.js
 *
 * tools/snapshot-odds.js kept player rows only, so the head-to-head, line and total had no
 * history. It now keeps each game's block as last seen before the game starts, and the first
 * block ever seen as `open`. Runs the real tool against a made-up sport folder in a temp dir.
 */
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const { execFileSync } = require('child_process');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + JSON.stringify(extra).slice(0, 300) : '')); }
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jtt-snap-'));
fs.mkdirSync(path.join(root, 'nfl', 'data'), { recursive: true });
const soon = new Date(Date.now() + 6 * 3600e3).toISOString(), gone = new Date(Date.now() - 2 * 3600e3).toISOString();
fs.writeFileSync(path.join(root, 'nfl', 'data', 'fixture.json'), JSON.stringify([
  { home: 'CLE', away: 'ATL', utc: soon }, { home: 'GB', away: 'BUF', utc: gone }]));
const write = (updated, cleTotal, gbTotal) => fs.writeFileSync(path.join(root, 'nfl', 'data', 'odds.json'), JSON.stringify({
  updated, lines: [{ player: 'A Player', market: 'recYds', line: 49.5, over: 1.9, under: 1.9, book: 'TAB' }], alt: [], books: [],
  matchOdds: [
    { home: 'CLE', away: 'ATL', h2h: { home: 1.58, away: 2.46, book: 'Bet365' }, total: { points: cleTotal, over: 1.9, under: 1.9, book: 'TAB' },
      totalBooks: [{ book: 'TAB', over: 1.9, under: 1.9 }] },
    { home: 'GB', away: 'BUF', total: { points: gbTotal, over: 1.9, under: 1.9, book: 'TAB' } }] }));
const run = () => execFileSync('node', [path.join(__dirname, '..', 'tools', 'snapshot-odds.js')], { env: Object.assign({}, process.env, { JTT_ROOT: root }) }).toString();
const read = () => { const d = path.join(root, 'nfl', 'odds-history'); const f = fs.readdirSync(d)[0]; return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(d, f))).toString()); };

write(new Date(Date.now() - 20 * 60e3).toISOString().slice(0, 16) + 'Z', 41.5, 47.5); run();   // pulled 20 minutes ago: GB v BUF began two hours ago
let a = read(), cle = (a.matchOdds || []).find(m => m.home === 'CLE'), gb = (a.matchOdds || []).find(m => m.home === 'GB');
ok('player rows are archived as before', a.odds.length === 1 && a.odds[0].over === 1.9, a.odds);
ok('a game that has not started is archived with its markets', !!cle && cle.total.points === 41.5 && cle.h2h.home === 1.58, a.matchOdds);
ok('with every book\'s price at the main total', !!cle && Array.isArray(cle.totalBooks) && cle.totalBooks[0].book === 'TAB');
ok('and its opening block', !!cle && cle.open && cle.open.total.points === 41.5 && !cle.open.totalBooks);
ok('a game already under way is not archived from in-play prices', !gb, gb);

write(new Date().toISOString().slice(0, 16) + 'Z', 43.5, 55.5); const log = run();
a = read(); cle = a.matchOdds.find(m => m.home === 'CLE');
ok('a later pull moves the last-seen block', cle.total.points === 43.5 && cle.seen !== cle.first, cle);
ok('and leaves the opening block alone', cle.open.total.points === 41.5);
ok('the log says how many games were left alone', /1 left alone \(started\)/.test(log), log);
fs.rmSync(root, { recursive: true, force: true });
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
