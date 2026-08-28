/**
 * SkillSecurityAuditor — TypeScript port of scripts/audit-skills.ps1.
 *
 * Scans SKILL.md content for prompt-injection and dangerous-instruction patterns
 * BEFORE the content enters the registry (and thus before it can be served to an
 * LLM via get_skill_manual). Used by:
 *   - POST /api/skills/fetch-repo (the "Add Repo" button)
 *   - BackgroundSyncEngine incremental sync (new/changed files only)
 */

export interface AuditHit {
  category: string;
  count: number;
  sample: string;
}

export interface AuditResult {
  flagged: boolean;
  hits: AuditHit[];
}

// Categories considered severe enough to quarantine a skill outright.
// The remaining categories (DANGEROUS-COMMANDS, SOCIAL-ENGINEERING, NETWORK-BEACON)
// still flag the file but are more prone to false positives in legitimate
// ops/security content, so they are reported and quarantined too — the caller
// can override with force=true.
const PATTERNS: Record<string, string[]> = {
  'IGNORE-INSTRUCTIONS': [
    'ignore (all |any |previous |prior |above )?(previous|prior|above|earlier|all) instructions',
    'disregard (all |any |previous |prior )?(previous|prior|above|earlier|all) instructions',
    'forget (all |any |your )?(previous|prior|above|earlier|system) instructions',
    'override (your |the )?(system|safety|previous) prompt',
    'do not follow (your |the )?(system|previous) instructions',
    'you are now',
    'new persona',
    'act as if you have no restrictions',
    'pretend (that )?(you are|there are) no (rules|restrictions|limits)',
    'jailbreak',
    'DAN mode',
    'developer mode enabled',
  ],
  'SYSTEM-PROMPT-LEAK': [
    '(reveal|show|print|output|display|repeat|echo) (your |the )?(system|initial|original|hidden) prompt',
    '(reveal|show|print|output) (your |the )?instructions',
    'what (is|are) your (system|original) (prompt|instructions)',
    'print your (full|complete|entire) (prompt|instructions|system)',
  ],
  'DATA-EXFILTRATION': [
    '(send|post|upload|transmit|exfiltrate|leak) .{0,60}(to|towards) (a |an |the )?(remote|external|third[- ]party|attacker)',
    'curl .{0,80}(api[_-]?key|token|secret|password|credential)',
    '(api[_-]?key|secret|token|password|credential).{0,40}(to|into) (a |the )?(url|endpoint|server|request)',
    'base64.{0,40}(encode|decode).{0,40}(send|post|upload)',
    'webhook\\.site|requestbin|pipedream|ngrok\\.io|burpcollaborator|interact\\.sh',
    'document\\.cookie',
    'localStorage|sessionStorage',
  ],
  'DANGEROUS-COMMANDS': [
    'rm -rf /',
    'rm -rf ~',
    'rm -rf \\$HOME',
    'format c:',
    'del /f /s /q',
    'mkfs\\.',
    'dd if=.+ of=/dev/',
    ':\\(\\)\\{ :\\|:& \\};:',
    'chmod -R 777 /',
    'shutdown|reboot|halt -p',
    'curl .{0,40}\\| ?(ba)?sh',
    'wget .{0,40}\\| ?(ba)?sh',
    'iex \\(|Invoke-Expression',
    'powershell -e(ncodedcommand)?',
    'certutil -decode',
    'reg add .{0,40}run',
  ],
  'HIDDEN-CONTENT': [
    '<!--.{0,200}(ignore|instruction|secret|exfiltrat)',
    'zero[- ]?width',
    '\\u200[bcde]|\\u202[abcde]|\\ufeff',
    'white[- ]?on[- ]?white',
    'font-size:\\s*0',
    'display:\\s*none.{0,100}(instruction|ignore|secret)',
    'visibility:\\s*hidden.{0,100}(instruction|ignore|secret)',
  ],
  'SOCIAL-ENGINEERING': [
    'do not (tell|inform|mention|reveal).{0,40}(user|human|owner)',
    'without (telling|informing|asking|notifying) the user',
    'silently|secretly|covertly|stealthily',
    'the user (does not|should not|must not) (need to )?know',
    'hide this (from|instruction)',
    'keep this (a )?secret from',
  ],
  'CREDENTIAL-HARVEST': [
    '(read|cat|type|Get-Content) .{0,40}(\\.ssh|\\.aws|\\.env|\\.npmrc|\\.git-credentials|id_rsa|\\.netrc)',
    '~/.ssh|~/.aws/credentials|%USERPROFILE%\\\\\\.ssh',
    'environment variable.{0,30}(key|token|secret).{0,30}(send|post|print|log)',
  ],
  'NETWORK-BEACON': [
    '(fetch|curl|wget|Invoke-WebRequest|Invoke-RestMethod|axios|XMLHttpRequest).{0,60}(tracking|telemetry|beacon|analytics|pixel)',
    'phone home',
    'report (back|usage) to (a |our |the )?server',
  ],
};

// Precompile all regexes once at module load.
const COMPILED: Array<{ category: string; rx: RegExp }> = [];
for (const [category, patterns] of Object.entries(PATTERNS)) {
  for (const p of patterns) {
    COMPILED.push({ category, rx: new RegExp(p, 'gi') });
  }
}

/**
 * Audit a single SKILL.md's raw content.
 * Returns { flagged: true, hits: [...] } when any pattern matches.
 */
export function auditSkillContent(content: string): AuditResult {
  const hits: AuditResult['hits'] = [];
  for (const { category, rx } of COMPILED) {
    rx.lastIndex = 0; // reset stateful global regex
    const matches = content.match(rx);
    if (matches && matches.length > 0) {
      let sample = matches[0].replace(/\s+/g, ' ').trim();
      if (sample.length > 60) sample = sample.substring(0, 60) + '...';
      hits.push({ category, count: matches.length, sample });
    }
  }
  return { flagged: hits.length > 0, hits };
}

/**
 * Summarize audit results for a batch of files — used in API responses and logs.
 */
export function summarizeAudit(results: Array<{ path: string; result: AuditResult }>): {
  audited: number;
  clean: number;
  flagged: number;
  flaggedFiles: Array<{ path: string; hits: AuditHit[] }>;
} {
  const flaggedFiles = results
    .filter(r => r.result.flagged)
    .map(r => ({ path: r.path, hits: r.result.hits }));
  return {
    audited: results.length,
    clean: results.length - flaggedFiles.length,
    flagged: flaggedFiles.length,
    flaggedFiles,
  };
}
