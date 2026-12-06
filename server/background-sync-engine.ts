import { SkillsRegistry } from './skills-registry.js';
import { SyncEngineStatus, SkillRepository } from '../src/types.js';
import { githubScraper } from './github-scraper.js';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const CACHE_FILE = path.join(process.cwd(), '.skills-cache.json');
const CACHE_MAX_AGE_MS = 20 * 60 * 60 * 1000; // 20 hours — refresh via daily sync

// Bundled gzip snapshot of the catalog. On serverless cold starts (Vercel) the
// writable cache is empty and a live GitHub re-scrape would take minutes, so we
// hydrate instantly from this snapshot instead. Shipped via vercel.json includeFiles.
// process.cwd() is the project root locally and /var/task on Vercel.
const SNAPSHOT_CANDIDATES = [
  path.join(process.cwd(), 'data', 'skills-snapshot.json.gz'),
  '/var/task/data/skills-snapshot.json.gz'
];

export class BackgroundSyncEngine {
  private static instance: BackgroundSyncEngine;
  private registry: SkillsRegistry;
  private timer: NodeJS.Timeout | null = null;
  private isRunning: boolean = false;
  private lastRunAt: string | null = null;
  private nextScheduledRunAt: string | null = null;
  private intervalMs: number = Math.max(1, Number(process.env.SYNC_INTERVAL_HOURS) || 24) * 60 * 60 * 1000;
  private auditLogs: SyncEngineStatus['recentAuditLogs'] = [];
  private cacheFresh: boolean = false;

  private constructor(registry: SkillsRegistry) {
    this.registry = registry;
    this.tryLoadCache();
    this.startScheduledSync();
  }

  // Load previously scraped skills from disk so restarts don't re-scrape 2850 files.
  // Falls back to the bundled gzip snapshot (serverless cold starts).
  private tryLoadCache(): void {
    try {
      if (fs.existsSync(CACHE_FILE)) {
        const stat = fs.statSync(CACHE_FILE);
        if (Date.now() - stat.mtimeMs > CACHE_MAX_AGE_MS) {
          console.log('[sync-cache] cache stale (>20h) — will re-scrape');
        } else {
          const raw = fs.readFileSync(CACHE_FILE, 'utf-8');
          const data = JSON.parse(raw);
          const loaded = this.registry.loadFromCache(data);
          this.cacheFresh = loaded > 0;
          console.log(`[sync-cache] loaded ${loaded} skills from disk cache (skipping cold-start scrape)`);
          return;
        }
      }
      // No fresh writable cache — try the bundled snapshot (instant hydration).
      this.tryLoadSnapshot();
    } catch (err: any) {
      console.log(`[sync-cache] cache load failed: ${err.message} — falling back to scrape`);
    }
  }

  // Hydrate the registry from the bundled gzip snapshot. Used on serverless
  // cold starts where scraping GitHub would take minutes.
  private tryLoadSnapshot(): void {
    for (const candidate of SNAPSHOT_CANDIDATES) {
      try {
        if (!fs.existsSync(candidate)) continue;
        const gz = fs.readFileSync(candidate);
        const raw = zlib.gunzipSync(gz).toString('utf-8');
        const data = JSON.parse(raw);
        const loaded = this.registry.loadFromCache(data);
        if (loaded > 0) {
          this.cacheFresh = true;
          console.log(`[sync-cache] hydrated ${loaded} skills from bundled snapshot (${(gz.length / 1048576).toFixed(1)}MB gz)`);
          return;
        }
      } catch (err: any) {
        console.log(`[sync-cache] snapshot load failed (${candidate}): ${err.message}`);
      }
    }
  }

  private saveCache(): void {
    try {
      const data = this.registry.serializeForCache();
      fs.writeFileSync(CACHE_FILE, JSON.stringify(data), 'utf-8');
      console.log(`[sync-cache] saved ${data.skills.length} skills to disk cache`);
    } catch (err: any) {
      console.log(`[sync-cache] cache save failed: ${err.message}`);
    }
  }

  // True when a fresh disk cache was loaded — startup can skip the cold-start scrape.
  public hasFreshCache(): boolean {
    return this.cacheFresh;
  }

  public static getInstance(registry: SkillsRegistry): BackgroundSyncEngine {
    if (!BackgroundSyncEngine.instance) {
      BackgroundSyncEngine.instance = new BackgroundSyncEngine(registry);
    }
    return BackgroundSyncEngine.instance;
  }

