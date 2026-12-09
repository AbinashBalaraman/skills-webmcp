import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ALLOWED_LICENSES, filterCatalog, hasAllowedLicense } from '../server/catalog-policy.mjs';
import { SkillsRegistry } from '../server/skills-registry.ts';
import { githubScraper } from '../server/github-scraper.ts';

const repo = (id, license, eligible = true) => ({
  id, owner: 'fixture', repo: id, name: id, license, isEligibleOpenSource: eligible,
  status: 'synced', skillCount: 99,
});
const skill = (id, repoId) => ({
  id, repoId, name: id, tools: [], tags: [], category: 'fixture', isPinnedDirectTool: false,
});
const fixture = () => ({
  repositories: [repo('open', 'MIT'), repo('unknown', 'NOASSERTION'), repo('revoked', 'MIT', false)],
  skills: [skill('a', 'open'), skill('b', 'unknown'), skill('c', 'missing'), skill('d', 'revoked')],
});
const tmp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-webmcp-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('allows only exact, supported SPDX identifiers', () => {
  for (const license of ALLOWED_LICENSES) assert.equal(hasAllowedLicense(license), true);
  for (const value of [null, undefined, '', 'None/Private', 'NOASSERTION', 'GPL-3.0-only', 'mit', ['MIT']]) {
    assert.equal(hasAllowedLicense(value), false);
  }
});

test('old snapshots: excludes unapproved/unverified/orphan records and recounts without mutating input', () => {
  const input = fixture();
  const catalog = filterCatalog(input);
  assert.deepEqual(catalog.skills.map(s => s.id), ['a']);
  assert.deepEqual(catalog.repositories.map(r => r.skillCount), [1, 0, 0]);
  assert.equal(catalog.repositories[1].isEligibleOpenSource, false);
  assert.equal(input.repositories[1].skillCount, 99);
  assert.deepEqual(filterCatalog(catalog), catalog);
});

test('rejects ambiguous IDs and malformed inventory before changing the registry', () => {
  const registry = new SkillsRegistry();
  registry.loadFromCache(fixture());
  for (const bad of [{}, {repositories: [], skills: {}},
    {repositories: [repo('dup','MIT'), repo('dup','ISC')], skills: []},
    {repositories: [repo('open','MIT')], skills: [skill('dup','open'),skill('dup','open')]}]) {
    assert.throws(() => registry.loadFromCache(bad));
    assert.deepEqual(registry.getSkills().map(s => s.id), ['a']);
  }
});

test('license revocation drops old skills and prevents later upserts; reload replaces prior state', () => {
  const registry = new SkillsRegistry();
  registry.loadFromCache(fixture());
  assert.equal(registry.toggleSkillPin('a', true), true);
  registry.updateRepository(repo('open','NOASSERTION'));
  assert.equal(registry.getSkillById('a'), undefined);
  registry.upsertSkill(skill('back','open'));
  assert.deepEqual(registry.getSkills(), []);
  registry.loadFromCache(fixture());
  assert.equal(registry.getSkills().length, 1);
  registry.loadFromCache({ repositories: [], skills: [] });
  assert.equal(registry.getSkills().length, 0);
});

test('background and on-demand import agree; missing/unknown licenses never trigger a tree fetch', async t => {
  let spdx = null; let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests++;
    assert.equal(url, 'https://api.github.com/repos/fixture/example');
    return Response.json({ name: 'example', license: spdx && {spdx_id: spdx} });
  });
  const registry = new SkillsRegistry();
  const existing = 'custom-fixture-example';
  registry.loadFromCache({ repositories: [repo(existing,'MIT')], skills: [skill('old',existing)] });
  for (spdx of [null, 'NOASSERTION', 'GPL-3.0-only']) {
    assert.equal((await githubScraper.auditRepository('fixture','example')).isValid, false);
    assert.equal((await registry.fetchAndParseGitHubRepo('fixture','example')).success, false);
  }
  assert.equal(requests, 6);
  assert.equal(registry.getSkills().length, 0);
  spdx = 'MIT';
  assert.equal((await githubScraper.auditRepository('fixture','example')).isValid, true);
});

test('transient metadata failures are distinguished from removed repositories', async t => {
  let status = 503;
  t.mock.method(globalThis, 'fetch', async () => new Response(null, {status}));
  assert.equal((await githubScraper.auditRepository('fixture','example')).temporarilyUnavailable, true);
  status = 404;
  const absent = await githubScraper.auditRepository('fixture','example');
  assert.equal(absent.isValid, false);
  assert.notEqual(absent.temporarilyUnavailable, true);
});

test('snapshot writer removes denied content before compressing', t => {
  const dir = tmp(t);
  writeFileSync(join(dir,'.skills-cache.json'), JSON.stringify(fixture()));
  const script = fileURLToPath(new URL('../scripts/generate-snapshot.mjs', import.meta.url));
  const run = spawnSync(process.execPath,[script], {cwd: dir, encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const result = JSON.parse(gunzipSync(readFileSync(join(dir,'data/skills-snapshot.json.gz'))));
  assert.deepEqual(result, filterCatalog(fixture()));
});

test('checked-in gzip hydrates without fetching or opening any skill', () => {
  const snapshot = JSON.parse(gunzipSync(readFileSync(new URL('../data/skills-snapshot.json.gz', import.meta.url))));
  const registry = new SkillsRegistry();
  const count = registry.loadFromCache(snapshot);
  assert.ok(count > 0);
  const repos = new Map(registry.getRepositories().map(r => [r.id,r]));
  assert.equal(registry.getRepositories().reduce((n,r) => n+r.skillCount,0),count);
  for (const s of registry.getSkills()) assert.ok(hasAllowedLicense(repos.get(s.repoId).license));
});
