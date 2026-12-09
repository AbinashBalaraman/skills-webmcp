// Generates a gzip-compressed snapshot of the scraped skill catalog.
//
// The snapshot ships with serverless deployments (Vercel) so a cold start can
// hydrate ~5,000 skills instantly from the bundle instead of re-scraping
// GitHub, which would take minutes and burn API quota.
//
// Usage: node scripts/generate-snapshot.mjs
import fs from 'node:fs';
import { filterCatalog } from '../server/catalog-policy.mjs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = process.cwd();
const cacheFile = path.join(root, '.skills-cache.json');
const dataDir = path.join(root, 'data');
const outFile = path.join(dataDir, 'skills-snapshot.json.gz');

const mode = process.argv[2];
if (mode && mode !== '--filter-bundled') throw new Error('Expected no option or --filter-bundled');
if (!mode && !fs.existsSync(cacheFile)) {
  console.error('[snapshot] .skills-cache.json not found. Start the server once so it scrapes and saves the cache, then re-run this script.');
  process.exit(1);
}

fs.mkdirSync(dataDir, { recursive: true });
const source = JSON.parse(mode
  ? zlib.gunzipSync(fs.readFileSync(outFile)).toString('utf8')
  : fs.readFileSync(cacheFile, 'utf8'));
const catalog = filterCatalog(source);
const raw = Buffer.from(JSON.stringify(catalog));
console.log(`[snapshot] ${catalog.skills.length} records retained; ${source.skills.length - catalog.skills.length} withheld by catalog policy.`);
const gz = zlib.gzipSync(raw, { level: 9 });
const staged = outFile + '.' + process.pid + '.tmp';
try {
  fs.writeFileSync(staged, gz, {flag:'wx'});
  fs.renameSync(staged, outFile);
} finally {
  fs.rmSync(staged, {force:true});
}

console.log(`[snapshot] wrote ${outFile}`);
console.log(`[snapshot] raw ${(raw.length / 1048576).toFixed(1)}MB -> gzip ${(gz.length / 1048576).toFixed(1)}MB`);