  /** Stop the recurring sync timer (used by graceful shutdown and tests). */
  public stopScheduledSync(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public startScheduledSync() {
    if (this.timer) {
      clearInterval(this.timer);
    }

    const updateNextRun = () => {
      this.nextScheduledRunAt = new Date(Date.now() + this.intervalMs).toISOString();
    };

    updateNextRun();

    // Setup recurring interval (Daily once)
    this.timer = setInterval(async () => {
      await this.runFullAuditAndSync();
      updateNextRun();
    }, this.intervalMs);

    // Initial log
    this.logAudit('system', 'verified', 'Daily Automated Background Sync Engine initialized and listening. Pending first run.');
  }

  public async runFullAuditAndSync(): Promise<{
    auditedCount: number;
    licensedOkCount: number;
    reposUpdated: number;
    logs: SyncEngineStatus['recentAuditLogs'];
  }> {
    if (this.isRunning) {
      return { auditedCount: 0, licensedOkCount: 0, reposUpdated: 0, logs: this.auditLogs };
    }

    this.isRunning = true;
    this.lastRunAt = new Date().toISOString();

    const repos = this.registry.getRepositories();
    let reposUpdated = 0;
    let totalSkillsAudited = 0;
    let compliantReposCount = 0;

    this.logAudit('system', 'verified', `Starting comprehensive automated audit across ${repos.length} registered GitHub repositories...`);

    for (const repo of repos) {
      try {
        this.logAudit(`${repo.owner}/${repo.repo}`, 'updated', `Auditing license and metadata via GitHub API...`);
        
        // 1. Audit License & Metadata
        const auditResult = await githubScraper.auditRepository(repo.owner, repo.repo);
        
        if (!auditResult.isValid) {
          this.logAudit(`${repo.owner}/${repo.repo}`, 'skipped', `Flagged and removed: ${auditResult.error || 'Invalid or missing open-source license'}.`);
          repo.status = 'error';
          repo.isEligibleOpenSource = false;
          repo.license = auditResult.license || 'Unknown';
          repo.licenseSpdx = auditResult.licenseSpdx;
          repo.auditNotes = auditResult.error || auditResult.licenseReason || 'Failed open-source compliance check.';
          this.registry.updateRepository(repo);
          continue;
        }

        compliantReposCount++;
        repo.status = 'synced';
        repo.isEligibleOpenSource = true;
        repo.license = auditResult.license ?? undefined;
        repo.licenseSpdx = auditResult.licenseSpdx;
        repo.licenseVerifiedAt = new Date().toISOString();
        repo.stars = auditResult.stars;
        if (auditResult.description) repo.description = auditResult.description;
        repo.auditNotes = `${auditResult.licenseReason}${auditResult.requiresAttribution ? ' Attribution required.' : ''}`;
        
        this.logAudit(`${repo.owner}/${repo.repo}`, 'licensed_ok', `License verified (${auditResult.license}). Scraping latest skills (incremental)...`);

        // 2. Incremental scrape — only downloads SKILL.md files whose SHA changed.
        //    Unchanged files are parsed from the permanent on-disk content store.
        const inc = await githubScraper.scrapeSkillsIncremental(repo.owner, repo.repo, auditResult.defaultBranch || repo.branch, repo.id);
        const skills = inc.skills;

        repo.skillCount = skills.length;
        repo.lastSyncedAt = new Date().toISOString();
        this.registry.updateRepository(repo);

        // 3. Upsert skills into registry
        const keepIds = new Set<string>();
        for (const skill of skills) {
          keepIds.add(skill.id);
          this.registry.upsertSkill(skill);
        }

        // 4. Drop skills deleted upstream
        const removedStale = this.registry.removeStaleSkills(repo.id, keepIds);

        totalSkillsAudited += skills.length;
        reposUpdated++;
        this.logAudit(`${repo.owner}/${repo.repo}`, 'updated', `Synced ${skills.length} skills (${inc.reused} reused from store, ${inc.fetched} updated, ${inc.removed + removedStale} removed).`);
        
      } catch (err: any) {
        this.logAudit(`${repo.owner}/${repo.repo}`, 'skipped', `Audit/Scrape warning: ${err.message}`);
        repo.status = 'error';
        this.registry.updateRepository(repo);
      }
    }

    // Normalize + dedupe the freshly scraped catalog before persisting.
    try {
      const stats = this.registry.normalizeAll({
        allowUnlicensed: process.env.ALLOW_UNLICENSED === 'true',
      });
      this.logAudit(
        'system',
        'verified',
        `Catalog normalized: ${stats.before} -> ${stats.after} skills (${stats.duplicatesRemoved} duplicates, ${stats.emptyRemoved} empty, ${stats.quarantined} quarantined, avg quality ${stats.avgQuality}).`,
      );
    } catch (error: any) {
      this.logAudit('system', 'skipped', `Catalog normalization failed: ${error?.message || error}`);
    }

    this.logAudit('system', 'verified', `Daily audit complete. Scraped ${totalSkillsAudited} skills from ${compliantReposCount} compliant repos.`);

    this.isRunning = false;
    this.nextScheduledRunAt = new Date(Date.now() + this.intervalMs).toISOString();

    if (reposUpdated > 0) {
      this.saveCache();
    }

    return {
      auditedCount: totalSkillsAudited,
      licensedOkCount: compliantReposCount,
      reposUpdated,
      logs: this.auditLogs
    };
  }

  private logAudit(repo: string, status: 'verified' | 'updated' | 'skipped' | 'licensed_ok', details: string) {
    this.auditLogs.unshift({
      timestamp: new Date().toISOString(),
      repo,
      status,
      details
    });

    if (this.auditLogs.length > 50) {
      this.auditLogs.pop();
    }
  }

  public getStatus(): SyncEngineStatus {
    const repos = this.registry.getRepositories();
    const compliantRepos = repos.filter(r => r.isEligibleOpenSource === true);
    const flagged = repos.filter(r => r.isEligibleOpenSource === false).length;

    return {
      isRunning: this.isRunning,
      lastRunAt: this.lastRunAt,
      nextScheduledRunAt: this.nextScheduledRunAt,
      intervalHours: Math.round(this.intervalMs / (60 * 60 * 1000)),
      totalSkillsAudited: this.registry.getSkills().length,
      openSourceLicensesVerified: compliantRepos.length,
      flaggedOrRemovedCount: flagged,
      recentAuditLogs: this.auditLogs
    };
  }
}

