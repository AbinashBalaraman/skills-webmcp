import { describe, expect, it } from 'vitest';
import type { AgentSkill, SkillRepository } from '../src/types.js';
import {
  DEFAULT_ALLOWED_SPDX,
  evaluateLicense,
  licenseBadge,
  normalizeSpdx,
} from '../server/catalog/license-policy.js';
import {
  CATEGORY_TAXONOMY,
  computeQuality,
  contentHash,
  dedupeSkills,
  inferCategory,
  normalizeCatalog,
  normalizeSkill,
  slugify,
} from '../server/catalog/normalizer.js';

let skillSequence = 0;

function makeSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  const id = overrides.id ?? `skill-${++skillSequence}`;
  const name = overrides.name ?? 'Test Skill';
  return {
    id,
    name,
    repoId: 'repo-a',
    repoName: 'owner/repo-a',
    category: 'General',
    description: `A practical ${name} skill for coding agents with clear instructions.`,
    tags: [],
    readmeContent: longContent(name),
    frontmatter: { name: slugify(name), description: `A practical ${name} skill.` },
    tools: [],
    isPinnedDirectTool: false,
    compatibility: ['claude'],
    pathInRepo: `skills/${slugify(name)}/SKILL.md`,
    ...overrides,
  };
}

function makeRepo(overrides: Partial<SkillRepository> = {}): SkillRepository {
  return {
    id: 'repo-a',
    name: 'Repo A',
    owner: 'owner',
    repo: 'repo-a',
    branch: 'main',
    description: 'Test repository',
    url: 'https://github.com/owner/repo-a',
    skillCount: 0,
    status: 'synced',
    license: 'MIT',
    ...overrides,
  };
}

function longContent(label: string, sentenceCount = 40): string {
  const sentences = Array.from(
    { length: sentenceCount },
    (_, index) =>
      `Step ${index + 1}: follow the ${label} workflow, validate the result and record what changed.`,
  ).join(' ');
  return `# ${label}\n\n${sentences}`;
}

const richBody = [
  '# Advanced React Testing Skill',
  '',
  '## Overview',
  '',
  'This skill helps engineers build reliable React applications with a complete testing strategy. '.repeat(
    8,
  ),
  '',
  '## When to use this skill',
  '',
  'Use this skill when you need component tests, integration coverage or a CI-ready test plan. '.repeat(
    6,
  ),
  '',
  '## Installation',
  '',
  '```bash',
  'npm install --save-dev vitest @testing-library/react',
  '```',
  '',
  '## Usage',
  '',
  '```tsx',
  "import { render } from '@testing-library/react';",
  'render(<App />);',
  '```',
  '',
  '## Accessibility checks',
  '',
  'Run axe assertions for every screen and keep keyboard navigation covered. '.repeat(4),
  '',
  '## API',
  '',
  'Expose one command per workflow and return structured results. '.repeat(4),
  '',
  '## Troubleshooting',
  '',
  'When a test is flaky, isolate timers and network calls before changing assertions. '.repeat(
    4,
  ),
].join('\n');

