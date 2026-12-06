import { AgentSkill, SkillTool } from '../src/types.js';
import { skillContentStore } from './skill-content-store.js';
import { auditSkillContent, shouldQuarantine } from './skill-security-auditor.js';
import { evaluateLicense } from './catalog/license-policy.js';

const GITHUB_API_BASE = 'https://api.github.com';

/**
 * Generalized GitHub scraper for agent skills.
 * Respects rate limits, checks licenses, and parses markdown/json files to extract skills.
 */
export class GitHubSkillScraper {
  private getTokenHeader(): Record<string, string> {
    const token = process.env.GITHUB_TOKEN;
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  /**
   * Fetches repository metadata and validates open-source licenses.
   */
  public async auditRepository(owner: string, repo: string): Promise<{
    isValid: boolean;
    license: string | null;
    licenseSpdx: string | null;
    licenseReason: string;
    requiresAttribution: boolean;
    stars: number;
    description: string;
    error?: string;
    defaultBranch?: string;
  }> {
    try {
      const response = await fetch(`${GITHUB_API_BASE}/repos/${owner}/${repo}`, {
        headers: {
          ...this.getTokenHeader(),
          'Accept': 'application/vnd.github.v3+json'
        }
      });

      if (response.status === 404) {
        return { isValid: false, license: null, licenseSpdx: null, licenseReason: 'Repository not found (404)', requiresAttribution: false, stars: 0, description: '', error: 'Repository not found (404)' };
      }

      if (!response.ok) {
        throw new Error(`GitHub API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      
      const spdxId = data.license?.spdx_id || null;
      const stars = data.stargazers_count || 0;
      const description = data.description || '';
      const defaultBranch = data.default_branch || 'main';

      // Strict SPDX policy: missing/unknown licenses and copyleft are rejected
      // unless ALLOW_UNLICENSED=true is set for a private catalog.
      const verdict = evaluateLicense(spdxId, {
        allowUnlicensed: process.env.ALLOW_UNLICENSED === 'true',
      });

      return {
        isValid: verdict.eligible,
        license: verdict.spdx || spdxId || 'None/Private',
        licenseSpdx: verdict.spdx,
        licenseReason: verdict.reason,
        requiresAttribution: verdict.requiresAttribution,
        stars,
        description,
        defaultBranch,
        error: verdict.eligible ? undefined : verdict.reason,
      };
    } catch (error: any) {
      return {
        isValid: false,
        license: null,
        licenseSpdx: null,
        licenseReason: error.message,
        requiresAttribution: false,
        stars: 0,
        description: '',
        error: error.message,
      };
    }
  }

  /**
   * Scrapes the repository's file tree to find and parse skills.
   */
  public async scrapeSkills(owner: string, repo: string, defaultBranch: string, repoId: string): Promise<AgentSkill[]> {
    try {
      // Get the full tree recursively
      const treeRes = await fetch(`${GITHUB_API_BASE}/repos/${owner}/${repo}/git/trees/${defaultBranch}?recursive=1`, {
        headers: { ...this.getTokenHeader(), 'Accept': 'application/vnd.github.v3+json' }
      });

      if (!treeRes.ok) return [];

      const treeData = await treeRes.json();
      const files: any[] = treeData.tree || [];

      const skills: AgentSkill[] = [];
      const skillPaths = files.filter(f => {
        if (f.type !== 'blob') return false;
        const p = f.path.toLowerCase();
        // Match SKILL.md at any depth: SKILL.md, skills/foo/SKILL.md, .agents/skills/foo/SKILL.md, etc.
        if (p.endsWith('skill.md')) return true;
        if (p.endsWith('manifest.json')) return true;
        if (p.includes('skills/') && p.endsWith('.md')) return true;
        return false;
      });

      // Fetch ALL SKILL.md files — use raw.githubusercontent.com (no API rate limit) with concurrency control.
      const pathsToProcess = skillPaths;

      // Batch fetch with concurrency limit to avoid overwhelming the network
      const CONCURRENCY = 10;
      for (let i = 0; i < pathsToProcess.length; i += CONCURRENCY) {
        const batch = pathsToProcess.slice(i, i + CONCURRENCY);
        const results = await Promise.all(batch.map(async (file) => {
          try {
            // Use raw.githubusercontent.com — does NOT count against GitHub API rate limit (5000/hr)
            const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/${file.path}`;
            const contentRes = await fetch(rawUrl, {
              headers: { 'User-Agent': 'SkillsWebMcp/1.0' }
            });
            if (contentRes.ok) {
              const rawContent = await contentRes.text();
              // Security audit BEFORE the content can enter the registry.
              const audit = auditSkillContent(rawContent);
              if (shouldQuarantine(audit)) {
                const cats = audit.hits.map(h => h.category).join(', ');
                console.warn(`[security] QUARANTINED ${owner}/${repo}/${file.path} — ${audit.severity} risk ${audit.score}/100: ${cats}`);
                return null;
              }
              const parsed = this.parseSkillContent(rawContent, file.path, `${owner}/${repo}`, repoId);
              if (parsed) {
                parsed.audit = {
                  flagged: audit.flagged,
                  severity: audit.severity,
                  score: audit.score,
                  hits: audit.hits,
                  auditedAt: new Date().toISOString(),
                };
                return parsed;
              }
            }
          } catch {}
          return null;
        }));
        for (const parsed of results) {
          if (parsed) skills.push(parsed);
        }
        // Small delay between batches to be polite
        if (i + CONCURRENCY < pathsToProcess.length) {
          await new Promise(r => setTimeout(r, 100));
        }
      }

