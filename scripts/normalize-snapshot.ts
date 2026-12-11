// Normalize the scraped catalog and write the gzip snapshot that ships with
// serverless/cold-start deployments.
//
// Usage:
//   npm run dev          # let the server populate .skills-cache.json
//   npm run snapshot     # normalize + compress into data/skills-snapshot.json.gz
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { normalizeCatalog } from '../server/catalog/normalizer.js';
import type { AgentSkill, SkillRepository } from '../src/types.js';

const root = process.cwd();
const cacheFile = path.join(root, '.skills-cache.json');
const outFile = path.join(root, 'data', 'skills-snapshot.json.gz');

let sourceLabel = '.skills-cache.json';
let rawCache: string;
if (fs.existsSync(cacheFile)) {
  rawCache = fs.readFileSync(cacheFile, 'utf8');
} else if (fs.existsSync(outFile)) {
  // Bootstrap from the shipped snapshot when there is no writable cache yet.
  sourceLabel = 'data/skills-snapshot.json.gz';
  rawCache = zlib.gunzipSync(fs.readFileSync(outFile)).toString('utf8');
} else {
  console.error('[snapshot] no .skills-cache.json or data/skills-snapshot.json.gz found. Run `npm run dev` once, then retry.');
  process.exit(1);
}

console.log(`[snapshot] source: ${sourceLabel}`);
const cache = JSON.parse(rawCache) as {
  repositories: SkillRepository[];
  skills: AgentSkill[];
};

const result = normalizeCatalog(cache.skills, cache.repositories, {
  allowUnlicensed: process.env.ALLOW_UNLICENSED === 'true',
  dropEmptyFallbacks: true,
  now: new Date().toISOString(),
});

const payload = JSON.stringify({ repositories: result.repositories, skills: result.skills });
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, zlib.gzipSync(payload, { level: 9 }));

console.log('[snapshot] normalized catalog');
console.log(`  in:        ${result.stats.totalIn}`);
console.log(`  out:       ${result.stats.totalOut}`);
console.log(`  duplicates ${result.stats.duplicatesRemoved}`);
console.log(`  empty      ${result.stats.emptyRemoved}`);
console.log(`  quarantine ${result.stats.quarantined}`);
console.log(`  quality    ${result.stats.avgQuality}/100`);
console.log(`  file       ${outFile} (${(fs.statSync(outFile).size / 1048576).toFixed(1)} MB gz)`);