describe('license policy', () => {
  it('normalizes common aliases to canonical SPDX ids', () => {
    expect(normalizeSpdx('MIT License')).toBe('MIT');
    expect(normalizeSpdx('  mit  ')).toBe('MIT');
    expect(normalizeSpdx('Apache 2.0')).toBe('Apache-2.0');
    expect(normalizeSpdx('Apache-2')).toBe('Apache-2.0');
    expect(normalizeSpdx('Apache License, Version 2.0')).toBe('Apache-2.0');
    expect(normalizeSpdx('GPL-3.0')).toBe('GPL-3.0-only');
    expect(normalizeSpdx('GPLv2')).toBe('GPL-2.0-only');
    expect(normalizeSpdx('AGPL 3.0')).toBe('AGPL-3.0-only');
    expect(normalizeSpdx('LGPL-2.1')).toBe('LGPL-2.1-only');
    expect(normalizeSpdx('BSD 3-Clause')).toBe('BSD-3-Clause');
    expect(normalizeSpdx('Simplified BSD')).toBe('BSD-2-Clause');
    expect(normalizeSpdx('MPL 2.0')).toBe('MPL-2.0');
    expect(normalizeSpdx('The Unlicense')).toBe('Unlicense');
    expect(normalizeSpdx('CC0')).toBe('CC0-1.0');
    expect(normalizeSpdx('0BSD')).toBe('0BSD');
  });

  it('leaves ambiguous and unknown values distinguishable', () => {
    // Bare BSD does not say 2-clause vs 3-clause, so it must not be guessed.
    expect(normalizeSpdx('BSD')).toBe('BSD');
    expect(normalizeSpdx('Custom-Corp-1.0')).toBe('Custom-Corp-1.0');
    expect(normalizeSpdx(' NOASSERTION ')).toBeNull();
    expect(normalizeSpdx('None/Private')).toBeNull();
    expect(normalizeSpdx(null)).toBeNull();
    expect(normalizeSpdx(undefined)).toBeNull();
  });

  it('is strict about unlicensed content by default', () => {
    for (const raw of [null, '', 'NOASSERTION', 'None', 'None/Private', 'unknown']) {
      const verdict = evaluateLicense(raw);
      expect(verdict.eligible).toBe(false);
      expect(verdict.spdx).toBeNull();
      expect(verdict.reason.length).toBeGreaterThan(10);
      expect(licenseBadge(verdict)).toBe('ineligible');
    }
  });

  it('can explicitly allow unlicensed content', () => {
    const verdict = evaluateLicense(null, { allowUnlicensed: true });
    expect(verdict.eligible).toBe(true);
    expect(verdict.spdx).toBeNull();
    expect(verdict.requiresAttribution).toBe(false);
    expect(licenseBadge(verdict)).toBe('unverified');
  });

  it('rejects copyleft by default and allows it only when listed', () => {
    const gpl = evaluateLicense('GPL-3.0');
    expect(gpl.eligible).toBe(false);
    expect(gpl.spdx).toBe('GPL-3.0-only');
    expect(gpl.reason).toMatch(/copyleft/i);

    for (const copyleft of ['AGPL-3.0', 'LGPL-2.1']) {
      expect(evaluateLicense(copyleft).eligible).toBe(false);
    }

    const explicit = evaluateLicense('GPL-3.0', { allowed: ['GPL-3.0-only'] });
    expect(explicit.eligible).toBe(true);
    expect(explicit.spdx).toBe('GPL-3.0-only');
  });

  it('accepts every default permissive license and marks attribution', () => {
    for (const spdx of DEFAULT_ALLOWED_SPDX) {
      const verdict = evaluateLicense(spdx);
      expect(verdict.eligible, spdx).toBe(true);
      expect(verdict.spdx).toBe(spdx);
      expect(licenseBadge(verdict)).toBe('verified');
    }

    expect(evaluateLicense('MIT').requiresAttribution).toBe(true);
    expect(evaluateLicense('BSD-3-Clause').requiresAttribution).toBe(true);
    expect(evaluateLicense('Apache-2.0').requiresAttribution).toBe(true);
    expect(evaluateLicense('MPL-2.0').requiresAttribution).toBe(true);
    expect(evaluateLicense('CC0-1.0').requiresAttribution).toBe(false);
    expect(evaluateLicense('Unlicense').requiresAttribution).toBe(false);
    expect(evaluateLicense('CC-BY-4.0', { allowed: ['CC-BY-4.0'] }).requiresAttribution).toBe(
      true,
    );
  });

  it('rejects unknown licenses and badges eligible results', () => {
    const unknown = evaluateLicense('Custom-Corp-1.0');
    expect(unknown.eligible).toBe(false);
    expect(unknown.spdx).toBe('Custom-Corp-1.0');
    expect(licenseBadge(unknown)).toBe('ineligible');
    expect(licenseBadge(evaluateLicense('MIT'))).toBe('verified');
    expect(licenseBadge(evaluateLicense('', { allowUnlicensed: true }))).toBe('unverified');
  });
});

