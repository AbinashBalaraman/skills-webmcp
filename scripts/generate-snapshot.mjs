// DEPRECATED: use `npm run snapshot` (scripts/normalize-snapshot.ts), which
// normalizes, dedupes and license-filters the catalog before compressing.
// Generates a gzip-compressed snapshot of the scraped skill catalog.
//
// The snapshot ships with serverless deployments (Vercel) so a cold start can
// hydrate ~5,000 skills instantly from the bundle instead of re-scraping
// GitHub, which would take minutes and burn API quota.
//
// Usage: node scripts/generate-snapshot.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = process.cwd();
const cacheFile = path.join(root, '.skills-cache.json');
const dataDir = path.join(root, 'data');
const outFile = path.join(dataDir, 'skills-snapshot.json.gz');

if (!fs.existsSync(cacheFile)) {
  console.error('[snapshot] .skills-cache.json not found. Start the server once so it scrapes and saves the cache, then re-run this script.');
  process.exit(1);
}

fs.mkdirSync(dataDir, { recursive: true });
const raw = fs.readFileSync(cacheFile);
const gz = zlib.gzipSync(raw, { level: 9 });
fs.writeFileSync(outFile, gz);

console.log(`[snapshot] wrote ${outFile}`);
console.log(`[snapshot] raw ${(raw.length / 1048576).toFixed(1)}MB -> gzip ${(gz.length / 1048576).toFixed(1)}MB`);
