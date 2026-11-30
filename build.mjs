/* Static build. Starting from index.html, every referenced /inc/ or /audio/
   file is published once under /assets/ with its own content hash in the
   name (served immutable). A file that references others is rewritten first
   and hashed after, so a change propagates only up its own chain: editing
   CSS never changes an audio URL. Unreferenced files are not published. */
import { mkdir, readFile, rm, writeFile, copyFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = dirname(fileURLToPath(import.meta.url));
const output = join(root, 'dist');
const TEXT = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg']);
// A local asset path inside quotes, url(), or after the canonical origin.
const REFERENCE = /(?<=["'(`]|https:\/\/demeritpunks\.com)\/(?:inc|audio)\/[\w@.\-/]+(?:\?v=[\w.-]*)?/g;

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

// Generated files: the Vercel analytics SDK as a standalone browser module.
const generated = new Map();
const sdk = await readFile(join(root, 'node_modules/@vercel/analytics/dist/index.mjs'), 'utf8');
generated.set('/inc/vercel-analytics.mjs', sdk.replace(/^\/\/# sourceMappingURL=.*$/m, ''));
const config = process.env.VERCEL_OBSERVABILITY_CLIENT_CONFIG || '';
generated.set('/inc/analytics.js', `import { inject } from '/inc/vercel-analytics.mjs';\n` +
  `inject({ mode: 'production', framework: 'html', debug: false }, ${JSON.stringify(config)});\n`);

// The browser reads only these cue fields; the baked v3 channels, cadence and
// analysis provenance stay in the source JSON for the offline pipeline.
function trimCues(text) {
  const cues = JSON.parse(text);
  const event = ({ time, type, strength, side }) => ({ time, type, strength, side });
  return JSON.stringify({
    duration: cues.duration, beats: cues.beats, downbeats: cues.downbeats,
    accents: (cues.accents || []).map(event), details: (cues.details || []).map(event),
    phrases: (cues.phrases || []).map(({ start, end, kind, energy, entrance, context }) => ({
      start, end, kind, energy, entrance, context: context && { energy: context.energy } })),
  });
}

const published = new Map(), visiting = new Set();
async function publish(reference) {
  const path = reference.replace(/\?.*$/, '');
  if (published.has(path)) return published.get(path);
  if (visiting.has(path)) throw new Error(`Circular asset reference: ${path}`);
  visiting.add(path);
  const extension = extname(path);
  let content = generated.has(path) ? generated.get(path) : await readFile(join(root, path))
    .catch(() => { throw new Error(`Missing asset referenced in the site: ${path}`); });
  if (TEXT.has(extension)) {
    let text = content.toString();
    if (path.startsWith('/audio/') && extension === '.json') text = trimCues(text);
    content = await rewrite(text);
  }
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 12);
  const url = `/assets${path.slice(0, -extension.length)}.${hash}${extension}`;
  await mkdir(dirname(join(output, url)), { recursive: true });
  await writeFile(join(output, url), content);
  visiting.delete(path);
  published.set(path, url);
  return url;
}

async function rewrite(text) {
  const references = [...new Set(text.match(REFERENCE) || [])];
  const urls = new Map();
  for (const reference of references) urls.set(reference, await publish(reference));
  return text.replace(REFERENCE, reference => urls.get(reference));
}

const homepage = await rewrite(await readFile(join(root, 'index.html'), 'utf8'));
await writeFile(join(output, 'index.html'), homepage);
for (const file of ['robots.txt', 'sitemap.xml']) await copyFile(join(root, file), join(output, file));
console.log(`Built static site: ${published.size} content-hashed assets.`);