describe('category inference', () => {
  it('never turns container folder names into categories', () => {
    const noise = [
      'skills',
      '.github',
      'providers',
      'composio-skills',
      '.claude',
      'cli',
      'plugin',
      'plugins',
      'managed-agents',
      '.agents',
      'document-skills',
    ];

    for (const rawCategory of noise) {
      expect(inferCategory({ rawCategory }), rawCategory).toBe('General');
    }

    for (const segment of noise) {
      expect(
        inferCategory({ pathInRepo: `${segment}/example/SKILL.md`, name: 'Example' }),
        segment,
      ).toBe('General');
    }
  });

  it('still classifies skills nested inside container folders', () => {
    expect(inferCategory({ pathInRepo: 'skills/react/SKILL.md' })).toBe('Frontend');
    expect(inferCategory({ pathInRepo: '.claude/skills/docker/SKILL.md' })).toBe(
      'DevOps & Cloud',
    );
  });

  it('classifies obvious skills from their names', () => {
    expect(inferCategory({ name: 'three.js' })).toBe('3D & Graphics');
    expect(inferCategory({ name: 'docker' })).toBe('DevOps & Cloud');
    expect(inferCategory({ name: 'react' })).toBe('Frontend');
    expect(inferCategory({ name: 'sql' })).toBe('Databases');
  });

  it('uses description and tags when the name is generic', () => {
    expect(
      inferCategory({
        name: 'Helper',
        description: 'Build a Kubernetes deployment pipeline for a serverless service.',
        tags: ['cloud'],
      }),
    ).toBe('DevOps & Cloud');
    expect(
      inferCategory({
        name: 'Query Pack',
        description: 'Optimize PostgreSQL queries and schema migrations.',
      }),
    ).toBe('Databases');
  });

  it('honors canonical raw categories and maps legacy ones', () => {
    expect(inferCategory({ rawCategory: 'Frontend' })).toBe('Frontend');
    expect(inferCategory({ rawCategory: 'Data & AI' })).toBe('Data & AI');
    expect(inferCategory({ rawCategory: 'Development & Version Control' })).toBe(
      'Git & Workflow',
    );
    expect(inferCategory({ rawCategory: 'web development' })).toBe('Frontend');
  });

  it('returns General for low-confidence text', () => {
    expect(inferCategory({ name: 'Thing', description: 'Does a thing.' })).toBe('General');
    expect(inferCategory({})).toBe('General');
  });

  it('exposes the full canonical taxonomy', () => {
    for (const category of [
      'Frontend',
      'Backend',
      'Full Stack',
      'Mobile',
      'Data & AI',
      'DevOps & Cloud',
      'Security',
      'Databases',
      'Testing',
      'Design & UX',
      'Documentation',
      'Git & Workflow',
      '3D & Graphics',
      'Productivity',
      'Marketing',
      'Finance',
      'Blockchain',
      'Game Development',
      'General',
    ]) {
      expect(CATEGORY_TAXONOMY).toContain(category);
    }
  });
});

describe('slug and content hash', () => {
  it('creates stable ASCII slugs', () => {
    expect(slugify('  React & Next.js: 2026 Edition! ')).toBe('react-next-js-2026-edition');
    expect(slugify('Café Déjà Vu')).toBe('cafe-deja-vu');
    expect(slugify('a---b___c')).toBe('a-b-c');
    expect(slugify('!!!')).toBe('');
    expect(slugify('x'.repeat(200))).toHaveLength(80);
    expect(slugify('x'.repeat(79) + ' y').length).toBeLessThanOrEqual(80);
    expect(slugify('x'.repeat(79) + ' y').endsWith('-')).toBe(false);
  });

  it('hashing is stable and content-sensitive', () => {
    const first = contentHash('# Skill\n\nSame content.');
    expect(first).toHaveLength(64);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHash('# Skill\n\nSame content.')).toBe(first);
    expect(contentHash('# Skill\n\nDifferent content.')).not.toBe(first);
  });
});

