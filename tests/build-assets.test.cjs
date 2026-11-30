const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
execFileSync(process.execPath, ['build.mjs'], { cwd: root });
const output = path.join(root, 'dist');
const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
const files = fs.readdirSync(path.join(output, 'assets'), { recursive: true })
  .map(file => `/assets/${file.split(path.sep).join('/')}`)
  .filter(file => fs.statSync(path.join(output, file)).isFile());
const read = url => fs.readFileSync(path.join(output, url));

function resolves(url) {
  assert.match(url, /^\/assets\/.+\.[a-f0-9]{12}\.\w+$/, `not content-versioned: ${url}`);
  assert.ok(fs.existsSync(path.join(output, url)), `missing: ${url}`);
}

test('every published file is named by the hash of its own bytes', () => {
  assert.ok(files.length > 30);
  for (const file of files) {
    const hash = file.match(/\.([a-f0-9]{12})\.\w+$/)?.[1];
    assert.ok(hash, `${file} carries a content hash`);
    assert.equal(createHash('sha256').update(read(file)).digest('hex').slice(0, 12), hash, file);
  }
  // Audio is hashed from its own bytes only, so CSS/JS edits never re-download it.
  const source = fs.readFileSync(path.join(root, 'audio/walking-out-of-fog.mp3'));
  const audio = files.find(file => file.startsWith('/assets/audio/walking-out-of-fog.') && file.endsWith('.mp3'));
  assert.equal(audio, `/assets/audio/walking-out-of-fog.${createHash('sha256').update(source).digest('hex').slice(0, 12)}.mp3`);
});

test('HTML, CSS, scripts, workers and the catalog only reference versioned files', () => {
  for (const [, url] of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) resolves(url);
  for (const [, url] of html.matchAll(/content="https:\/\/demeritpunks\.com(\/[^"]+)"/g)) if (url !== '/') resolves(url);
  for (const file of files.filter(file => /\.(css|js|mjs)$/.test(file))) {
    const source = read(file).toString();
    assert.ok(!/["'(`]\/(?:inc|audio)\//.test(source), `unversioned asset in ${file}`);
    for (const [url] of source.matchAll(/\/assets\/[\w@.\-/]+\.[a-f0-9]{12}\.\w+/g)) resolves(url);
  }
  const catalog = files.find(file => file.startsWith('/assets/inc/catalog.'));
  const context = { window: {} };
  vm.runInNewContext(read(catalog).toString(), context);
  for (const album of context.window.DemeritCatalog) {
    resolves(album.cover);
    for (const track of album.tracks) { resolves(track.src); resolves(track.cues); }
  }
});

test('only referenced files ship, each once; cue JSON carries only what the browser reads', () => {
  assert.ok(!files.some(file => /\/(split-10|bastards-of-the-nation|live-at-d22)\.[a-f0-9]{12}\.jpg$/.test(file)),
    'full-size covers are not used by the page');
  const names = files.map(file => file.replace(/\.[a-f0-9]{12}(\.\w+)$/, '$1'));
  assert.equal(new Set(names).size, names.length, 'no duplicate copies');
  assert.ok(!fs.existsSync(path.join(output, 'inc')) && !fs.existsSync(path.join(output, 'audio')));
  for (const file of files.filter(file => file.startsWith('/assets/audio/') && file.endsWith('.json'))) {
    const cues = JSON.parse(read(file));
    assert.deepEqual(Object.keys(cues).sort(), ['channels', 'duration', 'encoding', 'fps', 'phrases', 'version']);
    assert.equal(cues.version, 3);
  }
  const source = fs.statSync(path.join(root, 'audio/walking-out-of-fog.json')).size;
  const shipped = read(files.find(file => /walking-out-of-fog\.[a-f0-9]{12}\.json$/.test(file))).length;
  assert.ok(shipped < source * .7, `cue JSON shrinks (${shipped} of ${source} bytes)`);
});

test('only content-versioned URLs receive immutable cache headers; album covers are small WebP', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const immutable = config.headers.filter(rule => rule.headers.some(header => header.key === 'Cache-Control' && header.value.includes('immutable')));
  assert.equal(immutable.length, 1);
  assert.equal(immutable[0].source, '/assets/:path*');
  assert.match(immutable[0].headers[0].value, /max-age=31536000/);
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'inc/catalog.js'), 'utf8'), context);
  for (const album of context.window.DemeritCatalog) {
    assert.match(album.cover, /-thumb\.webp$/);
    const bytes = fs.readFileSync(path.join(root, album.cover));
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    assert.ok(bytes.length < 10_000, `${album.id} cover stays below 10KB`);
  }
});
