const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
execFileSync(process.execPath, ['build.mjs'], { cwd: root });
const output = path.join(root, 'dist');
const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
const base = html.match(/\/assets\/[a-f0-9]{16}/)?.[0];

function localFile(url, parent = '/') {
  const pathname = new URL(url, `https://demeritpunks.com${parent}`).pathname;
  assert.ok(pathname.startsWith(`${base}/`), `unversioned dependency: ${url}`);
  assert.ok(fs.existsSync(path.join(output, pathname)), `missing dependency: ${pathname}`);
  return pathname;
}

test('production HTML and its CSS, module and player dependencies resolve inside the cached version', () => {
  assert.ok(base, 'build generates a content version');
  for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (url.startsWith('/')) localFile(url);
  }
  const versionDir = path.join(output, base);
  const files = fs.readdirSync(versionDir, { recursive: true }).filter(file => /\.(css|js|mjs)$/.test(file));
  for (const file of files) {
    const source = fs.readFileSync(path.join(versionDir, file), 'utf8');
    assert.ok(!/(?<![\w/])\/(?:inc|audio)\//.test(source), `unversioned asset in ${file}`);
    for (const [, url] of source.matchAll(/(?:url\(["']?|from\s*["'])([^"')\s]+)/g)) {
      if (url.startsWith('data:')) continue;
      localFile(url, `${base}/${file}`);
    }
    for (const [, url] of source.matchAll(/["'](\/assets\/[^"']+)["']/g)) localFile(url);
  }
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(versionDir, 'inc/catalog.js'), 'utf8'), context);
  for (const album of context.window.DemeritCatalog) {
    localFile(album.cover);
    for (const track of album.tracks) { localFile(track.src); localFile(track.cues); }
  }
});

test('only content-versioned URLs receive immutable cache headers; album changes use the small WebP covers', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const immutable = config.headers.filter(rule => rule.headers.some(header => header.key === 'Cache-Control' && header.value.includes('immutable')));
  assert.equal(immutable.length, 1);
  assert.equal(immutable[0].source, '/assets/:path*');
  assert.match(immutable[0].headers[0].value, /max-age=31536000/);
  assert.match(html, /class="album-thumb" src="[^\"]+-thumb\.webp"/);
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'inc/catalog.js'), 'utf8'), context);
  for (const album of context.window.DemeritCatalog) {
    assert.match(album.cover, /-thumb\.webp$/);
    const file = path.join(root, album.cover);
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    assert.ok(bytes.length < 10_000, `${album.id} cover stays below 10KB`);
    assert.ok(bytes.length < fs.statSync(file.replace('-thumb.webp', '.jpg')).size / 10);
  }
});
