/* JTT test harness — load the real page under jsdom against real data, in the repo.
 *
 *   node tests/harness.js            # sanity: boots every sport and reports
 *   require('./harness') from a test file for boot(), ok(), done()
 *
 * WHY THIS LIVES IN THE REPO
 * The previous suite — about 2,000 assertions — existed only in a working container and was lost
 * when that container reset. Nothing here is clever; the point is that it is committed, so it
 * cannot vanish, and CI can run it on every change to index.html.
 *
 * Data comes from tests/serve/, which tests/fetch_data.js populates from the live repo.
 */
const fs = require('fs');
const path = require('path');
// jsdom 25 serves local files through ResourceLoader; jsdom 29 removed it and offers
// requestInterceptor instead. CI pins 25, but a bump should not silently take the whole suite
// down, so the harness supports whichever this jsdom has.
const jsdomLib = require('jsdom');
const { JSDOM, ResourceLoader } = jsdomLib;

const crypto = require('crypto');
const ROOT = path.join(__dirname, 'serve');
// WHICH PAGE IS UNDER TEST. The staging build lives at tests/index.html and the live one at the
// repo root; testing the wrong file means every result is about something you did not change.
// Set JTT_PAGE to override, e.g. JTT_PAGE=../index.html to check what is live.
const PAGE_REL = process.env.JTT_PAGE || 'index.html';
// repo folder names differ from sport keys - AFL and EPL are upper case on disk
const DIRS = { afl:'AFL', nfl:'nfl', epl:'EPL', mlb:'mlb', nbl:'nbl', nhl:'nhl', nba:'nba' };
const PAGE = path.resolve(__dirname, PAGE_REL);

/* THE CLOCK. When the data is a frozen snapshot (tests/fetch_data.js --frozen writes this stamp),
   the page is told it is the moment the snapshot was taken - otherwise every game in it is in the
   past by tomorrow and "coming up" is empty. Time still moves, so timers and "12 min ago" behave;
   it just starts from then. With live data there is no stamp and the clock is the real one.
   Tests that need the time should ask now() rather than Date.now(), so they agree with the page. */
let FROZEN = null;
try { FROZEN = JSON.parse(fs.readFileSync(path.join(ROOT, '.frozen.json'), 'utf8')); } catch (e) { FROZEN = null; }
const CLOCK_OFFSET = FROZEN && FROZEN.now ? Date.parse(FROZEN.now) - Date.now() : 0;
const now = () => Date.now() + CLOCK_OFFSET;
function freezeClock(w) {
  if (!CLOCK_OFFSET) return;
  const Real = w.Date;
  class Shifted extends Real {
    constructor(...a) { if (a.length === 0) super(Real.now() + CLOCK_OFFSET); else super(...a); }
    static now() { return Real.now() + CLOCK_OFFSET; }
  }
  w.Date = Shifted;
}

const localPath = u => path.join(ROOT, String(u).replace(/^https?:\/\/[^/]+/, '').split('?')[0]);
const readLocal = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);

const MISSES = [];
const FETCHED = [];        // every URL the page fetched, in order
const MODES = {};          // path -> the cache mode it was fetched with
const RAW = [];            // the URLs exactly as requested, query string included
const STORE = new Map();   // the stand-in Cache Storage (opts.cacheApi)
// Return EMPTY, not null, for a file we do not have. jsdom fires neither load nor error for a
// null, so the page's config queue - which waits on one before moving to the next sport - hung
// forever and every sport sat at "loading". An empty script runs, sets nothing, and the page's own
// "config.js did not set SPORT_CONFIG" path takes over, which is what happens in a browser when a
// file 404s.
function serve(url) {
  const body = readLocal(localPath(url));
  if (body == null) {
    MISSES.push(String(url).replace(/^https?:\/\/[^/]+/, ''));
    return Buffer.from('');
  }
  return Buffer.from(body);
}
const resourceOpt = ResourceLoader
  ? { resources: new (class extends ResourceLoader {
        fetch(url) { return Promise.resolve(serve(url)); }
      })() }
  : { requestInterceptor: req => ({ response: { statusCode: 200, body: serve(req.url) } }) };
