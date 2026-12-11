#!/usr/bin/env node
/**
 * Small operational CLI for SkillsWebMCP.
 *
 *   skills-webmcp serve           start the built server (dist/server.cjs)
 *   skills-webmcp doctor          check a running instance end-to-end
 *   skills-webmcp search <query>  search the catalog
 *   skills-webmcp skill <id>      print a SKILL.md
 *   skills-webmcp configs         print MCP client snippets
 *   skills-webmcp stats           catalog distribution
 *
 * No dependencies. Set APP_URL (or PORT) to target a non-default instance.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
const args = process.argv.slice(2);
const command = args[0] || 'help';

function usage() {
  console.log(`skills-webmcp <command>

Commands:
  serve              Start the built server (npm run build first)
  doctor             Check health, readiness, catalog and MCP tools
  search <query>     Search skills (default limit 8)
  skill <id>         Print the SKILL.md for a skill id
  configs            Print MCP client configuration snippets
  stats              Print catalog distribution

Environment:
  APP_URL            Server URL (default ${base})
  PORT               Used when APP_URL is unset
  ADMIN_TOKEN        Only needed for mutating API calls
`);
}

async function get(pathname, accept = 'application/json') {
  const response = await fetch(`${base}${pathname}`, {
    headers: { Accept: accept },
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
  return accept === 'application/json' ? JSON.parse(text) : text;
}

async function serve() {
  const entry = path.join(root, 'dist', 'server.cjs');
  if (!existsSync(entry)) {
    console.error('dist/server.cjs not found. Run `npm run build` first.');
    process.exit(1);
  }
  const child = spawn(process.execPath, [entry], { stdio: 'inherit', env: process.env });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => child.kill(signal));
  }
  child.on('exit', (code) => process.exit(code ?? 0));
}

async function doctor() {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });
  try {
    const health = await get('/api/health');
    add('health', health.status === 'ok', `${health.service} v${health.version}`);
    const ready = await get('/api/ready');
    add('catalog', ready.status === 'ready', `${ready.counts.skills} skills / ${ready.counts.repositories} repos`);
    const stats = await get('/api/catalog/stats');
    add('stats', (stats.totalSkills || 0) > 0, `${Object.keys(stats.byCategory || {}).length} categories`);
    const tools = await get('/api/mcp/tools');
    add('mcp-tools', Array.isArray(tools.tools) && tools.tools.length > 0, `${tools.tools.length} tools`);
    const web = await get('/api/webmcp/tools');
    add('webmcp-tools', Array.isArray(web.tools) && web.tools.length > 0, `${web.tools.length} tools`);
  } catch (error) {
    add('connection', false, error.message);
  }
  for (const check of checks) {
    console.log(`${check.ok ? '✓' : '✗'} ${check.name.padEnd(14)} ${check.detail}`);
  }
  const failed = checks.filter((check) => !check.ok);
  if (failed.length > 0) {
    console.log(`\n${failed.length} check(s) failed. Is the server running at ${base}?`);
    process.exit(2);
  }
  console.log('\nAll checks passed.');
}

async function search(query) {
  if (!query) {
    console.error('Usage: skills-webmcp search <query> [limit]');
    process.exit(1);
  }
  const limit = Number(args[2]) || 8;
  const data = await get(`/api/skills?search=${encodeURIComponent(query)}&limit=${limit}`);
  if (!data.skills?.length) {
    console.log(`No skills matched "${query}".`);
    return;
  }
  for (const skill of data.skills) {
    console.log(`${skill.id}\n  ${skill.name} — ${skill.repoName} [${skill.category}]`);
    console.log(`  ${(skill.description || '').slice(0, 160)}`);
  }
  console.log(`\n${data.skills.length} of ${data.total} match(es).`);
}

async function skill(id) {
  if (!id) {
    console.error('Usage: skills-webmcp skill <id>');
    process.exit(1);
  }
  const markdown = await get(`/api/skills/${encodeURIComponent(id)}/raw`, 'text/markdown');
  process.stdout.write(markdown);
  if (!markdown.endsWith('\n')) process.stdout.write('\n');
}

async function configs() {
  console.log(JSON.stringify(await get('/api/mcp/configs'), null, 2));
}

async function stats() {
  const data = await get('/api/catalog/stats');
  console.log(JSON.stringify(data, null, 2));
}

const commands = { serve, doctor, search: () => search(args[1]), skill: () => skill(args[1]), configs, stats, help: usage };
const run = commands[command];
if (!run) {
  console.error(`Unknown command: ${command}\n`);
  usage();
  process.exit(1);
}
await run().catch((error) => {
  console.error(`error: ${error.message}`);
  process.exit(1);
});
