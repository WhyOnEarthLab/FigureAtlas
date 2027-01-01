// Offline checks for the published static gallery. Run against docs/ or a build.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const mount = new URL('https://example.invalid/FigureAtlas/');
const hash = (algorithm, bytes) => createHash(algorithm).update(bytes).digest('base64');

function inventory(root, dir = '') {
  const files = [];
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const name = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...inventory(root, name));
    else if (entry.isFile()) files.push(name);
    else throw new Error(`Not a regular site file: ${name}`);
  }
  return files;
}

// Inspect start tags in the generated HTML, skipping comments and raw-text
// contents (e.g. a string containing '<img>' is not a hyperlink).
function* tags(html) {
  const starts = /<!--[\s\S]*?-->|<([a-z][\w:-]*)((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi;
  for (let m; (m = starts.exec(html));) {
    if (!m[1]) continue;
    const tag = m[1].toLowerCase(), attrs = Object.create(null);
    for (const a of m[2].matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      attrs[a[1].toLowerCase()] = (a[2] ?? a[3] ?? a[4] ?? '').replaceAll('&amp;', '&');
    }
    let body = '';
    if (tag === 'script' || tag === 'style') {
      const close = new RegExp(`</${tag}\\s*>`, 'ig');
      close.lastIndex = starts.lastIndex;
      const end = close.exec(html);
      if (!end) throw new Error(`Unclosed <${tag}>`);
      body = html.slice(starts.lastIndex, end.index);
      starts.lastIndex = close.lastIndex;
    }
    yield { tag, attrs, body };
  }
}

export function checkSite(root) {
  const files = new Set(inventory(root));
  const required = ['.nojekyll', 'index.html', 'credits.html', 'rights.html', 'lite/01.html'];
  const problems = new Set(), pages = new Map(), anchors = [], digestCache = new Map();
  const credits = new Set(), gallery = new Set();
  const issue = (page, msg) => problems.add(`${page}: ${msg}`);
  for (const file of required) if (!files.has(file)) issue(file, 'missing required file');

  function reference(page, value) {
    if (!value || /^(data:|blob:|mailto:|tel:)/i.test(value)) return;
    const url = new URL(value, new URL(page, mount));
    if (url.origin !== mount.origin) return; // Do not request external DOIs, etc.
    if (!url.pathname.startsWith(mount.pathname)) { issue(page, `outside project site: ${value}`); return; }
    let target = decodeURIComponent(url.pathname.slice(mount.pathname.length));
    if (!target || target.endsWith('/')) target += 'index.html';
    if (!files.has(target)) issue(page, `missing ${target}`);
    if (url.hash && target.endsWith('.html')) anchors.push([page, target, decodeURIComponent(url.hash.slice(1))]);
    return target;
  }

  function cssRefs(file, css) {
    for (const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]+))\s*\)/gi)) {
      reference(file, (m[1] ?? m[2] ?? m[3]).trim());
    }
  }

  for (const file of files) {
    if (file.endsWith('.css')) cssRefs(file, readFileSync(path.join(root, file), 'utf8'));
    if (!file.endsWith('.html')) continue;
    const ids = new Set(), inline = [];
    let scriptPolicy = '';
    const html = readFileSync(path.join(root, file), 'utf8').replace(/\r\n?/g, '\n');
    for (const { tag, attrs, body } of tags(html)) {
      if (attrs.id) {
        if (ids.has(attrs.id)) issue(file, `duplicate id ${attrs.id}`);
        ids.add(attrs.id);
        const register = tag !== 'article' ? null : file === 'credits.html' ? credits : file.startsWith('lite/') ? gallery : null;
        if (register) {
          if (register.has(attrs.id)) issue(file, `duplicate figure ${attrs.id}`);
          register.add(attrs.id);
        }
      }
      if (tag === 'meta' && attrs['http-equiv']?.toLowerCase() === 'content-security-policy') {
        scriptPolicy = attrs.content.split(';').map(x => x.trim()).find(x => x.startsWith('script-src ')) || '';
      }
      if (tag === 'style') cssRefs(file, body);
      if (tag === 'script' && !attrs.src && body.trim() && (!attrs.type || /javascript|module/i.test(attrs.type))) inline.push(body);
      const src = reference(file, attrs.src);
      const href = reference(file, attrs.href);
      if (attrs.srcset && !attrs.srcset.includes('data:')) {
        for (const candidate of attrs.srcset.split(',')) reference(file, candidate.trim().split(/\s+/)[0]);
      }

      // Local executable assets and styles are content-pinned in these pages.
      if ((tag === 'script' && src) || (tag === 'link' && href && attrs.rel === 'stylesheet')) {
        const asset = src || href;
        if (!files.has(asset)) continue;
        const expected = attrs.integrity?.match(/^sha(256|384|512)-([\w+/]+=*)$/);
        if (!expected) { issue(file, `missing or invalid integrity for ${asset}`); continue; }
        const algorithm = 'sha' + expected[1], key = algorithm + ':' + asset;
        if (!digestCache.has(key)) digestCache.set(key, hash(algorithm, readFileSync(path.join(root, asset))));
        if (digestCache.get(key) !== expected[2]) issue(file, `integrity mismatch for ${asset}`);
      }
    }
    if (!scriptPolicy) issue(file, 'missing script-src policy');
    for (const text of inline) {
      if (![256, 384, 512].some(n => scriptPolicy.split(/\s+/).includes(`'sha${n}-${hash('sha' + n, text)}'`))) {
        issue(file, 'inline script is missing its matching CSP hash');
      }
    }
    pages.set(file, ids);
  }

  for (const [from, to, id] of anchors) {
    // The interactive gallery resolves a figure hash dynamically; the others are static IDs.
    if (!pages.get(to)?.has(id) && !(to === 'index.html' && credits.has(id))) issue(from, `unknown anchor ${to}#${id}`);
  }
  if (credits.size === 0) issue('credits.html', 'empty figure register');
  const originals = [...files].filter(f => /^media\/[^/]+\.(png|jpe?g|webp|gif)$/i.test(f));
  const originalIds = new Set(originals.map(f => path.posix.parse(f).name));
  const mobileIds = new Set();
  for (const file of files) {
    if (!file.startsWith('mobile/')) continue;
    const name = /^mobile\/([^/]+)\.([a-f0-9]{12})\.webp$/.exec(file);
    if (!name) { issue(file, 'invalid mobile preview filename'); continue; }
    if (mobileIds.has(name[1])) issue(file, 'duplicate mobile preview');
    mobileIds.add(name[1]);
    const digest = createHash('sha256').update(readFileSync(path.join(root, file))).digest('hex');
    if (!digest.startsWith(name[2])) issue(file, 'mobile preview filename does not match its bytes');
  }
  for (const id of new Set([...credits, ...gallery, ...originalIds, ...mobileIds])) {
    if (!mobileIds.has(id)) issue(id, 'missing mobile preview');
    if (!credits.has(id) || !gallery.has(id) || !originalIds.has(id)) issue(id, 'credits, lite gallery and original media disagree');
    if (!files.has('media/thumb/' + id + '.jpg')) issue(id, 'missing gallery thumbnail');
  }
  if (problems.size) throw new Error([...problems].slice(0, 24).join('\n') + (problems.size > 24 ? `\n… ${problems.size - 24} more` : ''));
  return { pages: pages.size, figures: credits.size, files: files.size };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const dir = process.argv[2] || 'docs';
    const { pages, figures, files } = checkSite(dir);
    console.log(`${dir}: ${pages} HTML pages, ${figures} figure records, ${files} files checked`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