if (!ResourceLoader && typeof jsdomLib.requestInterceptor === 'undefined')
  throw new Error('this jsdom has neither ResourceLoader nor requestInterceptor - pin jsdom@25');

const wait = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + name + (detail ? '  ' + detail : '')); }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ' + detail : '')); }
  return !!cond;
}
function done() {
  console.log('\n' + (fail ? 'FAILED ' : 'ALL GREEN ') + pass + '/' + (pass + fail));
  process.exit(fail ? 1 : 0);
}

/* Boot the page with one sport active and its data loaded.
   Returns { w, LAB, S } once the sport is ready; focus(i) waits for tier-3 too. */
async function boot(sport, opts) {
  opts = opts || {};
  if (!fs.existsSync(PAGE)) throw new Error('no page at ' + PAGE + ' (set JTT_PAGE to point at one)');
  if (!fs.existsSync(path.join(ROOT, DIRS[sport] || sport)))
    throw new Error('no data for ' + sport + ' — run: node tests/fetch_data.js ' + sport);

  const dom = new JSDOM(fs.readFileSync(PAGE, 'utf8'), {
    url: 'http://localhost/index.html', runScripts: 'dangerously',
    ...resourceOpt, pretendToBeVisual: true,
    beforeParse(w) {
      /* The bookmaker layout went live on 13 Dec 2026 and is the page's default. Most of this
         suite was written against the layout before it and switches the new one on itself with
         LAB.bkForce(true) where it means to, so the default here stays the old layout. */
      w.JTT_OLD_LAYOUT = true;
      // opts.local: what this browser already had saved, there before the page runs
      Object.keys(opts.local || {}).forEach(k => w.localStorage.setItem(k, opts.local[k]));
      freezeClock(w);
      w.fetch = (u, o) => {
        FETCHED.push(String(u).replace(/^https?:\/\/[^/]+/, '').split('?')[0]);
        MODES[FETCHED[FETCHED.length - 1]] = (o && o.cache) || 'default';
        RAW.push(String(u));
        /* /data-manifest.json is written at deploy time, so it is not in the repo. opts.manifest
           builds the same thing from the staged data, to test the page against a manifest;
           without it the request misses, which is the no-manifest fallback. */
        if (opts.manifest && /\/data-manifest\.json(\?|$)/.test(String(u))) {
          const files = {};
          Object.values(DIRS).forEach(d => {
            const dir = path.join(ROOT, d, 'data');
            if (!fs.existsSync(dir)) return;
            files[d] = {};
            fs.readdirSync(dir).filter(f => fs.statSync(path.join(dir, f)).isFile()).forEach(f => {
              files[d][f] = crypto.createHash('sha1').update(fs.readFileSync(path.join(dir, f))).digest('hex').slice(0, 10);
            });
          });
          if (typeof opts.manifest === 'function') opts.manifest(files);     // let a test alter it
          const body = JSON.stringify({ files });
          return Promise.resolve({ ok: true, status: 200,
            json: () => Promise.resolve(JSON.parse(body)), text: () => Promise.resolve(body) });
        }
        const t = readLocal(localPath(u));
        if (t == null) MISSES.push(String(u).replace(/^https?:\/\/[^/]+/, '').split('?')[0]);
        if (t == null) return Promise.resolve({ ok: false, status: 404,
          json: () => Promise.reject(new Error('404')), text: () => Promise.resolve('') });
        const res = { ok: true, status: 200,
          json: () => Promise.resolve(JSON.parse(t)), text: () => Promise.resolve(t) };
        res.clone = () => res;
        return Promise.resolve(res);
      };
      /* A stand-in for the browser's Cache Storage, which jsdom does not have. The store lives
         at module level so it survives from one boot() to the next, the way a visitor's cache
         survives from one visit to the next. */
      if (opts.cacheApi) w.caches = { open: () => Promise.resolve({
        match: k => Promise.resolve(STORE.has(String(k)) ? STORE.get(String(k)) : undefined),
        put: (k, r) => { STORE.set(String(k), r); return Promise.resolve(); },
        keys: () => Promise.resolve([...STORE.keys()].map(k => ({ url: 'http://localhost' + k }))),
        delete: rq => Promise.resolve(STORE.delete(String(rq.url || rq).replace(/^https?:\/\/[^/]+/, '')))
      }) };
      w.scrollTo = () => {};
      /* Every season before anything is drawn, unless a test asks for the staged load: tests read
         the page the moment it says ready, and must read it whole. */
      if (!opts.staged) w.JTT_FULL_LOAD = true;
    }
  });
  const w = dom.window;
  setTimeout(() => { try { w._authUnlock && w._authUnlock(); } catch (e) {} }, 50);
  await wait(opts.bootMs || 2500);

  const LAB = w.LAB;
  if (!LAB) throw new Error('the page did not boot — LAB is undefined');
  Object.keys(LAB.state.view.active).forEach(k => {
    if (!!LAB.state.view.active[k] !== (k === sport)) LAB.toggle(k);
  });
  const S = LAB.state.sports[sport];
  for (let i = 0; i < 120 && S.status !== 'ready'; i++) await wait(250);
  if (S.status !== 'ready'){
    const miss = [...new Set(MISSES)].slice(0, 8).join(', ') || 'none';
    throw new Error(sport + ' never finished loading (status: ' + S.status + '). Files not found: ' + miss);
  }

  const focus = async (i) => {
    LAB.focus(sport, i || 0);
    for (let n = 0; n < 200 && S.t3 !== 'ready'; n++) await wait(400);
    for (let n = 0; n < 200 && S.logsRest; n++) await wait(200);      // staged load: the rest
    await wait(600);
  };
  return { w, LAB, S, focus, app: () => w.document.getElementById('app'), wait };
}