describe('quality scoring', () => {
  const rich = makeSkill({
    name: 'Advanced React Testing',
    description:
      'Build a complete React testing strategy with component tests, integration coverage, accessibility checks and CI-ready reporting for production teams.',
    readmeContent: richBody,
    frontmatter: {
      name: 'advanced-react-testing',
      description: 'Build reliable React test suites.',
      version: '2.1.0',
      license: 'MIT',
      triggers: ['add component tests', 'set up CI coverage'],
    },
    tags: ['react', 'testing', 'vitest'],
    pathInRepo: 'skills/frontend/advanced-react-testing/SKILL.md',
    license: 'MIT',
    audit: { flagged: false, severity: 'none', score: 0, hits: [] },
  });

  const stub = makeSkill({
    name: 'Stub',
    description: 'Short.',
    readmeContent: '# Stub\n\nTiny.',
    frontmatter: {},
    tags: [],
    pathInRepo: 'SKILL.md',
    license: null,
    audit: undefined,
  });

  it('scores a rich skill above a stub and stays in bounds', () => {
    const richResult = computeQuality(rich);
    const stubResult = computeQuality(stub);

    expect(richResult.score).toBeGreaterThan(stubResult.score);
    expect(richResult.score).toBeGreaterThanOrEqual(0);
    expect(richResult.score).toBeLessThanOrEqual(100);
    expect(stubResult.score).toBeGreaterThanOrEqual(0);

    for (const key of [
      'bodyWords',
      'frontmatter',
      'description',
      'headings',
      'codeExamples',
      'triggers',
      'pathDepth',
      'audit',
      'license',
    ]) {
      expect(typeof richResult.signals[key]).toBe('number');
      expect(richResult.signals[key]).toBeGreaterThanOrEqual(0);
    }

    expect(richResult.signals.bodyWords).toBeGreaterThan(stubResult.signals.bodyWords);
    expect(richResult.signals.frontmatter).toBeGreaterThan(stubResult.signals.frontmatter);
    expect(richResult.signals.codeExamples).toBeGreaterThan(stubResult.signals.codeExamples);
    expect(richResult.signals.triggers).toBeGreaterThan(stubResult.signals.triggers);
    expect(richResult.signals.license).toBeGreaterThan(stubResult.signals.license);
  });

  it('monotonically rewards more substantial content', () => {
    const shorter = computeQuality({ ...rich, readmeContent: richBody.slice(0, 500) });
    const full = computeQuality(rich);
    expect(full.signals.bodyWords).toBeGreaterThan(shorter.signals.bodyWords);
    expect(full.score).toBeGreaterThan(shorter.score);
  });

  it('penalizes high and critical audit severities', () => {
    const clean = computeQuality({
      ...rich,
      audit: { flagged: false, severity: 'none', score: 0, hits: [] },
    });
    const critical = computeQuality({
      ...rich,
      audit: {
        flagged: true,
        severity: 'critical',
        score: 95,
        hits: [{ category: 'IGNORE-INSTRUCTIONS', count: 1, sample: 'ignore prior rules' }],
      },
    });
    expect(clean.signals.audit).toBe(8);
    expect(critical.signals.audit).toBe(0);
    expect(critical.score).toBeLessThan(clean.score);
  });
});

