/* HOME AND DEGEN CREW (bookmaker layout, staging) - audit of 12 Dec 2026
 *
 *   node tests/home_crew_test.js
 *
 * Home listed every game of every sport: 42 cards, 10,400px on a phone. Each sport now shows its
 * next six with a button to the rest. The Degen multis printed a combined "Edge" (+6029% on a
 * 26-leg Train); the new layout shows what the price implies instead. The live layout is untouched.
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, S = t.S, d = t.w.document, V = LAB.state.view;
  LAB.bkForce(true); LAB.focus(null); V.bkSport = null; LAB.tab('fixture'); await t.wait(600);
  const n = (S.data.fixture || []).length;
  const secs = [...d.querySelectorAll('.mk-main .mk-grid')];
  ok('home draws a grid of game cards', secs.length > 0, secs.length + ' sport(s)');
  const most = Math.max(0, ...secs.map(g => g.children.length));
  ok('no sport shows more than six games on the all-sports page', most <= 6, 'most ' + most);
  const more = [...d.querySelectorAll('.mk-allg')];
  const upcoming = +(((d.querySelector('.mk-hs span') || {}).textContent || '').match(/\d+/) || [0])[0];
  if (upcoming > 6) {
    ok('a sport with more than six has a button naming how many', more.length > 0 && /All \d+ .+ games/.test(more[0].textContent), more.map(b => b.textContent).join(' | '));
    more[0].click(); await t.wait(500);
    ok('the button opens that sport with every game', !!V.bkSport && d.querySelectorAll('.mk-main .mk-grid > *').length === upcoming && !d.querySelector('.mk-allg'),
      d.querySelectorAll('.mk-main .mk-grid > *').length + ' of ' + upcoming);
  } else console.log('  skip - no sport has more than six games coming up (' + upcoming + ' of ' + n + ')');
  const tick = d.querySelector('.mh-t span');
  LAB.bkSport(null); await t.wait(400);
  const tk = d.querySelector('.mh-t');
  if (tk) ok('the ticket says "On now" for a game underway and "Next up" otherwise',
    /Underway/i.test(tk.textContent) ? /^On now, /.test(tk.querySelector('span').textContent) : /^Next up, /.test(tk.querySelector('span').textContent), tk.querySelector('span').textContent);

  // Degen multis: no combined edge in the new layout
  LAB.tab('crew'); await t.wait(700);
  ok('the crew page has its own main column', !!d.querySelector('.mk-main.crew-main'));
  LAB.crewOpen('deg:train'); await t.wait(900);
  const tr = d.querySelector('.crew-main').textContent;
  if (!/The Train/.test(tr) || !/\$\d/.test(tr)) console.log('  skip - no Train could be built from the games on file');
  else {
    ok('the Train shows what its price implies', /That price implies\s*[\d.]+%/.test(tr));
    ok('and no combined Edge figure', !/Edge\s*[+\-−]?\d+%/.test(tr));
    LAB.bkForce(false); await t.wait(500);
    const old = (d.querySelector('#app') || d.body).textContent;
    if (/The Train/.test(old)) ok('live layout: the Train keeps its Edge row', /Edge\s*[+\-−]?\d+%/.test(old));
  }
  // Live Tips, the staging guide and the apricot
  LAB.bkForce(true); LAB.tab('tips'); await t.wait(700);
  const tm = d.querySelector('.mk-main');
  ok('Live Bets is headed "Live bets", without a second wordmark', !!tm && /Live bets/.test((tm.querySelector('.crew-ttl') || {}).textContent || '') && !/JustTheTip/.test(tm.querySelector('.crew-ttl').textContent));
  const fs = require('fs'), path = require('path');
  const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  // live from 13 Dec 2026: one file serves both addresses, so the links are relative to wherever it is
  ok('the page links to the guide beside it, at either address', /class="hdr-guide" href="guide\.html"/.test(page) && !/href="\/(tests\/)?guide\.html"/.test(page));
  const livePage = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  ok('the live page and the staging page are the same file', livePage === page);
  ok('and so are the two guides', fs.readFileSync(path.join(__dirname, '..', 'guide.html'), 'utf8') === fs.readFileSync(path.join(__dirname, 'guide.html'), 'utf8'));
  ok('the new layout is the default, with the old one behind a switch only the tests and the ledger set', /var BK_LIVE = true;/.test(page) && /window\.JTT_OLD_LAYOUT\) return false;/.test(page));
  const guide = fs.readFileSync(path.join(__dirname, 'guide.html'), 'utf8');
  ok('the staging guide names the five views of a game', ['Markets', 'Research', 'Match report', 'Nerd mode', 'Multi builder'].every(x => guide.includes('<dt>' + x + '</dt>')));
  ok('and nothing that is gone or off-brand', !/Bet DNA|EPL|\bclubs?\b|\bmen\b|fonts\.googleapis/i.test(guide));
  ok('it links back to the tool beside it', /class="back" href="\.\/"/.test(guide));
  ok('the "against" text colour is one token, and it is the apricot', /--bad:#f4a66e/.test(page) && !/(^|[^a-z-])color:#f97316/.test(page));
  // login, settings and the every-book panel
  ok('the login card speaks plainly about a wrong password', /That is not this week\\u2019s password/.test(page) && !/Incorrect password/.test(page));
  ok('the Unlock button is not in the "it landed" green', /\.auth-btn\{[^}]*background:#efe9da/.test(page));
  LAB.bkForce(true); LAB.settings(true); await t.wait(300);
  t.w.document.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: 'Escape' })); await t.wait(300);
  ok('Escape closes Settings', !V.settings && !d.getElementById('set-host').innerHTML);
  const two = (S.data.odds && S.data.odds.lines || []).filter(r => r && r.over != null && r.under != null)[0];
  if (!two) console.log('  skip - no two-way line on file for the every-book panel');
  else {
    LAB.books('nba', two.player, two.market, two.line); await t.wait(400);
    const bk = d.querySelector('.bk');
    ok('the every-book panel heads its columns and calls a two-way line over/under', !!bk && /Bookmaker\s*Over\s*Under/.test(bk.querySelector('.bk-hd').textContent) && /over\/under /.test(bk.querySelector('.pp-sub').textContent), bk && bk.querySelector('.pp-sub').textContent);
    t.w.document.dispatchEvent(new t.w.KeyboardEvent('keydown', { key: 'Escape' })); await t.wait(300);
    ok('Escape closes it', !V.books);
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