module.exports = { boot, ok, done, wait, now, FROZEN, ROOT, PAGE, MISSES, FETCHED, MODES, RAW, STORE };

if (require.main === module) {
  (async () => {
    console.log('page under test: ' + PAGE + '\n');
    for (const sp of (process.argv[3] ? [process.argv[3]] : ['nfl', 'nhl', 'mlb', 'nbl', 'nba', 'afl'])) {
      try {
        const t = await boot(sp);
        // fixtures arrive in tier 1; players, gamelogs and odds come with the first focus
        if ((t.S.data.fixture || []).length) await t.focus(0);
        // read the loaded DATA, not the index - the index is built when a fixture is focused,
        // so checking idx here reported zero for a sport that had loaded perfectly
        const asArr = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.values(x) : []);
        const counts = {
          players: asArr(t.S.data.players).length,
          fixtures: asArr(t.S.data.fixture).length,
          gamelogs: asArr(t.S.data.gamelogs).length,
          odds: ((t.S.data.odds || {}).books || []).length + ((t.S.data.odds || {}).alt || []).length
        };
        const miss = [...new Set(MISSES)].filter(u => u.indexOf('/' + (DIRS[sp] || sp) + '/') === 0);
        ok(sp + ' boots with data', counts.players > 0 && counts.fixtures > 0,
           '(' + counts.players + ' players, ' + counts.fixtures + ' fixtures, '
           + counts.gamelogs + ' logs, ' + counts.odds + ' odds rows'
           + (miss.length ? '; missing: ' + miss.slice(0, 5).join(', ') : '') + ')');
        MISSES.length = 0;
      } catch (e) {
        ok(sp + ' boots with data', false, '(' + e.message.slice(0, 80) + ')');
      }
    }
    done();
  })();
}
