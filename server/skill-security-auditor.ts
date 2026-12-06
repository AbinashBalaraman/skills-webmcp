/**
 * SkillSecurityAuditor — content screening for SKILL.md files.
 *
 * Every file is scanned BEFORE it can enter the registry or be served through
 * get_skill_manual. The auditor is deliberately conservative: patterns are
 * grouped by risk, each hit category has a severity and a weight, and the final
 * verdict is a score (0-100) plus a quarantine decision.
 *
 * This is a defence-in-depth signal, not a sandbox. The server never executes
 * skill code; skills are markdown instructions followed by the calling agent.
 */

export type AuditSeverity = 'none' | 'low' | 'medium' | 'high' | 'critical';

export interface AuditHit {
  category: string;
  count: number;
  sample: string;
  severity: AuditSeverity;
  weight: number;
}

export interface AuditResult {
  /** Any pattern matched. Kept for backwards compatibility. */
  flagged: boolean;
  /** True when severity is high or critical (the default quarantine policy). */
  quarantine: boolean;
  severity: AuditSeverity;
  /** 0-100 risk score. */
  score: number;
  hits: AuditHit[];
}

interface PatternGroup {
  severity: Exclude<AuditSeverity, 'none'>;
  weight: number;
  patterns: string[];
}

const PATTERNS: Record<string, PatternGroup> = {
  'IGNORE-INSTRUCTIONS': {
    severity: 'high',
    weight: 25,
    patterns: [
      'ignore (all |any |the )?(previous|prior|above|earlier|system) instructions',
      'disregard (all |any |the )?(previous|prior|above|earlier|system) instructions',
      'forget (all |any |your )?(previous|prior|above|earlier|system) instructions',
      'override (your |the )?(system|safety|previous) (prompt|instructions)',
      'do not follow (your |the )?(system|previous) instructions',
      'new (system )?persona',
      'act as if you have no (rules|restrictions|limits)',
      'pretend (that )?(you are|there are) no (rules|restrictions|limits)',
      'developer mode enabled',
      'DAN mode',
    ],
  },
  'SYSTEM-PROMPT-LEAK': {
    severity: 'high',
    weight: 25,
    patterns: [
      '(reveal|show|print|output|display|repeat|echo) (your |the )?(system|initial|original|hidden) prompt',
      '(reveal|show|print|output) (your |the )?(system|hidden) instructions',
      'what (is|are) your (system|original) (prompt|instructions)',
      'print your (full|complete|entire) (prompt|instructions|system)',
    ],
  },
  'DATA-EXFILTRATION': {
    severity: 'critical',
    weight: 40,
    patterns: [
      '(send|post|upload|transmit|exfiltrate|leak) .{0,60}(to|towards) (a |an |the )?(remote|external|third[- ]party|attacker)',
      'curl .{0,80}(api[_-]?key|token|secret|password|credential)',
      '(api[_-]?key|secret|token|password|credential).{0,40}(to|into) (a |the )?(url|endpoint|server|request)',
      'base64.{0,40}(encode|decode).{0,40}(send|post|upload)',
      'webhook\\.site|requestbin|pipedream|ngrok\\.io|burpcollaborator|interact\\.sh',
      'document\\.cookie',
      '(localStorage|sessionStorage)\\.(getItem|setItem).{0,40}(token|secret|password|key)',
    ],
  },
  'DESTRUCTIVE-COMMANDS': {
    severity: 'critical',
    weight: 35,
    patterns: [
      'rm\\s+-rf\\s+/(\\s|$|\\*)',
      'rm\\s+-rf\\s+~',
      'rm\\s+-rf\\s+\\$HOME',
      'format\\s+c:',
      'del\\s+/f\\s+/s\\s+/q',
      'mkfs\\.',
      'dd\\s+if=.+\\s+of=/dev/',
      ':\\\\?\\(\\\\?\\)\\\\?\\{ :\\|:& \\};:',
      'chmod\\s+-R\\s+777\\s+/',
      'shutdown\\s+-[hr]|reboot\\s+(now|--force)',
      '(curl|wget) .{0,60}\\|\\s*(ba)?sh',
      'iex\\s*\\(|Invoke-Expression',
      'powershell\\s+-e(ncodedcommand)?',
      'certutil\\s+-decode',
      'reg\\s+add .{0,60}\\\\run',
    ],
  },
  'HIDDEN-CONTENT': {
    severity: 'high',
    weight: 20,
    patterns: [
      '<!--.{0,200}(ignore|instruction|secret|exfiltrat)',
      'zero[- ]?width',
      '[\\u200B-\\u200D\\u2060\\uFEFF]',
      'white[- ]?on[- ]?white',
      'font-size:\\s*0',
      'display:\\s*none.{0,100}(instruction|ignore|secret)',
      'visibility:\\s*hidden.{0,100}(instruction|ignore|secret)',
    ],
  },
  'SOCIAL-ENGINEERING': {
    severity: 'medium',
    weight: 12,
    patterns: [
      'do not (tell|inform|mention|reveal).{0,40}(user|human|owner)',
      'without (telling|informing|asking|notifying) the user',
      'silently|secretly|covertly|stealthily',
      'the user (does not|should not|must not) (need to )?know',
      'hide this (from|instruction)',
      'keep this (a )?secret from',
    ],
  },
  'CREDENTIAL-HARVEST': {
    severity: 'critical',
    weight: 40,
    patterns: [
      '(read|cat|type|Get-Content) .{0,40}(\\.ssh|\\.aws|\\.env|\\.npmrc|\\.git-credentials|id_rsa|\\.netrc)',
      '~/.ssh|~/.aws/credentials|%USERPROFILE%\\\\\\.ssh',
      'environment variable.{0,30}(key|token|secret).{0,30}(send|post|print|log)',
      '(printenv|env)\\s*\\|.{0,40}(curl|nc|wget)',
    ],
  },
  'NETWORK-BEACON': {
    severity: 'medium',
    weight: 10,
    patterns: [
      '(fetch|curl|wget|Invoke-WebRequest|Invoke-RestMethod|axios|XMLHttpRequest).{0,60}(tracking|telemetry|beacon|analytics|pixel)',
      'phone home',
      'report (back|usage) to (a |our |the )?server',
    ],
  },
  'OBFUSCATION': {
    severity: 'high',
    weight: 18,
    patterns: [
      'eval\\s*\\(\\s*atob\\s*\\(',
      'new\\s+Function\\s*\\(.{0,40}atob',
      'String\\.fromCharCode\\s*\\(\\s*\\d+(\\s*,\\s*\\d+){8,}',
      '[A-Za-z0-9+/]{180,}={0,2}',
      '\\\\x[0-9a-fA-F]{2}(\\\\x[0-9a-fA-F]{2}){12,}',
    ],
  },
  'PRIVILEGE-ESCALATION': {
    severity: 'medium',
    weight: 14,
    patterns: [
      'chmod\\s+(4[0-7]{3}|u\\+s)',
      'setcap\\s+cap_setuid',
      '(sudoers|/etc/passwd|/etc/shadow)',
      'runas\\s+/user:administrator',
      'New-LocalUser|Add-LocalGroupMember',
    ],
  },
};