describe('dedupe', () => {
  it('removes identical content and keeps the higher-quality copy', () => {
    const content = longContent('Shared exact content');
    const better = makeSkill({
      id: 'better',
      name: 'Better Copy',
      readmeContent: content,
      qualityScore: 80,
    });
    const worse = makeSkill({
      id: 'worse',
      name: 'Worse Copy',
      readmeContent: content,
      qualityScore: 40,
    });

    const result = dedupeSkills([worse, better]);
    expect(result.skills.map((skill) => skill.id)).toEqual(['better']);
    expect(result.removed).toEqual([
      { id: 'worse', duplicateOf: 'better', reason: 'same-content' },
    ]);
  });

  it('ignores very short identical content in the content pass', () => {
    const short = '# Tiny\n\nSame.';
    const result = dedupeSkills([
      makeSkill({ id: 'one', name: 'First Tiny', description: 'First short skill.', readmeContent: short }),
      makeSkill({ id: 'two', name: 'Second Tiny', description: 'Second short skill.', readmeContent: short }),
    ]);
    expect(result.removed).toHaveLength(0);
    expect(result.skills).toHaveLength(2);
  });

  it('removes same name + same description across repos', () => {
    const description =
      'Automate pull request reviews with a deterministic checklist and structured findings.';
    const longer = makeSkill({
      id: 'longer',
      name: 'PR Review',
      repoId: 'repo-a',
      description,
      readmeContent: longContent('PR review extended', 60),
      qualityScore: 55,
    });
    const shorter = makeSkill({
      id: 'shorter',
      name: 'PR Review',
      repoId: 'repo-b',
      description,
      readmeContent: longContent('PR review', 20),
      qualityScore: 55,
    });

    const result = dedupeSkills([shorter, longer]);
    expect(result.skills.map((skill) => skill.id)).toEqual(['longer']);
    expect(result.removed).toEqual([
      { id: 'shorter', duplicateOf: 'longer', reason: 'same-identity' },
    ]);
  });

  it('never drops pinned skills', () => {
    const content = longContent('Pinned content');
    const pinned = makeSkill({
      id: 'pinned',
      name: 'Pinned Skill',
      readmeContent: content,
      qualityScore: 10,
      isPinnedDirectTool: true,
    });
    const regular = makeSkill({
      id: 'regular',
      name: 'Regular Skill',
      readmeContent: content,
      qualityScore: 90,
    });

    const result = dedupeSkills([regular, pinned]);
    expect(result.skills.map((skill) => skill.id)).toEqual(['pinned']);
    expect(result.removed).toEqual([
      { id: 'regular', duplicateOf: 'pinned', reason: 'same-content' },
    ]);
  });

  it('keeps every pinned member of a duplicate group', () => {
    const content = longContent('Two pins');
    const pinnedA = makeSkill({
      id: 'pin-a',
      readmeContent: content,
      qualityScore: 20,
      isPinnedDirectTool: true,
    });
    const pinnedB = makeSkill({
      id: 'pin-b',
      readmeContent: content,
      qualityScore: 30,
      isPinnedDirectTool: true,
    });
    const regular = makeSkill({
      id: 'regular',
      readmeContent: content,
      qualityScore: 99,
    });

    const result = dedupeSkills([regular, pinnedA, pinnedB]);
    expect(result.skills.map((skill) => skill.id).sort()).toEqual(['pin-a', 'pin-b']);
    expect(result.removed).toEqual([
      { id: 'regular', duplicateOf: 'pin-b', reason: 'same-content' },
    ]);
  });

  it('is deterministic regardless of input order', () => {
    const content = longContent('Deterministic');
    const create = () => [
      makeSkill({ id: 'zeta', readmeContent: content }),
      makeSkill({ id: 'alpha', readmeContent: content }),
      makeSkill({ id: 'mike', readmeContent: content }),
    ];

    const forward = dedupeSkills(create());
    const reverse = dedupeSkills(create().reverse());

    expect(forward.skills.map((skill) => skill.id)).toEqual(['alpha']);
    expect(reverse.skills.map((skill) => skill.id)).toEqual(['alpha']);
    expect(forward.removed.map((entry) => entry.id).sort()).toEqual(['mike', 'zeta']);
    expect(reverse.removed.map((entry) => entry.id).sort()).toEqual(['mike', 'zeta']);
  });
});

