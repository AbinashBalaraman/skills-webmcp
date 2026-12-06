# Catalog Quality Layer

Pure, network-free catalog transforms; inputs are never mutated; `now` pins dates.

## Canonical taxonomy

`inferCategory()` scores `rawCategory`, path segments, name, tags and
description. Container folders (`skills`, `.github`, `providers`,
`composio-skills`, `.claude`, `cli`, `plugin(s)`, `managed-agents`, `.agents`,
`document-skills`) are ignored; low confidence returns `General`.

| Category | Typical signals |
| --- | --- |
| Frontend / Full Stack | react, next.js, vue, css, tailwind, full-stack, MERN |
| Backend / Mobile | api, graphql, django, fastapi, ios, flutter, react native |
| Data & AI / Databases | llm, rag, pytorch, pandas, sql, postgres, mongodb, prisma |
| DevOps & Cloud / Security | docker, kubernetes, terraform, aws, oauth, owasp, jwt |
| Testing / Git & Workflow | vitest, playwright, pytest, git, pull request, code review |
| Design & UX / Documentation | figma, accessibility, typography, readme, api reference |
| 3D & Graphics / Game Development | three.js, webgl, shader, blender, unity, godot |
| Productivity / Marketing | notion, obsidian, calendar, seo, copywriting, campaigns |
| Finance / Blockchain | payments, stripe, invoicing, web3, solidity, smart contract |
| General | no confident match |

Keyword score = weight × field multiplier (name/raw category 3, path/tags 2,
description 1), two hits max per field. Top score below 3 becomes `General`.

## Quality score (0-100)

| Signal | Max | Rule |
| --- | --- | --- |
| bodyWords | 30 | `log10(words+1)/log10(1500)`, frontmatter excluded |
| frontmatter | 12 | 3 each for name, description, version, license |
| description | 10 | linear, saturates at 160 characters |
| headings | 12 | 2 per heading, 6 headings max |
| codeExamples | 10 | 5 per fenced block, 2 blocks max |
| triggers | 8 | 4 frontmatter triggers + 4 "when to use" language |
| pathDepth | 5 | 2 per meaningful path segment, 3 segments max |
| audit | 8 | none 8, unaudited/low 5, medium 2, high/critical 0 |
| license | 5 | allow-listed 5, copyleft 2, missing/unknown 0 |

`qualitySignals` holds each contribution; `qualityScore` is the rounded sum.
`high`/`critical` audits set `quarantined=true` with `audit-severity:*`/`audit-hit:*` reasons.

## Dedupe policy

1. **same-content** — identical `contentHash`, bodies ≥200 chars only.
2. **same-identity** — same `slugify(name)` and same normalized first 160
   description characters; empty names/descriptions never match.

Keep by `qualityScore`, then longer `readmeContent`, then smaller `id`. Pinned
skills are never removed; non-pinned copies point at the best pinned skill.

## License policy

Default allow-list: MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, MPL-2.0,
ISC, Unlicense, CC0-1.0, 0BSD. Aliases are canonicalized; bare `BSD` is
ambiguous. `NOASSERTION`, `None`, `None/Private`, empty and unknown values are
ineligible. GPL/AGPL/LGPL are copyleft and ineligible by default because the
catalog redistributes content, so repos with ineligible verdicts have their
skills excluded unless `allowUnlicensed` or `excludeIneligibleRepos:false`;
kept skills still mark the repo `isEligibleOpenSource=false`. Allow copyleft
via `allowed`; MIT/BSD/Apache/MPL/CC-BY require attribution.

## Sync pipeline contract

```ts
import { normalizeCatalog } from './server/catalog/normalizer.js';
const { skills, repositories, stats } = normalizeCatalog(rawSkills, repos, {
  dropEmptyFallbacks: true, // default
  allowUnlicensed: false,   // strict default
  excludeIneligibleRepos: true, // default: !allowUnlicensed
  now: new Date().toISOString(),
});
// Persist only after inspecting stats.ineligibleRepoSkillsRemoved/quarantined.
// Use skill.contentHash for ETags and idempotent upserts.
```

```ts
normalizeSpdx(raw: string | null | undefined): string | null
evaluateLicense(raw, opts?: { allowed?: string[]; allowUnlicensed?: boolean }): LicenseVerdict
licenseBadge(v: LicenseVerdict): 'verified' | 'unverified' | 'ineligible'
contentHash(content: string): string
slugify(input: string): string
inferCategory(input: { rawCategory?; pathInRepo?; name?; description?; tags? }): string
computeQuality(skill): { score: number; signals: Record<string, number> }
dedupeSkills(skills: AgentSkill[]): { skills: AgentSkill[]; removed: Array<{ id; duplicateOf; reason }> }
normalizeSkill(skill: AgentSkill, repo?: SkillRepository): AgentSkill
normalizeCatalog(skills, repos, opts?: { dropEmptyFallbacks?; allowUnlicensed?; excludeIneligibleRepos?; now? }):
  { skills: AgentSkill[]; repositories: SkillRepository[]; stats: CatalogStats }
```

## Migration notes

- Existing records lack slug/hash/wordCount/quality; one `normalizeCatalog`
  pass backfills them, rewrites repo licenses to SPDX, sets
  `licenseVerifiedAt` from `now`, and recomputes `skillCount`.
- Ineligible repos are `isEligibleOpenSource=false` and their skills are
  excluded by default; `allowUnlicensed`/`excludeIneligibleRepos:false` keep
  them. Fallbacks and critical audits are handled as above. Idempotent.
