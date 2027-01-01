import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { checkSite } from '../scripts/check-site.mjs';

const digest = text => 'sha256-' + createHash('sha256').update(text).digest('base64');
const app = '/* gallery */', boot = 'void 0;';
const preview = 'mobile/F01.' + createHash('sha256').update('fixture').digest('hex').slice(0, 12) + '.webp';
const head = `<meta http-equiv="Content-Security-Policy" content="script-src 'self' '${digest(boot)}'">`;
const home = `${head}<script>${boot}</script><script src="app.js" integrity="${digest(app)}"></script>`;
const lite = `${head}<article id="F01"><a href="../credits.html#F01">Credit</a></article>`;

function fixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'atlas-site-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    '.nojekyll': '', 'index.html': home, 'app.js': app,
    'rights.html': head, 'credits.html': `${head}<article id="F01"><a href="index.html#F01">Figure</a></article>`,
    'lite/01.html': lite, 'media/F01.png': 'fixture', 'media/thumb/F01.jpg': 'fixture',
    [preview]: 'fixture', ...overrides,
  };
  for (const [name, text] of Object.entries(files)) {
    if (text === null) continue;
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

test('valid site: recognizes static and dynamic deep links without fetching external references', t => {
  const page = home + '<!-- <script src="ignored.js"></script> --><a href="https://doi.org/example">Reference</a>';
  assert.equal(checkSite(fixture(t, { 'index.html': page })).figures, 1);
});
for (const [name, files, error] of [
  ['broken relative link', { 'index.html': home + '<a href="missing.html"/>' }, /missing missing.html/],
  ['root-relative asset outside the project mount', { 'index.html': home + '<img src="/logo.png"/>' }, /outside project site/],
  ['bad credit anchor', { 'lite/01.html': lite.replace('#F01', '#F99') }, /unknown anchor credits.html#F99/],
  ['missing figure credits', { 'credits.html': head }, /credits, lite gallery and original media disagree/],
  ['missing thumbnail', { 'media/thumb/F01.jpg': null }, /missing gallery thumbnail/],
  ['missing mobile preview', { [preview]: null }, /missing mobile preview/],
  ['stale mobile preview hash', { [preview]: 'modified' }, /does not match its bytes/],
  ['unhashed script', { 'index.html': home.replace(/ integrity="[^"]+"/, '') }, /invalid integrity for app.js/],
  ['stale script SRI', { 'app.js': 'void 42;' }, /integrity mismatch/],
  ['stale inline script CSP', { 'index.html': home.replace(boot, 'void 1;') }, /matching CSP hash/],
  ['missing asset in CSS', { 'site.css': 'header { background: url("images/ocean.jpg"); }' }, /missing images\/ocean.jpg/],
]) {
  test(name, t => assert.throws(() => checkSite(fixture(t, files)), error));
}