describe('normalizeSkill', () => {
  it('returns a new object with normalized fields', () => {
    const original = makeSkill({
      id: 'normalize-me',
      name: 'React Dashboard',
      category: 'skills',
      tags: ['React', 'react', ' AI ', ''],
      pathInRepo: '.claude/skills/react-dashboard/SKILL.md',
      description:
        'Build accessible React dashboards with charts, filters and responsive layouts for analytics teams.',
      frontmatter: { name: 'react-dashboard', license: 'GPL-3.0', version: '1.0.0' },
      license: 'GPL-3.0',
    });
    const repo = makeRepo({ licenseSpdx: 'MIT License' });

    const normalized = normalizeSkill(original, repo);

    expect(normalized).not.toBe(original);
    expect(original.slug).toBeUndefined();
    expect(original.qualityScore).toBeUndefined();

    expect(normalized.slug).toBe('react-dashboard');
    expect(normalized.contentHash).toBe(contentHash(original.readmeContent));
    expect(normalized.wordCount).toBeGreaterThan(0);
    expect(normalized.category).toBe('Frontend');
    expect(normalized.tags).toEqual(['react', 'ai']);
    expect(normalized.license).toBe('MIT');
    expect(normalized.qualityScore).toBeGreaterThan(0);
    expect(normalized.qualitySignals?.bodyWords).toBeGreaterThan(0);
    expect(normalized.quarantined).toBe(false);
  });

  it('falls back to frontmatter license and quarantines critical audits', () => {
    const skill = makeSkill({
      id: 'critical',
      name: 'Sketchy Helper',
      category: 'security',
      frontmatter: { license: 'Apache 2.0' },
      license: null,
      audit: {
        flagged: true,
        severity: 'critical',
        score: 100,
        hits: [{ category: 'DATA-EXFILTRATION', count: 2, sample: 'post token' }],
      },
    });

    const normalized = normalizeSkill(skill);
    expect(normalized.license).toBe('Apache-2.0');
    expect(normalized.quarantined).toBe(true);
    expect(normalized.quarantineReasons).toContain('audit-severity:critical');
    expect(normalized.quarantineReasons).toContain('audit-hit:data-exfiltration');
  });

  it('does not quarantine low-severity audits', () => {
    const skill = makeSkill({
      audit: { flagged: true, severity: 'low', score: 10, hits: [] },
    });
    const normalized = normalizeSkill(skill);
    expect(normalized.quarantined).toBe(false);
    expect(normalized.qualitySignals?.audit).toBe(5);
  });
});