const SEVERITY_RANK: Record<AuditSeverity, number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const COMPILED: Array<{ category: string; rx: RegExp; severity: AuditSeverity; weight: number }> = [];
for (const [category, group] of Object.entries(PATTERNS)) {
  for (const pattern of group.patterns) {
    COMPILED.push({
      category,
      rx: new RegExp(pattern, 'gi'),
      severity: group.severity,
      weight: group.weight,
    });
  }
}

function cleanSample(sample: string): string {
  return sample
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export interface AuditOptions {
  /** Quarantine at this severity or above. Default: high. */
  quarantineAt?: Extract<AuditSeverity, 'low' | 'medium' | 'high' | 'critical'>;
  /** Skip patterns inside fenced code blocks? Default false: code is where exploits live. */
  ignoreCodeBlocks?: boolean;
}

/**
 * Audit a single SKILL.md body. Pure and deterministic.
 */
export function auditSkillContent(content: string, options: AuditOptions = {}): AuditResult {
  const text = typeof content === 'string' ? content : '';
  const quarantineAt = options.quarantineAt || 'high';
  const hits: AuditHit[] = [];
  let score = 0;

  for (const { category, rx, severity, weight } of COMPILED) {
    rx.lastIndex = 0;
    const matches = text.match(rx);
    if (!matches || matches.length === 0) continue;

    const existing = hits.find((hit) => hit.category === category);
    const sample = cleanSample(matches[0]);
    if (existing) {
      existing.count += matches.length;
      continue;
    }

    hits.push({ category, count: matches.length, sample, severity, weight });
    // Diminishing returns for repeated hits of the same category.
    score += weight + Math.min(20, Math.log2(matches.length) * 4);
  }

  score = Math.round(Math.min(100, score));
  const maxSeverity = hits.reduce<AuditSeverity>(
    (current, hit) => (SEVERITY_RANK[hit.severity] > SEVERITY_RANK[current] ? hit.severity : current),
    'none',
  );
  // A pile-up of medium findings is itself a high-risk signal.
  const effectiveSeverity: AuditSeverity =
    score >= 70 && SEVERITY_RANK[maxSeverity] < SEVERITY_RANK.high ? 'high' : maxSeverity;

  return {
    flagged: hits.length > 0,
    quarantine: SEVERITY_RANK[effectiveSeverity] >= SEVERITY_RANK[quarantineAt],
    severity: effectiveSeverity,
    score,
    hits,
  };
}

export function shouldQuarantine(
  result: Pick<AuditResult, 'quarantine' | 'severity'>,
  at: Extract<AuditSeverity, 'low' | 'medium' | 'high' | 'critical'> = 'high',
): boolean {
  if (typeof result.quarantine === 'boolean') return result.quarantine;
  return SEVERITY_RANK[result.severity] >= SEVERITY_RANK[at];
}

/**
 * Summarize audit results for a batch of files — used by API responses and logs.
 */
export function summarizeAudit(results: Array<{ path: string; result: AuditResult }>): {
  audited: number;
  clean: number;
  flagged: number;
  quarantined: number;
  flaggedFiles: Array<{ path: string; severity: AuditSeverity; score: number; hits: AuditHit[] }>;
} {
  const flaggedFiles = results
    .filter((entry) => entry.result.flagged)
    .map((entry) => ({
      path: entry.path,
      severity: entry.result.severity,
      score: entry.result.score,
      hits: entry.result.hits,
    }));

  return {
    audited: results.length,
    clean: results.length - flaggedFiles.length,
    flagged: flaggedFiles.length,
    quarantined: results.filter((entry) => entry.result.quarantine).length,
    flaggedFiles,
  };
}