      // Fallback: repo has no SKILL.md — create a minimal placeholder so the repo still appears.
      // Marked clearly as fallback; real SKILL.md repos will have proper instruction files.
      if (skills.length === 0) {
        skills.push({
          id: `${repoId}-general`,
          repoId: repoId,
          repoName: `${owner}/${repo}`,
          name: `${repo} (No SKILL.md found)`,
          description: `No SKILL.md found in ${owner}/${repo}. Add a SKILL.md file (e.g., skills/my-skill/SKILL.md or .agents/skills/my-skill/SKILL.md) to expose instruction files.`,
          category: 'GitHub Community Agent',
          tags: ['github', 'scraped', 'fallback', 'no-skill-md'],
          isPinnedDirectTool: false,
          version: '1.0',
          pathInRepo: '/',
          readmeContent: `# ${repo}\n\nNo SKILL.md found in this repository. To make this repo usable via SkillsWebMcp, add a SKILL.md file following the pattern in https://github.com/webmachinelearning/webmcp or the unlazy SKILL.md format.\n\nRepo: https://github.com/${owner}/${repo}`,
          frontmatter: { name: repo, fallback: true },
          compatibility: ['claude', 'gemini', 'ollama'],
          tools: [
            {
              name: `${repo.replace(/[^a-zA-Z0-9]/g, '_')}_instructions`,
              description: `Instructions for using ${repo} — no SKILL.md found, see readmeContent for guidance`,
              parameters: { type: 'object', properties: { instruction: { type: 'string', description: 'What you want to do with this repo' } }, required: ['instruction'] }
            }
          ]
        });
      }

