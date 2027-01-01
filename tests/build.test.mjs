import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { build } from '../scripts/build.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'figureatlas-build-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = {
    'NOTICE.md': '版权条款\n[署名](docs/credits.html) · [Credits](docs/credits.html)\n',
    'docs/.nojekyll': '',
    'docs/index.html': '<a href="lite/01.html">Lite</a>',
    'docs/credits.html': 'credits',
    'docs/rights.html': 'rights',
    'docs/assets/app.js': '/* built asset */',
    'docs/lite/01.html': '<img src="../media/thumb/chart.png">',
    'docs/media/thumb/chart.png': Buffer.from([0, 255, 1]),
    'docs/mobile/chart.webp': Buffer.from([255, 0, 2]),
  };
  for (const dir of ['assets', 'lite', 'mobile', 'media/thumb']) {
    await mkdir(join(root, 'docs', dir), { recursive: true });
  }
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(root, name), bytes);
  return { root, files };
}

test('complete, repeatable static tree including notices, binary media and hidden Pages marker', async t => {
  const { root, files } = await fixture(t);
  const dist = join(root, 'dist');
  async function verify() {
    assert.equal(await build(root), Object.keys(files).length);
    for (const [name, bytes] of Object.entries(files)) {
      const p = join(dist, name.replace(/^docs\//, ''));
      const expected = name === 'NOTICE.md' ? '版权条款\n[署名](credits.html) · [Credits](credits.html)\n' : bytes;
      assert.deepEqual(await readFile(p), Buffer.from(expected));
      assert.equal((await stat(p)).mtime.toISOString(), '1980-01-01T00:00:00.000Z');
    }
    return readFile(join(dist, '.figureatlas-build'), 'utf8');
  }
  assert.equal(await verify(), await verify());
  assert.equal(await readFile(join(root, 'NOTICE.md'), 'utf8'), files['NOTICE.md']);
});

test('rebuilding replaces changed files and removes stale generated assets', async t => {
  const { root } = await fixture(t);
  await build(root);
  await writeFile(join(root, 'docs/index.html'), 'new entry point');
  await writeFile(join(root, 'docs/assets/new.js'), 'new asset');
  await rm(join(root, 'docs/assets/app.js'));
  await build(root);
  assert.equal(await readFile(join(root, 'dist/index.html'), 'utf8'), 'new entry point');
  assert.equal(await readFile(join(root, 'dist/assets/new.js'), 'utf8'), 'new asset');
  await assert.rejects(stat(join(root, 'dist/assets/app.js')), { code: 'ENOENT' });
});

test('preserves a foreign dist/ and refuses to overwrite a build with extra files', async t => {
  const { root } = await fixture(t);
  const dist = join(root, 'dist');
  await mkdir(dist);
  await writeFile(join(dist, 'local-notes.txt'), 'mine');
  await assert.rejects(build(root), /move it aside/);
  assert.equal(await readFile(join(dist, 'local-notes.txt'), 'utf8'), 'mine');
  await rm(dist, { recursive: true });
  await build(root);
  await writeFile(join(dist, 'local-notes.txt'), 'still mine');
  await assert.rejects(build(root), /move it aside/);
  assert.equal(await readFile(join(dist, 'local-notes.txt'), 'utf8'), 'still mine');
});

test('rejects sparse input and unexpected hidden files before replacing good output', async t => {
  const { root } = await fixture(t);
  await build(root);
  const keep = await readFile(join(root, 'dist/index.html'));
  await writeFile(join(root, 'docs/.private-note'), 'not public');
  await assert.rejects(build(root), /hidden path/);
  await rm(join(root, 'docs/.private-note'));
  await rm(join(root, 'docs/mobile'), { recursive: true });
  await assert.rejects(build(root), /full checkout/);
  assert.deepEqual(await readFile(join(root, 'dist/index.html')), keep);
});

test('never follows a source symlink', async t => {
  const { root } = await fixture(t);
  const link = join(root, 'docs/assets/link.txt');
  try { await symlink(join(root, 'NOTICE.md'), link, 'file'); }
  catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Symlink creation unavailable');
    throw error;
  }
  await assert.rejects(build(root), /symlinks are not published/);
  await assert.rejects(stat(join(root, 'dist')), { code: 'ENOENT' });
});

test('never replaces a dist symlink pointing at another directory', async t => {
  const { root } = await fixture(t);
  const elsewhere = join(root, 'unrelated');
  await mkdir(elsewhere);
  await writeFile(join(elsewhere, 'keep.txt'), 'do not touch');
  try { await symlink(elsewhere, join(root, 'dist'), 'dir'); }
  catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Symlink creation unavailable');
    throw error;
  }
  await assert.rejects(build(root), /move it aside/);
  assert.equal(await readFile(join(elsewhere, 'keep.txt'), 'utf8'), 'do not touch');
});
