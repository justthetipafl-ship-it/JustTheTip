/* TAKE-NOTE TILES, THE PYRAMID RULE AND THE FOLDED POSITIONAL TILES (staging, 11 Dec 2026)
 *
 *   node tests/take_note_test.js
 */
const { boot } = require('./harness');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 260) : '')); }
}
const tile = (sport, t, w, l, u) => ({ sport, tile: t, n: w + l, w, l, v: 0, u, p: w + l });
(async () => {
  const t = await boot('nba'); await t.focus(0);
  const LAB = t.LAB, V = LAB.state.view; LAB.bkForce(true);

  // ---- take-note tiles ---------------------------------------------------------------------
  const r = LAB.sigRecProbe({ updated: 'x', tiles: [tile('nba', 'Streakers', 690, 310, -52.4),
    tile('nba', 'Bunnies', 60, 40, -10.5), tile('nba', 'Green Lights', 47, 53, -7.6)] });
  const row = name => (r.html.match(new RegExp('<tr[^>]*>(?:(?!</tr>).)*' + name + '(?:(?!</tr>).)*</tr>')) || [''])[0];
  ok('Streakers is marked take note in the record table', /take note/.test(row('Streakers')), row('Streakers').slice(0, 160));
  ok('and shows how often it repeated, with no units or return', /69%/.test(row('Streakers')) && !/52\.4u|-5%/.test(row('Streakers')));
  ok('a staked tile still shows its units', /-7\.6u/.test(row('Green Lights')));
  ok('take-note rows are listed after the staked ones', r.html.indexOf('Green Lights') < r.html.indexOf('Streakers'));
  ok('the note under the table explains them', /take-note tiles: their figure is how often the pattern repeated/.test(r.html));
  const n1 = LAB.noteProbe('Streakers', { hit: 0.69, n: 1000 }), n2 = LAB.noteProbe('Elite Matchups', { hit: 0.5, n: 100 }),
        n3 = LAB.noteProbe('Bogey', null);
  ok('the tile list says "take note · repeated 69% of 1000"', n1.note && n1.txt === 'take note · repeated 69% of 1000', n1.txt);
  ok('a take-note tile with no record yet still says take note', n3.txt === 'take note', n3.txt);
  ok('other tiles read as before', !n2.note && n2.txt === '50% of 100', n2.txt);

  // ---- the eight positional tiles are gone; their rows sit in Elite Matchups ------------------
  const gone = ['Scorers', 'Slashers', 'Splashers', 'Dishers', 'Boarders', 'Snipers', 'Producers', 'Playmakers', 'Finishers'];
  for (const sp of ['nba', 'nhl', 'nbl']) {
    V.active[sp] = true; LAB.bkSport(null); LAB.tab('crew'); LAB.crewSport(sp);
    for (let i = 0; i < 40; i++) { await t.wait(500); if (!/Loading /.test(t.app().innerHTML)) break; }
    const html = t.app().innerHTML;
    const left = gone.filter(g => new RegExp('>' + g + '<').test(html));
    ok(sp.toUpperCase() + ': none of the positional tiles is listed', left.length === 0, left.join(' '));
    let both = 0, dup = 0, games = 0;
    for (let gi = 0; gi < 12; gi++) {
      const f = LAB.specFoldProbe(sp, gi); if (!f) break; games++;
      both += f.folded.length; dup += f.folded.filter(x => f.elite.includes(x)).length;
    }
    ok(sp.toUpperCase() + ': a player Elite Matchups already lists is not folded in twice', dup === 0, both + ' folded row(s) over ' + games + ' game(s)');
  }

  // ---- the Pyramid ---------------------------------------------------------------------------
  LAB.crewSport('nba'); LAB.crewOpen('deg:pyr'); await t.wait(1200);
  const P = LAB.pyrProbe(), ph = t.app().innerHTML;
  if (!P || !P.best) console.log('  skip Pyramid - no six-leg build possible in this data');
  else {
    ok('a pyramid is only drawn when the six legs reach ' + Math.round(P.min * 100) + '% together', P.built === (P.best.p >= P.min), 'best ' + (P.best.p * 100).toFixed(2) + '%');
    ok(P.built ? 'the drawn pyramid is there' : 'when none qualifies it says so, with the figure',
       P.built ? /class="pyr"/.test(ph) : /No realistic/.test(ph) && !/class="pyr"/.test(ph));
  }
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