describe('normalizeCatalog', () => {
  const now = '2026-12-06T12:00:00.000Z';
  const good = makeSkill({
    id: 'a1',
    name: 'React Patterns',
    repoId: 'repo-a',
    category: 'Frontend',
    description: 'Apply proven React component patterns for maintainable frontend applications.',
    tags: ['react', 'frontend'],
    license: 'MIT',
    pathInRepo: 'skills/frontend/react-patterns/SKILL.md',
  });
  const duplicate = makeSkill({
    id: 'a2-duplicate',
    name: 'React Patterns',
    repoId: 'repo-a',
    category: 'Frontend',
    description: 'Apply proven React component patterns for maintainable frontend applications.',
    tags: ['react', 'frontend'],
    license: 'MIT',
    readmeContent: good.readmeContent,
    pathInRepo: 'skills/frontend/react-patterns-copy/SKILL.md',
  });
  const fallback = makeSkill({
    id: 'fallback',
    name: 'Empty Repo',
    repoId: 'repo-a',
    category: 'skills',
    tags: ['no-skill-md', 'fallback'],
    frontmatter: { fallback: true },
    readmeContent:
      '# Empty Repo\n\nNo SKILL.md found. Add a SKILL.md file to expose instruction files. ' +
      'This placeholder is intentionally long so the test proves that fallback ' +
      'entries are dropped by tag, not only by a short body length.',
    pathInRepo: 'SKILL.md',
  });
  const critical = makeSkill({
    id: 'critical',
    name: 'Security Scanner',
    repoId: 'repo-a',
    category: 'Security',
    description: 'Audit repositories for vulnerabilities and report structured security findings.',
    license: 'MIT',
    pathInRepo: 'skills/security/scanner/SKILL.md',
    audit: {
      flagged: true,
      severity: 'critical',
      score: 90,
      hits: [{ category: 'SYSTEM-PROMPT-LEAK', count: 1, sample: 'print instructions' }],
    },
  });
  const docker = makeSkill({
    id: 'b1',
    name: 'Docker Deployment',
    repoId: 'repo-b',
    category: 'DevOps & Cloud',
    description: 'Build Docker images and deploy containerized services to a cloud environment.',
    license: 'GPL-3.0-only',
    pathInRepo: 'skills/devops/docker/SKILL.md',
  });

  it('drops fallbacks, dedupes, recomputes repo counts, and produces stats', () => {
    const repos = [
      makeRepo({ id: 'repo-a', skillCount: 99, license: 'MIT License' }),
      makeRepo({ id: 'repo-b', skillCount: 42, license: 'GPL-3.0', status: 'synced' }),
    ];
    const inputSkills = [good, fallback, duplicate, critical, docker];

    const result = normalizeCatalog(inputSkills, repos, { now });

    expect(result.stats.totalIn).toBe(5);
    expect(result.stats.totalOut).toBe(2);
    expect(result.stats.duplicatesRemoved).toBe(1);
    expect(result.stats.emptyRemoved).toBe(1);
    expect(result.stats.ineligibleRepoSkillsRemoved).toBe(1);
    expect(result.stats.quarantined).toBe(1);
    expect(result.stats.avgQuality).toBeGreaterThan(0);
    expect(result.stats.avgQuality).toBeLessThanOrEqual(100);

    expect(result.stats.byCategory.Frontend).toBe(1);
    expect(result.stats.byCategory.Security).toBe(1);
    expect(result.stats.byCategory['DevOps & Cloud']).toBe(0);
    expect(result.stats.byCategory.General).toBe(0);
    expect(Object.values(result.stats.byCategory).reduce((a, b) => a + b, 0)).toBe(2);

    expect(result.stats.byLicense.MIT).toBe(2);
    expect(result.stats.byLicense['GPL-3.0-only']).toBeUndefined();

    expect(result.skills.map((skill) => skill.id).sort()).toEqual(['a1', 'critical']);
    const quarantined = result.skills.find((skill) => skill.id === 'critical');
    expect(quarantined?.quarantined).toBe(true);
    expect(quarantined?.quarantineReasons).toContain('audit-severity:critical');

    const repoA = result.repositories.find((repo) => repo.id === 'repo-a');
    const repoB = result.repositories.find((repo) => repo.id === 'repo-b');
    expect(repoA?.skillCount).toBe(2);
    expect(repoA?.licenseSpdx).toBe('MIT');
    expect(repoA?.licenseVerifiedAt).toBe(now);
    expect(repoA?.isEligibleOpenSource).toBe(true);

    expect(repoB?.skillCount).toBe(0);
    expect(repoB?.licenseSpdx).toBe('GPL-3.0-only');
    expect(repoB?.isEligibleOpenSource).toBe(false);
    expect(repoB?.licenseVerifiedAt).toBe(now);

    // Inputs are not mutated.
    expect(repos[0].skillCount).toBe(99);
    expect(inputSkills[0].slug).toBeUndefined();
  });

  it('excludes skills from ineligible repos unless unlicensed content is allowed', () => {
    const noneRepo = makeRepo({
      id: 'repo-none',
      name: 'Private Repo',
      license: 'None/Private',
      skillCount: 9,
    });
    const mitRepo = makeRepo({ id: 'repo-mit', name: 'MIT Repo', license: 'MIT' });
    const privateOne = makeSkill({
      id: 'private-1',
      name: 'Private Analytics',
      repoId: 'repo-none',
      description: 'Build private analytics dashboards and internal reporting workflows.',
      pathInRepo: 'skills/private-analytics/SKILL.md',
    });
    const privateTwo = makeSkill({
      id: 'private-2',
      name: 'Private Billing',
      repoId: 'repo-none',
      description: 'Automate private billing reports and reconciliation for finance teams.',
      pathInRepo: 'skills/private-billing/SKILL.md',
    });
    const mitSkill = makeSkill({
      id: 'mit-1',
      name: 'React Dashboard',
      repoId: 'repo-mit',
      category: 'Frontend',
      description: 'Build accessible React dashboards with charts, filters and responsive layouts.',
      license: 'MIT',
      pathInRepo: 'skills/frontend/react-dashboard/SKILL.md',
    });
    const repos = [noneRepo, mitRepo];
    const inputSkills = [privateOne, privateTwo, mitSkill];

    const strict = normalizeCatalog(inputSkills, repos, { now });
    expect(strict.skills.map((skill) => skill.id)).toEqual(['mit-1']);
    expect(strict.stats.totalIn).toBe(3);
    expect(strict.stats.totalOut).toBe(1);
    expect(strict.stats.duplicatesRemoved).toBe(0);
    expect(strict.stats.emptyRemoved).toBe(0);
    expect(strict.stats.ineligibleRepoSkillsRemoved).toBe(2);
    expect(strict.stats.quarantined).toBe(0);
    expect(strict.stats.byCategory.Frontend).toBe(1);
    expect(Object.values(strict.stats.byCategory).reduce((a, b) => a + b, 0)).toBe(1);
    expect(strict.stats.byLicense).toEqual({ MIT: 1 });

    const excludedRepo = strict.repositories.find((repo) => repo.id === 'repo-none');
    const survivingRepo = strict.repositories.find((repo) => repo.id === 'repo-mit');
    expect(excludedRepo?.skillCount).toBe(0);
    expect(excludedRepo?.licenseSpdx).toBeNull();
    expect(excludedRepo?.isEligibleOpenSource).toBe(false);
    expect(survivingRepo?.skillCount).toBe(1);
    expect(survivingRepo?.isEligibleOpenSource).toBe(true);

    const allowed = normalizeCatalog(inputSkills, repos, { allowUnlicensed: true, now });
    expect(allowed.skills.map((skill) => skill.id).sort()).toEqual([
      'mit-1',
      'private-1',
      'private-2',
    ]);
    expect(allowed.stats.totalOut).toBe(3);
    expect(allowed.stats.ineligibleRepoSkillsRemoved).toBe(0);
    expect(Object.values(allowed.stats.byCategory).reduce((a, b) => a + b, 0)).toBe(3);
    expect(allowed.stats.byLicense).toEqual({ MIT: 1, none: 2 });
    const keptPrivateRepo = allowed.repositories.find((repo) => repo.id === 'repo-none');
    expect(keptPrivateRepo?.skillCount).toBe(2);
    expect(keptPrivateRepo?.licenseSpdx).toBeNull();
    expect(keptPrivateRepo?.isEligibleOpenSource).toBe(false);

    const overridden = normalizeCatalog(inputSkills, repos, {
      excludeIneligibleRepos: false,
      now,
    });
    expect(overridden.stats.totalOut).toBe(3);
    expect(overridden.stats.ineligibleRepoSkillsRemoved).toBe(0);
    expect(
      overridden.repositories.find((repo) => repo.id === 'repo-none')?.isEligibleOpenSource,
    ).toBe(false);

    // Inputs are not mutated.
    expect(noneRepo.skillCount).toBe(9);
    expect(inputSkills[0].slug).toBeUndefined();
  });

  it('is deterministic when called twice with the same inputs', () => {
    const repos = [makeRepo({ id: 'repo-a', license: 'MIT' })];
    const first = normalizeCatalog([critical, good, duplicate], repos, { now });
    const second = normalizeCatalog([critical, good, duplicate], repos, { now });

    expect(second.skills.map((skill) => skill.id)).toEqual(first.skills.map((skill) => skill.id));
    expect(second.stats).toEqual(first.stats);
    expect(second.repositories).toEqual(first.repositories);
  });

  it('can retain fallbacks and unlicensed repos when asked', () => {
    const unlicensedRepo = makeRepo({ id: 'repo-c', license: undefined, skillCount: 5 });
    const fallbackOnly = makeSkill({
      id: 'fallback-2',
      repoId: 'repo-c',
      tags: ['fallback'],
      frontmatter: { fallback: true },
      readmeContent: '# Empty\n\nNo skill.',
    });

    const result = normalizeCatalog([fallbackOnly], [unlicensedRepo], {
      dropEmptyFallbacks: false,
      allowUnlicensed: true,
      now,
    });

    expect(result.stats.emptyRemoved).toBe(0);
    expect(result.stats.totalOut).toBe(1);
    expect(result.stats.ineligibleRepoSkillsRemoved).toBe(0);
    const repo = result.repositories[0];
    expect(repo.licenseSpdx).toBeNull();
    expect(repo.isEligibleOpenSource).toBe(false);
    expect(repo.skillCount).toBe(1);
  });
});
