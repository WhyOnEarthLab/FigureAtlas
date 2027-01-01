// Build the published static snapshot; no network, package install, or bundler.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const marker = '.figureatlas-build';
const epoch = new Date('1980-01-01T00:00:00Z'); // Also representable in ZIP.
const root = fileURLToPath(new URL('../', import.meta.url));
const join = path.join;

async function statIfPresent(p) {
  try { return await lstat(p); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// All relative names are normalized to '/' and sorted regardless of the host OS.
async function inventory(base, dir = '', result = { files: [], dirs: [] }) {
  for (const entry of await readdir(join(base, dir), { withFileTypes: true })) {
    const name = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.dirs.push(name);
      await inventory(base, name, result);
    } else if (entry.isFile()) {
      result.files.push(name);
    } else {
      throw new Error(`Not a regular file/directory (symlinks are not published): ${name}`);
    }
  }
  return result;
}

function stamp({ files, dirs }) {
  const names = JSON.stringify([dirs.toSorted(), files.filter(n => n !== marker).sort()]);
  return 'FigureAtlas static build v1\n' + createHash('sha256').update(names).digest('hex') + '\n';
}

async function mayReplace(out) {
  const stat = await statIfPresent(out);
  if (!stat) return false;
  if (stat.isDirectory()) {
    const m = join(out, marker);
    if ((await statIfPresent(m))?.isFile() &&
        await readFile(m, 'utf8') === stamp(await inventory(out))) return true;
  }
  throw new Error('dist is not an intact generated directory; move it aside before building.');
}

async function eachLimit(items, visit) {
  let i = 0;
  // Protect file descriptor limits with thousands of images; let pending copies
  // settle before cleanup on error rather than leaving writes running in a temp dir.
  const work = Array.from({ length: Math.min(16, items.length) }, async () => {
    while (i < items.length) await visit(items[i++]);
  });
  const results = await Promise.allSettled(work);
  const failure = results.find(r => r.status === 'rejected');
  if (failure) throw failure.reason;
}

export async function build(repoRoot) {
  const docs = join(repoRoot, 'docs');
  const out = join(repoRoot, 'dist');
  if (!(await statIfPresent(docs))?.isDirectory() ||
      !(await statIfPresent(join(repoRoot, 'NOTICE.md')))?.isFile()) {
    throw new Error('Build requires the docs/ directory and original NOTICE.md.');
  }
  const tree = await inventory(docs);
  for (const name of ['index.html', 'rights.html', 'credits.html', '.nojekyll']) {
    if (!tree.files.includes(name)) throw new Error(`Missing docs/${name}`);
  }
  for (const dir of ['assets', 'lite', 'media', 'mobile']) {
    if (!tree.files.some(name => name.startsWith(dir + '/'))) {
      throw new Error(`Missing or empty docs/${dir}/; build from a full checkout.`);
    }
  }
  if ([...tree.files, ...tree.dirs].some(n => n !== '.nojekyll' && n.split('/').some(p => p.startsWith('.')))) {
    throw new Error('Unexpected hidden path in docs/; refusing to publish it.');
  }
  if ([...tree.files, ...tree.dirs].includes('NOTICE.md')) throw new Error('Unexpected docs/NOTICE.md conflicts with the root notice.');
  tree.files.push('NOTICE.md');

  const owned = await mayReplace(out);
  const tmp = await mkdtemp(join(repoRoot, '.figureatlas-build-'));
  const stage = join(tmp, 'site');
  const backup = join(tmp, 'previous');
  let preserveBackup = false;
  try {
    await mkdir(stage);
    for (const dir of tree.dirs) await mkdir(join(stage, dir));
    await eachLimit(tree.files, async name => {
      const dest = join(stage, name);
      if (name === 'NOTICE.md') {
        // The repo links through docs/; inside the site the same credit index
        // sits beside this notice. Leave all attribution and terms untouched.
        const notice = await readFile(join(repoRoot, name), 'utf8');
        await writeFile(dest, notice.replaceAll('](docs/credits.html)', '](credits.html)'));
      } else {
        await copyFile(join(docs, name), dest, constants.COPYFILE_FICLONE);
      }
      await chmod(dest, 0o644);
      await utimes(dest, epoch, epoch);
    });
    await writeFile(join(stage, marker), stamp(tree));
    await chmod(join(stage, marker), 0o644);
    await utimes(join(stage, marker), epoch, epoch);
    await eachLimit(['', ...tree.dirs], async name => {
      await chmod(join(stage, name), 0o755);
      await utimes(join(stage, name), epoch, epoch);
    });

    if (owned) await rename(out, backup);
    try { await rename(stage, out); }
    catch (error) {
      if (owned) {
        try { await rename(backup, out); }
        catch { preserveBackup = true; throw new Error(`Could not restore previous build; preserved at ${backup}`, { cause: error }); }
      }
      throw error;
    }
  } finally {
    if (!preserveBackup) await rm(tmp, { recursive: true, force: true });
  }
  return tree.files.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error('Usage: node scripts/build.mjs');
    const count = await build(root);
    console.log(`Built dist/ (${count} static files, including NOTICE.md).`);
  } catch (error) {
    console.error(`FigureAtlas build: ${error.message}`);
    process.exitCode = 1;
  }
}
