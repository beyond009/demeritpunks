import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = dirname(fileURLToPath(import.meta.url));
const output = join(root, 'dist');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const asset of ['index.html', 'robots.txt', 'sitemap.xml', 'inc', 'audio']) {
  await cp(join(root, asset), join(output, asset), { recursive: true });
}

// Social crawlers read the response HTML without running JavaScript. Keep all
// cards static and use the image's content hash when platforms cache artwork.
const socialImage = await readFile(join(root, 'inc/social-card.jpg'));
const socialImageName = `social-card-${createHash('sha256').update(socialImage).digest('hex').slice(0, 12)}.jpg`;
await writeFile(join(output, 'inc', socialImageName), socialImage);
const homepage = (await readFile(join(root, 'index.html'), 'utf8'))
  .replaceAll('/inc/social-card.jpg', `/inc/${socialImageName}`);
await writeFile(join(output, 'index.html'), homepage);

// The SDK is a standalone browser module; the rest of the site stays static.
const sdk = await readFile(join(root, 'node_modules/@vercel/analytics/dist/index.mjs'), 'utf8');
await writeFile(join(output, 'inc/vercel-analytics.mjs'), sdk.replace(/^\/\/# sourceMappingURL=.*$/m, ''));

// Vercel provides the public intake paths at build time.
const config = process.env.VERCEL_OBSERVABILITY_CLIENT_CONFIG || '';
const entry = `import { inject } from './vercel-analytics.mjs';\n` +
  `inject({ mode: 'production', framework: 'html', debug: false }, ${JSON.stringify(config)});\n`;
await writeFile(join(output, 'inc/analytics.js'), entry);

// Version the complete resource graph, including CSS-relative images/fonts and
// module imports. Every byte change gets a new URL before immutable caching.
async function filesIn(directory) {
  const entries = await readdir(join(output, directory), { withFileTypes: true });
  const files = await Promise.all(entries.map(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesIn(path) : [path];
  }));
  return files.flat().sort();
}
const assets = [...await filesIn('inc'), ...await filesIn('audio')].sort();
const hash = createHash('sha256').update('demerit-assets-v1\0');
for (const path of assets) {
  hash.update(path).update('\0').update(await readFile(join(output, path))).update('\0');
}
const assetBase = `/assets/${hash.digest('hex').slice(0, 16)}`;
const versionReferences = text => text.replaceAll('/inc/', `${assetBase}/inc/`)
  .replaceAll('/audio/', `${assetBase}/audio/`);
await mkdir(join(output, assetBase), { recursive: true });
// Keep the original URLs available for existing links and cached older pages.
for (const directory of ['inc', 'audio']) {
  await cp(join(output, directory), join(output, assetBase, directory), { recursive: true });
}
for (const path of assets.filter(path => /\.(js|mjs|css)$/.test(path))) {
  const source = await readFile(join(output, path), 'utf8');
  await writeFile(join(output, assetBase, path), versionReferences(source));
}
await writeFile(join(output, 'index.html'), versionReferences(await readFile(join(output, 'index.html'), 'utf8')));
console.log(`Built static site with immutable resources at ${assetBase}.`);
