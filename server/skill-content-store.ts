import fs from 'fs';
import path from 'path';

/**
 * SkillContentStore — permanent on-disk storage for raw SKILL.md files.
 *
 * Instead of re-downloading every SKILL.md on each cold start, we persist the
 * raw markdown to disk keyed by (repoId, pathInRepo) together with the GitHub
 * blob SHA. On subsequent syncs we fetch only the repo's git tree (one cheap
 * API call), compare SHAs, and download ONLY the files that changed.
 *
 * Layout:
 *   .skill-store/index.json                     -> { "<repoId>::<path>": { sha, file, updatedAt } }
 *   .skill-store/files/<repoId>/<b64url>.md     -> raw SKILL.md content
 */

export interface StoredFileMeta {
  sha: string;
  file: string;        // relative path of the stored file under STORE_DIR/files
  updatedAt: string;   // ISO timestamp of last fetch
  quarantined?: boolean; // true when the file failed the security audit — stored but never served
  quarantineReason?: string; // short summary of audit hits
}

export type StoreIndex = Record<string, StoredFileMeta>;

// On Vercel the app directory is read-only at runtime; /tmp is the writable scratch space.
const WRITABLE_DIR = process.env.VERCEL ? '/tmp' : process.cwd();
const STORE_DIR = path.join(WRITABLE_DIR, '.skill-store');
const FILES_DIR = path.join(STORE_DIR, 'files');
const INDEX_FILE = path.join(STORE_DIR, 'index.json');

export class SkillContentStore {
  private static instance: SkillContentStore;
  private index: StoreIndex = {};
  private loaded = false;

  private constructor() {
    this.ensureDirs();
    this.loadIndex();
  }

  public static getInstance(): SkillContentStore {
    if (!SkillContentStore.instance) {
      SkillContentStore.instance = new SkillContentStore();
    }
    return SkillContentStore.instance;
  }

  private ensureDirs(): void {
    try {
      fs.mkdirSync(FILES_DIR, { recursive: true });
    } catch (err: any) {
      console.error(`[content-store] failed to create store dirs: ${err.message}`);
    }
  }

  private loadIndex(): void {
    try {
      if (fs.existsSync(INDEX_FILE)) {
        this.index = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf-8'));
        this.loaded = true;
        console.log(`[content-store] loaded index with ${Object.keys(this.index).length} stored files`);
      }
    } catch (err: any) {
      console.error(`[content-store] index load failed: ${err.message} — starting fresh`);
      this.index = {};
    }
  }

  private saveIndex(): void {
    try {
      fs.writeFileSync(INDEX_FILE, JSON.stringify(this.index), 'utf-8');
    } catch (err: any) {
      console.error(`[content-store] index save failed: ${err.message}`);
    }
  }

  private key(repoId: string, pathInRepo: string): string {
    return `${repoId}::${pathInRepo}`;
  }

  private encodePath(pathInRepo: string): string {
    return Buffer.from(pathInRepo).toString('base64url');
  }

  private sanitizeRepoId(repoId: string): string {
    return repoId.replace(/[^a-zA-Z0-9_-]/g, '_');
  }

  /** Returns the stored SHA for a file, or null if not stored. */
  public getStoredSha(repoId: string, pathInRepo: string): string | null {
    return this.index[this.key(repoId, pathInRepo)]?.sha ?? null;
  }

  /** True when the stored file failed the security audit and must not be served. */
  public isQuarantined(repoId: string, pathInRepo: string): boolean {
    return this.index[this.key(repoId, pathInRepo)]?.quarantined === true;
  }

  /** Reads the stored raw content for a file, or null if missing/unreadable. */
  public read(repoId: string, pathInRepo: string): string | null {
    const meta = this.index[this.key(repoId, pathInRepo)];
    if (!meta) return null;
    try {
      const abs = path.join(FILES_DIR, meta.file);
      if (!fs.existsSync(abs)) return null;
      return fs.readFileSync(abs, 'utf-8');
    } catch {
      return null;
    }
  }

  /** Writes raw content to disk and records its SHA in the index. */
  public write(repoId: string, pathInRepo: string, sha: string, content: string, quarantine?: { reason: string }): void {
    const relDir = this.sanitizeRepoId(repoId);
    const absDir = path.join(FILES_DIR, relDir);
    try {
      fs.mkdirSync(absDir, { recursive: true });
      const fileName = `${this.encodePath(pathInRepo)}.md`;
      const relFile = path.join(relDir, fileName);
      fs.writeFileSync(path.join(FILES_DIR, relFile), content, 'utf-8');
      this.index[this.key(repoId, pathInRepo)] = {
        sha,
        file: relFile,
        updatedAt: new Date().toISOString(),
        quarantined: quarantine ? true : undefined,
        quarantineReason: quarantine?.reason,
      };
    } catch (err: any) {
      console.error(`[content-store] write failed for ${repoId}/${pathInRepo}: ${err.message}`);
    }
  }

  /** Removes a stored file (used when a file is deleted upstream). */
  public remove(repoId: string, pathInRepo: string): void {
    const k = this.key(repoId, pathInRepo);
    const meta = this.index[k];
    if (!meta) return;
    try {
      const abs = path.join(FILES_DIR, meta.file);
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {}
    delete this.index[k];
  }

  /** Persist the index to disk. Call after a batch of writes/removes. */
  public flush(): void {
    this.saveIndex();
  }

  /** All stored (pathInRepo, sha) pairs for a repo — used to detect deletions. */
  public listRepoPaths(repoId: string): Array<{ pathInRepo: string; sha: string }> {
    const prefix = `${repoId}::`;
    const out: Array<{ pathInRepo: string; sha: string }> = [];
    for (const [k, meta] of Object.entries(this.index)) {
      if (k.startsWith(prefix)) {
        out.push({ pathInRepo: k.slice(prefix.length), sha: meta.sha });
      }
    }
    return out;
  }

  /** Total number of stored files across all repos. */
  public size(): number {
    return Object.keys(this.index).length;
  }

  public isLoaded(): boolean {
    return this.loaded;
  }
}

export const skillContentStore = SkillContentStore.getInstance();
