/* NOTHING UNDER 12px, ONE TYPEFACE (bookmaker layout, staging) - 12 Dec 2026
 *
 *   node tests/type_floor_test.js
 *
 * The page has about 600 rules that set text at 9, 10 or 11px. tools/floor12.py writes one
 * override block that raises every one of them in the new layout. This fails when a new small
 * rule has been added and the block not regenerated: run `python3 tools/floor12.py`.
 */
const fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
let pass = 0, fail = 0;
function ok(what, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + what + (extra ? ' ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + what + (extra ? ' ' + String(extra).slice(0, 300) : '')); }
}
const root = path.join(__dirname, '..');
let out = '', code = 0;
try { out = execFileSync('python3', ['tools/floor12.py', '--check'], { cwd: root }).toString(); } catch (e) { code = e.status || 1; out = String(e.stdout || '') + String(e.stderr || ''); }
ok('the 12px block covers every small rule in the stylesheet', code === 0, out.trim());
const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const blk = page.slice(page.indexOf('/* FLOOR-12:BEGIN'), page.indexOf('/* FLOOR-12:END'));
const n = (blk.match(/:where\(body\.mk-on\)|\n\s*body\.mk-on /g) || []).length;
ok('it raises several hundred selectors', n > 400, n + ' selectors');
// split the block's first rule on the commas between selectors, not those inside :is()
const selText = blk.slice(blk.indexOf('*/') + 2, blk.indexOf('{font-size:12px;}'));
const parts = []; { let d = 0, cur = ''; for (const ch of selText) { if (ch === '(' || ch === '[') d++; else if (ch === ')' || ch === ']') d--; if (ch === ',' && d === 0) { parts.push(cur.trim()); cur = ''; } else cur += ch; } parts.push(cur.trim()); }
const loose = parts.filter(x => x && !x.startsWith(':where(body.mk-on)') && !x.startsWith('body.mk-on'));
ok('every override is scoped to the new layout, so the old layout is untouched', parts.length > 400 && loose.length === 0, loose.slice(0, 3).join(' | '));
ok('inline sizes written by the page are raised too', /\[style\*="font-size:10px"\]/.test(blk));
ok('controls inherit the site typeface instead of Arial', /:where\(body\.mk-on\) :where\(button,input,select,textarea,optgroup\)\{font-family:inherit;\}/.test(page));
ok('"words in the text face" means the site\'s face, not the system font', !/\.pc-hr span\)\{\s*(\/\*[\s\S]*?\*\/\s*)?font-family:system-ui/.test(page));
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
