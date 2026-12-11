/**
 * Pure normalization, classification, quality scoring and dedupe for the
 * GitHub-scraped SKILL.md catalog.
 *
 * The sync pipeline should treat this module as a pure transform:
 *   raw AgentSkill[] + SkillRepository[]
 *     -> normalizeCatalog()
 *     -> normalized, deduped, policy-annotated catalog
 *
 * No network, filesystem, clock or randomness is used. Pass `now` when a
 * deterministic `licenseVerifiedAt` timestamp is required.
 */

import { createHash } from 'node:crypto';
import type { AgentSkill, SkillRepository } from '../../src/types.js';
import { evaluateLicense, normalizeSpdx } from './license-policy.js';

// ---------------------------------------------------------------------------
// Hash / slug helpers
// ---------------------------------------------------------------------------

/** SHA-256 hex digest of the UTF-8 content. */
export function contentHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/** Lowercase, ASCII-only, dash-separated slug, trimmed to 80 characters. */
export function slugify(input: string): string {
  const ascii = (input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (ascii.length <= 80) return ascii;
  return ascii.slice(0, 80).replace(/-+$/g, '');
}

// ---------------------------------------------------------------------------
// Category taxonomy + inference
// ---------------------------------------------------------------------------

export const CATEGORY_TAXONOMY = [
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
] as const;

export type CatalogCategory = (typeof CATEGORY_TAXONOMY)[number];

/**
 * Container folder names that show up in scraped repos but say nothing about
 * what a skill does. They must never become a category on their own.
 */
const NOISE_SEGMENTS = new Set([
  'skills',
  'skill',
  'skillmd',
  'skill-md',
  'skill md',
  'skills-md',
  'github',
  'providers',
  'provider',
  'composio-skills',
  'composio',
  'claude',
  'cli',
  'plugin',
  'plugins',
  'managed-agents',
  'agents',
  'document-skills',
  'node-modules',
  'node_modules',
  'src',
  'dist',
  'build',
  'assets',
  'public',
  'internal',
  'external',
  'shared',
  'common',
  'misc',
  'other',
  'root',
  'repo',
  'repository',
  'catalog',
  'catalog-data',
  'files',
  'file',
]);

function isNoiseSegment(segment: string): boolean {
  const cleaned = segment
    .trim()
    .toLowerCase()
    .replace(/^[.\s_-]+/, '')
    .replace(/\s+/g, '-');
  return NOISE_SEGMENTS.has(cleaned);
}

function normalizeMatchText(input: string): string {
  return (input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function countPhrase(text: string, phrase: string, limit = 2): number {
  if (!text || !phrase) return 0;
  const haystack = ` ${text} `;
  const needle = ` ${phrase} `;
  let count = 0;
  let index = 0;
  while (count < limit) {
    const found = haystack.indexOf(needle, index);
    if (found === -1) break;
    count += 1;
    index = found + needle.length - 1;
  }
  return count;
}

interface CategoryRule {
  category: CatalogCategory;
  keywords: Array<[keyword: string, weight: number]>;
}

/**
 * Keyword weights are the confidence that a single name/path/tag hit really
 * belongs to the category. Multi-word phrases are stronger than generic words.
 */
const CATEGORY_RULES: CategoryRule[] = [
  {
    category: 'Full Stack',
    keywords: [
      ['full stack', 8],
      ['fullstack', 8],
      ['full-stack', 8],
      ['mern stack', 6],
      ['mean stack', 6],
      ['next js', 2],
    ],
  },
  {
    category: 'Frontend',
    keywords: [
      ['frontend', 5],
      ['front end', 5],
      ['react', 3],
      ['react js', 3],
      ['nextjs', 3],
      ['vue', 3],
      ['angular', 3],
      ['svelte', 3],
      ['tailwind', 3],
      ['css', 2],
      ['html', 2],
      ['jsx', 2],
      ['tsx', 2],
      ['ui component', 2],
      ['web components', 3],
      ['responsive design', 2],
      ['web design', 2],
      ['dom', 2],
    ],
  },
  {
    category: 'Backend',
    keywords: [
      ['backend', 5],
      ['back end', 5],
      ['rest api', 3],
      ['graphql', 3],
      ['grpc', 3],
      ['express js', 3],
      ['nestjs', 3],
      ['django', 3],
      ['flask', 3],
      ['fastapi', 3],
      ['laravel', 3],
      ['spring boot', 3],
      ['ruby on rails', 3],
      ['microservices', 3],
      ['message queue', 2],
      ['api endpoint', 2],
      ['server side', 2],
      ['node js', 2],
      ['api', 1],
    ],
  },
  {
    category: 'Mobile',
    keywords: [
      ['mobile', 4],
      ['mobile app', 4],
      ['ios', 4],
      ['android', 4],
      ['swiftui', 4],
      ['react native', 5],
      ['flutter', 4],
      ['jetpack compose', 4],
      ['xcode', 3],
      ['expo', 3],
      ['app store', 2],
      ['play store', 2],
      ['swift', 2],
    ],
  },
  {
    category: 'Data & AI',
    keywords: [
      ['artificial intelligence', 5],
      ['machine learning', 5],
      ['deep learning', 5],
      ['data science', 5],
      ['large language model', 5],
      ['prompt engineering', 4],
      ['fine tuning', 4],
      ['embeddings', 3],
      ['vector database', 3],
      ['retrieval augmented generation', 4],
      ['data pipeline', 3],
      ['data analysis', 3],
      ['data visualization', 3],
      ['analytics', 2],
      ['pytorch', 3],
      ['tensorflow', 3],
      ['pandas', 3],
      ['numpy', 2],
      ['openai', 2],
      ['anthropic', 2],
      ['llm', 3],
      ['rag', 2],
      ['gpt', 2],
      ['ml', 1],
      ['ai', 2],
    ],
  },
  {
    category: 'DevOps & Cloud',
    keywords: [
      ['devops', 5],
      ['docker', 3],
      ['kubernetes', 4],
      ['k8s', 3],
      ['terraform', 4],
      ['ansible', 4],
      ['helm', 3],
      ['aws', 3],
      ['azure', 3],
      ['google cloud', 3],
      ['gcp', 3],
      ['cloud', 2],
      ['ci cd', 3],
      ['continuous integration', 3],
      ['continuous deployment', 3],
      ['github actions', 3],
      ['deployment', 2],
      ['serverless', 3],
      ['vercel', 2],
      ['netlify', 2],
      ['cloudflare', 2],
      ['nginx', 3],
      ['linux', 2],
      ['infrastructure as code', 4],
      ['observability', 3],
      ['monitoring', 2],
      ['sre', 3],
    ],
  },
  {
    category: 'Security',
    keywords: [
      ['security', 5],
      ['cybersecurity', 5],
      ['application security', 5],
      ['authentication', 4],
      ['authorization', 4],
      ['oauth', 4],
      ['jwt', 3],
      ['encryption', 3],
      ['cryptography', 4],
      ['vulnerability', 4],
      ['penetration testing', 5],
      ['pentest', 4],
      ['owasp', 4],
      ['xss', 3],
      ['csrf', 3],
      ['zero trust', 4],
      ['secrets management', 3],
      ['threat modeling', 4],
      ['auth', 2],
    ],
  },
  {
    category: 'Databases',
    keywords: [
      ['database', 4],
      ['databases', 4],
      ['sql', 3],
      ['postgres', 4],
      ['postgresql', 4],
      ['mysql', 4],
      ['sqlite', 4],
      ['mongodb', 4],
      ['redis', 3],
      ['query optimization', 4],
      ['indexing', 2],
      ['prisma', 4],
      ['drizzle orm', 4],
      ['orm', 2],
      ['schema migration', 3],
      ['elasticsearch', 3],
      ['dynamodb', 3],
      ['supabase', 3],
      ['db', 1],
    ],
  },
  {
    category: 'Testing',
    keywords: [
      ['testing', 4],
      ['unit test', 3],
      ['integration test', 3],
      ['end to end test', 4],
      ['e2e', 3],
      ['vitest', 4],
      ['jest', 4],
      ['playwright', 4],
      ['cypress', 4],
      ['pytest', 4],
      ['selenium', 4],
      ['test automation', 4],
      ['tdd', 3],
      ['test coverage', 3],
      ['qa', 2],
      ['test', 1],
    ],
  },
  {
    category: 'Design & UX',
    keywords: [
      ['design system', 4],
      ['design', 3],
      ['ux', 4],
      ['user experience', 4],
      ['figma', 4],
      ['accessibility', 4],
      ['a11y', 3],
      ['typography', 3],
      ['color palette', 3],
      ['wireframe', 3],
      ['user research', 4],
      ['prototyping', 3],
      ['visual design', 4],
      ['ui', 2],
    ],
  },
  {
    category: 'Documentation',
    keywords: [
      ['documentation', 5],
      ['technical writing', 5],
      ['api reference', 4],
      ['readme', 4],
      ['knowledge base', 3],
      ['docstring', 4],
      ['tutorial', 3],
      ['markdown', 3],
      ['docs', 2],
    ],
  },
  {
    category: 'Git & Workflow',
    keywords: [
      ['git workflow', 5],
      ['git', 4],
      ['github', 3],
      ['gitlab', 3],
      ['bitbucket', 3],
      ['pull request', 4],
      ['code review', 4],
      ['commit message', 4],
      ['branching', 3],
      ['merge conflict', 3],
      ['version control', 4],
      ['changelog', 3],
    ],
  },
  {
    category: '3D & Graphics',
    keywords: [
      ['three js', 5],
      ['threejs', 5],
      ['webgl', 4],
      ['shader', 4],
      ['shaders', 4],
      ['blender', 4],
      ['3d modeling', 5],
      ['3d graphics', 5],
      ['3d', 3],
      ['opengl', 4],
      ['vulkan', 4],
      ['gltf', 4],
      ['ray tracing', 4],
      ['texture', 2],
      ['mesh', 2],
      ['graphics', 3],
      ['rendering', 3],
    ],
  },
  {
    category: 'Productivity',
    keywords: [
      ['productivity', 5],
      ['task management', 4],
      ['note taking', 4],
      ['personal assistant', 4],
      ['time management', 4],
      ['workflow automation', 4],
      ['notion', 3],
      ['obsidian', 3],
      ['calendar', 3],
      ['email', 2],
      ['todo', 3],
      ['gtd', 3],
    ],
  },
  {
    category: 'Marketing',
    keywords: [
      ['marketing', 5],
      ['seo', 4],
      ['search engine optimization', 5],
      ['social media', 4],
      ['content marketing', 5],
      ['copywriting', 4],
      ['advertising', 4],
      ['email marketing', 4],
      ['campaign', 3],
      ['growth marketing', 5],
      ['brand strategy', 4],
      ['ads', 2],
    ],
  },
  {
    category: 'Finance',
    keywords: [
      ['finance', 5],
      ['financial', 4],
      ['accounting', 5],
      ['bookkeeping', 5],
      ['invoice', 4],
      ['payments', 4],
      ['payment', 3],
      ['stripe', 3],
      ['billing', 4],
      ['budgeting', 4],
      ['investing', 4],
      ['trading', 4],
      ['stock market', 4],
      ['tax', 3],
      ['payroll', 4],
      ['banking', 4],
    ],
  },
  {
    category: 'Blockchain',
    keywords: [
      ['blockchain', 5],
      ['web3', 5],
      ['solidity', 5],
      ['ethereum', 5],
      ['smart contract', 5],
      ['defi', 4],
      ['nft', 4],
      ['cryptocurrency', 4],
      ['bitcoin', 3],
      ['evm', 3],
      ['hardhat', 4],
      ['foundry', 3],
      ['crypto', 2],
    ],
  },
  {
    category: 'Game Development',
    keywords: [
      ['game development', 6],
      ['game dev', 6],
      ['gamedev', 6],
      ['game design', 5],
      ['gameplay', 4],
      ['unity', 4],
      ['unreal engine', 5],
      ['unreal', 3],
      ['godot', 5],
      ['video game', 5],
      ['roblox', 4],
      ['game', 2],
    ],
  },
];

const CANONICAL_BY_NORMALIZED = new Map<string, CatalogCategory>(
  CATEGORY_TAXONOMY.filter((c) => c !== 'General').map((c) => [normalizeMatchText(c), c]),
);

const RAW_CATEGORY_ALIASES: Record<string, CatalogCategory> = {
  frontend: 'Frontend',
  'front end': 'Frontend',
  'web development': 'Frontend',
  'web dev': 'Frontend',
  backend: 'Backend',
  'back end': 'Backend',
  'full stack': 'Full Stack',
  fullstack: 'Full Stack',
  mobile: 'Mobile',
  'mobile development': 'Mobile',
  'data ai': 'Data & AI',
  'data and ai': 'Data & AI',
  'data science': 'Data & AI',
  'machine learning': 'Data & AI',
  'artificial intelligence': 'Data & AI',
  devops: 'DevOps & Cloud',
  'devops cloud': 'DevOps & Cloud',
  'devops and cloud': 'DevOps & Cloud',
  'cloud infrastructure': 'DevOps & Cloud',
  'infrastructure cloud': 'DevOps & Cloud',
  security: 'Security',
  'cyber security': 'Security',
  database: 'Databases',
  databases: 'Databases',
  'data storage': 'Databases',
  testing: 'Testing',
  'quality assurance': 'Testing',
  design: 'Design & UX',
  'design ux': 'Design & UX',
  'design and ux': 'Design & UX',
  'ui ux': 'Design & UX',
  documentation: 'Documentation',
  docs: 'Documentation',
  'technical writing': 'Documentation',
  git: 'Git & Workflow',
  'git workflow': 'Git & Workflow',
  'version control': 'Git & Workflow',
  '3d': '3D & Graphics',
  '3d graphics': '3D & Graphics',
  graphics: '3D & Graphics',
  productivity: 'Productivity',
  marketing: 'Marketing',
  finance: 'Finance',
  financial: 'Finance',
  blockchain: 'Blockchain',
  web3: 'Blockchain',
  game: 'Game Development',
  gamedev: 'Game Development',
  'game development': 'Game Development',
  general: 'General',
};

/**
 * Infer a canonical category from noisy scraper data. Folder names like
 * `skills`, `.github`, `providers` or `document-skills` are treated as
 * containers and ignored; path segments, name, tags and description are
 * keyword-scored together. Low-confidence results fall back to `General`.
 */
export function inferCategory(input: {
  rawCategory?: string;
  pathInRepo?: string;
  name?: string;
  description?: string;
  tags?: string[];
}): CatalogCategory {
  const rawCategory = input.rawCategory?.trim() ?? '';
  if (rawCategory && !isNoiseSegment(rawCategory)) {
    const normalizedRaw = normalizeMatchText(rawCategory);
    const exact = CANONICAL_BY_NORMALIZED.get(normalizedRaw) ?? RAW_CATEGORY_ALIASES[normalizedRaw];
    if (exact) return exact;
  }

  const rawSegments = (input.pathInRepo ?? '').split(/[\\/]+/).filter(Boolean);
  const pathSegments = rawSegments
    .filter((segment) => !/\.(md|mdx|json|ya?ml|txt)$/i.test(segment))
    .filter((segment) => !isNoiseSegment(segment));

  const fields: Array<{ text: string; multiplier: number }> = [];
  if (rawCategory && !isNoiseSegment(rawCategory)) {
    fields.push({ text: normalizeMatchText(rawCategory), multiplier: 3 });
  }
  if (pathSegments.length) {
    fields.push({ text: normalizeMatchText(pathSegments.join(' ')), multiplier: 2 });
  }
  if (input.name) {
    fields.push({ text: normalizeMatchText(input.name), multiplier: 3 });
  }
  if (input.tags?.length) {
    fields.push({ text: normalizeMatchText(input.tags.join(' ')), multiplier: 2 });
  }
  if (input.description) {
    fields.push({ text: normalizeMatchText(input.description), multiplier: 1 });
  }

  let bestCategory: CatalogCategory = 'General';
  let bestScore = 0;

  for (const rule of CATEGORY_RULES) {
    let score = 0;
    for (const [keyword, weight] of rule.keywords) {
      const normalizedKeyword = normalizeMatchText(keyword);
      if (!normalizedKeyword) continue;
      for (const field of fields) {
        const hits = countPhrase(field.text, normalizedKeyword, 2);
        if (hits > 0) score += weight * hits * field.multiplier;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestCategory = rule.category;
    }
  }

  // Low-confidence text (a lone generic word in a description) stays General.
  return bestScore >= 3 ? bestCategory : 'General';
}

// ---------------------------------------------------------------------------
// Quality scoring
// ---------------------------------------------------------------------------

export interface QualityResult {
  score: number;
  signals: Record<string, number>;
}

function stripFrontmatter(content: string): string {
  return (content ?? '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

function countWords(text: string): number {
  return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'_-]*/gu) ?? []).length;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hasFrontmatterValue(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function roundSignal(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Score a skill from 0-100. Signal keys and maximum contributions:
 *
 *   bodyWords     30  log10 body word count, saturating at 1,500 words
 *   frontmatter   12  3 each for name / description / version / license
 *   description   10  linear on description length, saturating at 160 chars
 *   headings      12  2 per markdown heading, 6 headings max
 *   codeExamples  10  5 per fenced code block, 2 blocks max
 *   triggers       8  4 for frontmatter triggers + 4 for "when to use" body text
 *   pathDepth      5  2 per meaningful path segment, 3 segments max
 *   audit          8  8 clean / 5 unaudited or low / 2 medium / 0 high-critical
 *   license        5  5 allow-listed / 2 copyleft / 0 missing or unknown
 */
export function computeQuality(
  skill: Pick<
    AgentSkill,
    'name' | 'description' | 'readmeContent' | 'frontmatter' | 'tags' | 'pathInRepo' | 'license' | 'audit'
  >,
): QualityResult {
  const body = stripFrontmatter(skill.readmeContent ?? '');
  const words = countWords(body);
  const frontmatter = skill.frontmatter ?? {};

  const bodyWords = roundSignal(
    clamp(words > 0 ? Math.log10(words + 1) / Math.log10(1500) : 0, 0, 1) * 30,
  );

  const frontmatterFields = [
    frontmatter.name,
    frontmatter.description,
    frontmatter.version,
    frontmatter.license,
  ];
  const frontmatterScore = roundSignal(
    frontmatterFields.filter(hasFrontmatterValue).length * 3,
  );

  const descriptionLength = (skill.description ?? '').trim().length;
  const descriptionScore = roundSignal(clamp(descriptionLength / 160, 0, 1) * 10);

  const headingCount = (body.match(/^#{1,6}[ \t]+\S+/gm) ?? []).length;
  const headingsScore = roundSignal(clamp(headingCount * 2, 0, 12));

  const fenceCount = (body.match(/^(?:```|~~~)/gm) ?? []).length;
  const codeBlocks = Math.floor(fenceCount / 2);
  const codeScore = roundSignal(clamp(codeBlocks * 5, 0, 10));

  const frontmatterTriggers =
    frontmatter.triggers ?? frontmatter.trigger ?? frontmatter.when_to_use ?? frontmatter.whenToUse;
  const hasFrontmatterTriggers = Array.isArray(frontmatterTriggers)
    ? frontmatterTriggers.length > 0
    : typeof frontmatterTriggers === 'string' && frontmatterTriggers.trim().length > 0;
  const hasBodyTriggers =
    /\bwhen to use\b|\buse (?:this|the skill) when\b|\btrigger(?:s|ed)?\b|\bactivation\b|\binvoke (?:this|the)\b/i.test(
      body,
    );
  const triggerScore = roundSignal((hasFrontmatterTriggers ? 4 : 0) + (hasBodyTriggers ? 4 : 0));

  const pathSegments = (skill.pathInRepo ?? '')
    .split(/[\\/]+/)
    .filter(Boolean)
    .filter((segment) => !/\.(md|mdx|json|ya?ml|txt)$/i.test(segment))
    .filter((segment) => !isNoiseSegment(segment));
  const pathDepthScore = roundSignal(clamp(pathSegments.length * 2, 0, 5));

  const severity = skill.audit?.severity;
  const auditScore =
    severity === 'none' ? 8 : severity === 'low' ? 5 : severity === 'medium' ? 2 : severity ? 0 : 5;

  const verdict = evaluateLicense(skill.license);
  let licenseScore = 0;
  if (verdict.eligible) licenseScore = 5;
  else if (verdict.spdx && /^(A?GPL|LGPL)-|^CC-BY-SA/i.test(verdict.spdx)) licenseScore = 2;

  const signals: Record<string, number> = {
    bodyWords,
    frontmatter: frontmatterScore,
    description: descriptionScore,
    headings: headingsScore,
    codeExamples: codeScore,
    triggers: triggerScore,
    pathDepth: pathDepthScore,
    audit: auditScore,
    license: licenseScore,
  };

  const score = clamp(
    Math.round(Object.values(signals).reduce((sum, value) => sum + value, 0)),
    0,
    100,
  );

  return { score, signals };
}

// ---------------------------------------------------------------------------
// Dedupe
// ---------------------------------------------------------------------------

export interface DedupeResult {
  skills: AgentSkill[];
  removed: Array<{
    id: string;
    duplicateOf: string;
    reason: 'same-content' | 'same-identity';
  }>;
}

function contentLength(skill: AgentSkill): number {
  return (skill.readmeContent ?? '').length;
}

function pickBest(a: AgentSkill, b: AgentSkill): AgentSkill {
  const qualityA = a.qualityScore ?? 0;
  const qualityB = b.qualityScore ?? 0;
  if (qualityA !== qualityB) return qualityA > qualityB ? a : b;
  const lengthA = contentLength(a);
  const lengthB = contentLength(b);
  if (lengthA !== lengthB) return lengthA > lengthB ? a : b;
  return a.id <= b.id ? a : b;
}

function pickBestOf(group: AgentSkill[]): AgentSkill {
  return group.reduce(pickBest);
}

function identityText(value: string): string {
  return normalizeMatchText(value);
}

/**
 * Remove duplicates in two passes:
 *   1. identical contentHash (content shorter than 200 chars is ignored);
 *   2. same normalized name + same normalized first 160 description chars.
 *
 * The best copy wins by qualityScore, then content length, then lexicographic
 * id. Pinned skills are never removed; when a group contains pins, every pin
 * survives and non-pinned duplicates point at the best pin.
 */
export function dedupeSkills(skills: AgentSkill[]): DedupeResult {
  const removed: DedupeResult['removed'] = [];
  const removedRefs = new Set<AgentSkill>();

  const removeGroup = (
    group: AgentSkill[],
    reason: 'same-content' | 'same-identity',
  ): void => {
    if (group.length < 2) return;
    const pinned = group.filter((skill) => skill.isPinnedDirectTool);
    const survivor = pickBestOf(pinned.length > 0 ? pinned : group);

    for (const skill of group) {
      if (skill.isPinnedDirectTool) continue;
      if (skill === survivor) continue;
      removed.push({ id: skill.id, duplicateOf: survivor.id, reason });
      removedRefs.add(skill);
    }
  };

  // Pass 1 — identical bytes.
  const byContent = new Map<string, AgentSkill[]>();
  for (const skill of skills) {
    const content = skill.readmeContent ?? '';
    if (content.length < 200) continue;
    const hash = skill.contentHash || contentHash(content);
    const group = byContent.get(hash);
    if (group) group.push(skill);
    else byContent.set(hash, [skill]);
  }
  for (const group of byContent.values()) removeGroup(group, 'same-content');

  const afterContent = skills.filter((skill) => !removedRefs.has(skill));

  // Pass 2 — same identity across the catalog.
  const byIdentity = new Map<string, AgentSkill[]>();
  for (const skill of afterContent) {
    const nameKey = slugify(skill.name ?? '');
    const descriptionKey = identityText((skill.description ?? '').slice(0, 160)).slice(0, 160);
    if (!nameKey || !descriptionKey) continue;
    const key = `${nameKey}\u0000${descriptionKey}`;
    const group = byIdentity.get(key);
    if (group) group.push(skill);
    else byIdentity.set(key, [skill]);
  }
  for (const group of byIdentity.values()) removeGroup(group, 'same-identity');

  return {
    skills: skills.filter((skill) => !removedRefs.has(skill)),
    removed,
  };
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

function normalizeTags(tags: string[] | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags ?? []) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().toLowerCase();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
  }
  return result;
}

/**
 * Return a NEW, normalized AgentSkill. The input is never mutated.
 */
export function normalizeSkill(skill: AgentSkill, repo?: SkillRepository): AgentSkill {
  const content = skill.readmeContent ?? '';
  const frontmatter = { ...(skill.frontmatter ?? {}) };

  const license = normalizeSpdx(
    repo?.licenseSpdx ?? repo?.license ?? frontmatter.license ?? skill.license,
  );

  const pathBasename = (skill.pathInRepo ?? '')
    .split(/[\\/]+/)
    .filter(Boolean)
    .pop()
    ?.replace(/\.[^.]+$/, '');
  const slug =
    slugify(skill.name ?? '') || slugify(pathBasename ?? '') || slugify(skill.id) || 'skill';

  const tags = normalizeTags(skill.tags);
  const category = inferCategory({
    rawCategory: skill.category,
    pathInRepo: skill.pathInRepo,
    name: skill.name,
    description: skill.description,
    tags,
  });

  const quarantineReasons = new Set(
    (skill.quarantineReasons ?? []).filter((reason) => typeof reason === 'string' && reason.trim()),
  );
  let quarantined = Boolean(skill.quarantined);
  const severity = skill.audit?.severity;
  if (severity === 'high' || severity === 'critical') {
    quarantined = true;
    quarantineReasons.add(`audit-severity:${severity}`);
    for (const hit of skill.audit?.hits ?? []) {
      if (hit?.category) quarantineReasons.add(`audit-hit:${hit.category.toLowerCase()}`);
    }
  }

  const normalized: AgentSkill = {
    ...skill,
    slug,
    contentHash: contentHash(content),
    wordCount: countWords(stripFrontmatter(content)),
    category,
    tags,
    license,
    quarantined,
    quarantineReasons: [...quarantineReasons],
    frontmatter,
    tools: Array.isArray(skill.tools) ? [...skill.tools] : [],
    compatibility: Array.isArray(skill.compatibility) ? [...skill.compatibility] : [],
  };

  const quality = computeQuality(normalized);
  normalized.qualityScore = quality.score;
  normalized.qualitySignals = quality.signals;

  return normalized;
}

// ---------------------------------------------------------------------------
// Catalog pipeline
// ---------------------------------------------------------------------------

export interface CatalogStats {
  totalIn: number;
  totalOut: number;
  duplicatesRemoved: number;
  emptyRemoved: number;
  ineligibleRepoSkillsRemoved: number;
  quarantined: number;
  byCategory: Record<string, number>;
  byLicense: Record<string, number>;
  avgQuality: number;
}

export interface NormalizeCatalogResult {
  skills: AgentSkill[];
  repositories: SkillRepository[];
  stats: CatalogStats;
}

/**
 * Full catalog transform: resolve repository license verdicts, normalize, drop
 * empty fallbacks, dedupe, exclude skills from ineligible repos when required,
 * then recompute repository counts and stats.
 */
export function normalizeCatalog(
  skills: AgentSkill[],
  repos: SkillRepository[],
  opts: {
    dropEmptyFallbacks?: boolean;
    allowUnlicensed?: boolean;
    excludeIneligibleRepos?: boolean;
    now?: string;
  } = {},
): NormalizeCatalogResult {
  const dropEmptyFallbacks = opts.dropEmptyFallbacks ?? true;
  const allowUnlicensed = opts.allowUnlicensed ?? false;

  // Repository verdicts are strict and resolved before any skill is accepted:
  // allowUnlicensed permits inclusion, but does not make a repo open source.
  const repoVerdicts = new Map(
    repos.map((repo) => [
      repo.id,
      evaluateLicense(repo.licenseSpdx ?? repo.license),
    ]),
  );
  const excludeIneligibleRepos = opts.excludeIneligibleRepos ?? !allowUnlicensed;

  const repoById = new Map(repos.map((repo) => [repo.id, repo]));
  const normalized: AgentSkill[] = [];
  let emptyRemoved = 0;

  for (const skill of skills) {
    const repo = repoById.get(skill.repoId);
    const next = normalizeSkill(skill, repo);

    const tags = new Set((next.tags ?? []).map((tag) => tag.toLowerCase()));
    const isFallback = tags.has('no-skill-md') || tags.has('fallback');
    const isSyntheticFallback = next.frontmatter?.fallback === true;

    // A repository that contains no SKILL.md gets one synthesized placeholder.
    // Drop it regardless of body length: it is not an instruction file and must
    // never be served as a resource.
    if (dropEmptyFallbacks && (isFallback || isSyntheticFallback)) {
      emptyRemoved += 1;
      continue;
    }
    normalized.push(next);
  }

  const deduped = dedupeSkills(normalized);

  // Redistribution safety: drop skills whose repository is not license-eligible.
  let catalogSkills = deduped.skills;
  let ineligibleRepoSkillsRemoved = 0;
  if (excludeIneligibleRepos) {
    catalogSkills = [];
    for (const skill of deduped.skills) {
      if (repoVerdicts.get(skill.repoId)?.eligible) {
        catalogSkills.push(skill);
      } else {
        ineligibleRepoSkillsRemoved += 1;
      }
    }
  }

  const byCategory: Record<string, number> = {};
  for (const category of CATEGORY_TAXONOMY) byCategory[category] = 0;

  const byLicense: Record<string, number> = {};
  let qualitySum = 0;

  for (const skill of catalogSkills) {
    byCategory[skill.category] = (byCategory[skill.category] ?? 0) + 1;
    const licenseKey = skill.license ?? 'none';
    byLicense[licenseKey] = (byLicense[licenseKey] ?? 0) + 1;
    qualitySum += skill.qualityScore ?? 0;
  }

  const sortedByLicense: Record<string, number> = {};
  for (const key of Object.keys(byLicense).sort()) sortedByLicense[key] = byLicense[key];

  const skillCounts = new Map<string, number>();
  for (const skill of catalogSkills) {
    skillCounts.set(skill.repoId, (skillCounts.get(skill.repoId) ?? 0) + 1);
  }

  const repositories = repos.map((repo) => {
    const verdict = repoVerdicts.get(repo.id)!;
    return {
      ...repo,
      skillCount: skillCounts.get(repo.id) ?? 0,
      licenseSpdx: verdict.spdx,
      isEligibleOpenSource: verdict.eligible,
      ...(opts.now ? { licenseVerifiedAt: opts.now } : {}),
    } satisfies SkillRepository;
  });

  const stats: CatalogStats = {
    totalIn: skills.length,
    totalOut: catalogSkills.length,
    duplicatesRemoved: deduped.removed.length,
    emptyRemoved,
    ineligibleRepoSkillsRemoved,
    quarantined: catalogSkills.filter((skill) => skill.quarantined).length,
    byCategory,
    byLicense: sortedByLicense,
    avgQuality:
      catalogSkills.length > 0
        ? Math.round((qualitySum / catalogSkills.length) * 10) / 10
        : 0,
  };

  return { skills: catalogSkills, repositories, stats };
}