      return skills;
    } catch (error) {
      console.error(`Failed to scrape skills for ${owner}/${repo}:`, error);
      return [];
    }
  }

  /**
   * Incremental scrape using the on-disk content store.
   *
   * 1. Fetch the repo git tree (ONE API call) to get each file's blob SHA.
   * 2. For every SKILL.md, compare its SHA against the stored copy.
   *    - SHA unchanged  -> parse straight from the persisted local file (no download).
   *    - SHA changed / new -> download from raw.githubusercontent.com and persist.
   * 3. Remove locally stored files that no longer exist upstream.
   *
   * Returns { skills, fetched, reused, removed } so callers can log the delta.
   */
  public async scrapeSkillsIncremental(owner: string, repo: string, defaultBranch: string, repoId: string): Promise<{
    skills: AgentSkill[];
    fetched: number;
    reused: number;
    removed: number;
  }> {
    const skills: AgentSkill[] = [];
    let fetched = 0;
    let reused = 0;
    let removed = 0;

    try {
      const treeRes = await fetch(`${GITHUB_API_BASE}/repos/${owner}/${repo}/git/trees/${defaultBranch}?recursive=1`, {
        headers: { ...this.getTokenHeader(), 'Accept': 'application/vnd.github.v3+json' }
      });

      if (!treeRes.ok) {
        // Tree fetch failed — fall back to a full scrape so we don't lose data.
        const full = await this.scrapeSkills(owner, repo, defaultBranch, repoId);
        return { skills: full, fetched: full.length, reused: 0, removed: 0 };
      }

      const treeData = await treeRes.json();
      const files: any[] = treeData.tree || [];

      const skillPaths = files.filter(f => {
        if (f.type !== 'blob') return false;
        const p = f.path.toLowerCase();
        if (p.endsWith('skill.md')) return true;
        if (p.endsWith('manifest.json')) return true;
        if (p.includes('skills/') && p.endsWith('.md')) return true;
        return false;
      });

      // Detect deletions: stored paths no longer present upstream.
      const upstreamPaths = new Set(skillPaths.map(f => f.path));
      for (const stored of skillContentStore.listRepoPaths(repoId)) {
        if (!upstreamPaths.has(stored.pathInRepo)) {
          skillContentStore.remove(repoId, stored.pathInRepo);
          removed++;
        }
      }

      const CONCURRENCY = 10;
      for (let i = 0; i < skillPaths.length; i += CONCURRENCY) {
        const batch = skillPaths.slice(i, i + CONCURRENCY);
        const results = await Promise.all(batch.map(async (file) => {
          try {
            const storedSha = skillContentStore.getStoredSha(repoId, file.path);
            // Unchanged -> reuse persisted content, no network download.
            if (storedSha && storedSha === file.sha) {
              // Quarantined files stay excluded without re-auditing.
              if (skillContentStore.isQuarantined(repoId, file.path)) return null;
              const local = skillContentStore.read(repoId, file.path);
              if (local !== null) {
                reused++;
                return this.parseSkillContent(local, file.path, `${owner}/${repo}`, repoId);
              }
            }
            // New or changed -> download, audit, then persist.
            const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${defaultBranch}/${file.path}`;
            const contentRes = await fetch(rawUrl, { headers: { 'User-Agent': 'SkillsWebMcp/1.0' } });
            if (contentRes.ok) {
              const rawContent = await contentRes.text();
              // Security audit BEFORE persisting/serving. Flagged files are stored
              // with a quarantine marker so unchanged SHAs skip re-audit next sync.
              const audit = auditSkillContent(rawContent);
              if (shouldQuarantine(audit)) {
                const cats = audit.hits.map(h => h.category).join(', ');
                skillContentStore.write(repoId, file.path, file.sha, rawContent, { reason: `${audit.severity}:${cats}` });
                console.warn(`[security] QUARANTINED ${owner}/${repo}/${file.path} — ${audit.severity} risk ${audit.score}/100: ${cats}`);
                return null;
              }
              skillContentStore.write(repoId, file.path, file.sha, rawContent);
              fetched++;
              const parsed = this.parseSkillContent(rawContent, file.path, `${owner}/${repo}`, repoId);
              if (parsed) {
                parsed.audit = {
                  flagged: audit.flagged,
                  severity: audit.severity,
                  score: audit.score,
                  hits: audit.hits,
                  auditedAt: new Date().toISOString(),
                };
              }
              return parsed;
            }
          } catch {}
          return null;
        }));
        for (const parsed of results) {
          if (parsed) skills.push(parsed);
        }
        if (i + CONCURRENCY < skillPaths.length) {
          await new Promise(r => setTimeout(r, 100));
        }
      }

      skillContentStore.flush();

      // Fallback placeholder if the repo has no skill files at all.
      if (skills.length === 0) {
        const fallback = await this.scrapeSkills(owner, repo, defaultBranch, repoId);
        return { skills: fallback, fetched, reused, removed };
      }

      return { skills, fetched, reused, removed };
    } catch (error) {
      console.error(`Failed incremental scrape for ${owner}/${repo}:`, error);
      return { skills, fetched, reused, removed };
    }
  }

  private parseSkillContent(content: string, path: string, repoName: string, repoId: string): AgentSkill | null {
    // Parse YAML frontmatter if present (---\nkey: value\n---)
    let frontmatter: Record<string, any> = {};
    let body = content;
    const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
    if (fmMatch) {
      try {
        const yaml = require('yaml');
        frontmatter = yaml.parse(fmMatch[1]) || {};
        body = fmMatch[2];
      } catch {}
      // Fallback: simple key: value parse if yaml not available
      if (!frontmatter || Object.keys(frontmatter).length === 0) {
        for (const line of fmMatch[1].split('\n')) {
          const m = line.match(/^(\w+):\s*(.+)$/);
          if (m) frontmatter[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
        }
      }
    }

    let name = frontmatter.name || path.split('/').pop()?.replace('.md', '').replace('.json', '') || 'Unknown Skill';
    const h1Match = body.match(/^#\s+(.+)$/m);
    if (!frontmatter.name && h1Match) name = h1Match[1].trim();

    // Description: frontmatter.description > first meaningful paragraph > first 200 chars of body
    let description = frontmatter.description || '';
    if (!description) {
      // Find first paragraph that's not a heading, blockquote, or code fence
      const lines = body.split('\n');
      let inCodeBlock = false;
      for (const line of lines) {
        const t = line.trim();
        if (t.startsWith('```')) { inCodeBlock = !inCodeBlock; continue; }
        if (inCodeBlock || !t || t.startsWith('#') || t.startsWith('>') || t.startsWith('-') || t.startsWith('*') || t.startsWith('|')) continue;
        if (t.length > 20) { description = t; break; }
      }
    }
    if (!description) description = body.replace(/[#*`>\-\|]/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 200);
    if (!description) description = `SKILL.md from ${repoName} — ${path}`;

    // Category from frontmatter or path
    const category = frontmatter.category || frontmatter.tags?.[0] || path.split('/')[0] || 'Agent Skills';

    // Tags from frontmatter + path-derived
    const tags: string[] = [];
    if (Array.isArray(frontmatter.tags)) tags.push(...frontmatter.tags);
    else if (typeof frontmatter.tags === 'string') tags.push(...frontmatter.tags.split(',').map((t: string) => t.trim()));
    // Add path segments as tags for searchability
    for (const seg of path.toLowerCase().split('/')) {
      const clean = seg.replace(/\.md$/, '').replace(/[-_]/g, ' ').trim();
      if (clean && clean !== 'skills' && clean !== 'skill.md' && !tags.includes(clean)) tags.push(clean);
    }
    if (tags.length === 0) tags.push('scraped');

    const tools: SkillTool[] = [];
    const toolMatches = content.matchAll(/"name":\s*"([^"]+)"/g);
    for (const match of toolMatches) {
      if (!tools.find(t => t.name === match[1])) {
        tools.push({
          name: match[1],
          description: `Tool extracted from ${name}`,
          parameters: { type: 'object', properties: {} }
        });
      }
    }
    if (tools.length === 0) {
      tools.push({
        name: `${name.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase()}_default_tool`,
        description: `Execute main functionality of ${name}`,
        parameters: { type: 'object', properties: { input: { type: 'string' } } }
      });
    }

    // Preview: first 300 chars of body for search results (so agent can compare without loading full SKILL.md)
    const preview = body.replace(/[#*`>\-\|]/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 300);

    return {
      id: `${repoId}-${Buffer.from(path).toString('base64url')}`,
      repoId,
      repoName,
      name,
      description: description.substring(0, 300),
      category,
      tags: tags.slice(0, 10),
      isPinnedDirectTool: false,
      version: frontmatter.version || '1.0',
      pathInRepo: path,
      readmeContent: content,
      frontmatter: { ...frontmatter, preview },
      compatibility: ['claude', 'gemini', 'ollama'],
      tools
    };
  }
}

export const githubScraper = new GitHubSkillScraper();
