/**
 * License policy for the public skill catalog.
 *
 * The catalog redistributes scraped SKILL.md content inside a permissively
 * licensed product, so the default policy is strict:
 *   - only well-known permissive SPDX licenses are eligible;
 *   - missing / unknown licenses are ineligible;
 *   - copyleft licenses are ineligible unless explicitly allow-listed.
 *
 * Everything here is pure and synchronous so it can run inside the sync
 * pipeline, API handlers and tests without side effects.
 */

/** Permissive licenses accepted by default. Keep in sync with docs/CATALOG.md. */
export const DEFAULT_ALLOWED_SPDX = [
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'MPL-2.0',
  'ISC',
  'Unlicense',
  'CC0-1.0',
  '0BSD',
];

export interface LicenseVerdict {
  eligible: boolean;
  spdx: string | null;
  reason: string;
  requiresAttribution: boolean;
}

/**
 * Values GitHub (and our scraper) use when there is no usable license.
 * These are deliberately normalized to `null` rather than passed through as
 * fake SPDX identifiers.
 */
const UNLICENSED_SENTINELS = new Set([
  '',
  'noassertion',
  'none',
  'none/private',
  'no license',
  'no licence',
  'unlicensed',
  'unknown',
  'other',
  'proprietary',
]);

/**
 * Aliases seen in the wild (GitHub license names, package.json strings and
 * hand-written frontmatter). Keys are lowercased and whitespace-collapsed.
 */
const SPDX_ALIASES: Record<string, string> = {
  // MIT
  mit: 'MIT',
  'mit license': 'MIT',
  'mit licence': 'MIT',
  'mit-style': 'MIT',
  expat: 'MIT',

  // Apache
  'apache-2.0': 'Apache-2.0',
  'apache 2.0': 'Apache-2.0',
  'apache-2': 'Apache-2.0',
  'apache 2': 'Apache-2.0',
  'apache2': 'Apache-2.0',
  'apache license 2.0': 'Apache-2.0',
  'apache license, version 2.0': 'Apache-2.0',
  'apache software license': 'Apache-2.0',
  'apache license version 2.0': 'Apache-2.0',

  // BSD — only map when the clause count is unambiguous. Bare "BSD" stays raw.
  'bsd-2-clause': 'BSD-2-Clause',
  'bsd 2-clause': 'BSD-2-Clause',
  'bsd 2 clause': 'BSD-2-Clause',
  'bsd-2': 'BSD-2-Clause',
  'simplified bsd': 'BSD-2-Clause',
  'freebsd license': 'BSD-2-Clause',
  'bsd-3-clause': 'BSD-3-Clause',
  'bsd 3-clause': 'BSD-3-Clause',
  'bsd 3 clause': 'BSD-3-Clause',
  'bsd-3': 'BSD-3-Clause',
  'new bsd': 'BSD-3-Clause',
  'modified bsd': 'BSD-3-Clause',

  // Mozilla
  'mpl-2.0': 'MPL-2.0',
  'mpl 2.0': 'MPL-2.0',
  'mozilla public license 2.0': 'MPL-2.0',

  // Small permissive licenses
  isc: 'ISC',
  'isc license': 'ISC',
  unlicense: 'Unlicense',
  'the unlicense': 'Unlicense',
  'cc0-1.0': 'CC0-1.0',
  'cc0 1.0': 'CC0-1.0',
  cc0: 'CC0-1.0',
  'creative commons zero v1.0 universal': 'CC0-1.0',
  '0bsd': '0BSD',
  'zero-clause bsd': '0BSD',
  'zero clause bsd': '0BSD',
  wtfpl: 'WTFPL',
  zlib: 'Zlib',
  'zlib license': 'Zlib',

  // GPL family — canonicalized to explicit `-only` identifiers.
  'gpl-3.0': 'GPL-3.0-only',
  'gpl 3.0': 'GPL-3.0-only',
  'gpl-3': 'GPL-3.0-only',
  gplv3: 'GPL-3.0-only',
  'gpl-3.0-only': 'GPL-3.0-only',
  'gnu gpl v3': 'GPL-3.0-only',
  'gnu general public license v3.0': 'GPL-3.0-only',
  'gpl-3.0+': 'GPL-3.0-or-later',
  'gpl-3.0-or-later': 'GPL-3.0-or-later',
  'gplv3+': 'GPL-3.0-or-later',
  'gpl-2.0': 'GPL-2.0-only',
  'gpl 2.0': 'GPL-2.0-only',
  'gpl-2': 'GPL-2.0-only',
  gplv2: 'GPL-2.0-only',
  'gpl-2.0-only': 'GPL-2.0-only',
  'gpl-2.0+': 'GPL-2.0-or-later',
  'gpl-2.0-or-later': 'GPL-2.0-or-later',
  'agpl-3.0': 'AGPL-3.0-only',
  'agpl 3.0': 'AGPL-3.0-only',
  agplv3: 'AGPL-3.0-only',
  'agpl-3.0-only': 'AGPL-3.0-only',
  'agpl-3.0+': 'AGPL-3.0-or-later',
  'agpl-3.0-or-later': 'AGPL-3.0-or-later',
  'lgpl-3.0': 'LGPL-3.0-only',
  'lgpl 3.0': 'LGPL-3.0-only',
  lgplv3: 'LGPL-3.0-only',
  'lgpl-3.0-only': 'LGPL-3.0-only',
  'lgpl-3.0+': 'LGPL-3.0-or-later',
  'lgpl-3.0-or-later': 'LGPL-3.0-or-later',
  'lgpl-2.1': 'LGPL-2.1-only',
  'lgpl 2.1': 'LGPL-2.1-only',
  'lgpl-2.1-only': 'LGPL-2.1-only',
  'lgpl-2.1+': 'LGPL-2.1-or-later',
  'lgpl-2.1-or-later': 'LGPL-2.1-or-later',

  // Creative Commons attribution variants (not in the default allow-list).
  'cc-by-4.0': 'CC-BY-4.0',
  'cc by 4.0': 'CC-BY-4.0',
  'creative commons attribution 4.0 international': 'CC-BY-4.0',
  'cc-by-3.0': 'CC-BY-3.0',
  'cc by 3.0': 'CC-BY-3.0',
  'cc-by-sa-4.0': 'CC-BY-SA-4.0',
  'cc by sa 4.0': 'CC-BY-SA-4.0',
};

function cleanKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[.,;:]+$/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Normalize a human-entered license string to an SPDX identifier.
 * Returns `null` for missing/placeholder values and the trimmed raw value for
 * identifiers we do not recognize.
 */
export function normalizeSpdx(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return null;

  const key = cleanKey(trimmed);
  if (UNLICENSED_SENTINELS.has(key)) return null;

  const direct = SPDX_ALIASES[key];
  if (direct) return direct;

  // "MIT License." / "Apache License 2.0" after suffix stripping.
  const withoutSuffix = key.replace(/[ ](license|licence)$/, '');
  if (withoutSuffix !== key) {
    const suffixed = SPDX_ALIASES[withoutSuffix];
    if (suffixed) return suffixed;
  }

  // Generic GPL family normalization, e.g. "GPLv2", "AGPL 3", "LGPL-2.1+".
  const family = key.match(/^(a?gpl|lgpl)[- ]?v?([23])(?:\.(\d))?([- ]?(?:only|or-later)|\+)?$/);
  if (family) {
    const prefix = family[1].toUpperCase();
    const version = family[3] ? `${family[2]}.${family[3]}` : family[2] === '3' ? '3.0' : '2.0';
    const suffix = /or-later|\+/.test(family[4] || '') ? 'or-later' : 'only';
    return `${prefix}-${version}-${suffix}`;
  }

  return trimmed;
}

function isCopyleft(spdx: string): boolean {
  return /^(A?GPL|LGPL)-/i.test(spdx) || /^CC-BY-SA/i.test(spdx);
}

function requiresAttribution(spdx: string): boolean {
  if (/^(MIT|ISC)$/.test(spdx)) return true;
  if (/^(BSD-|Apache-|MPL-)/.test(spdx)) return true;
  if (/^CC-BY/i.test(spdx)) return true;
  if (/^(A?GPL|LGPL)-/i.test(spdx)) return true;
  return false;
}

/**
 * Evaluate a raw license string against the catalog policy.
 *
 * Defaults are intentionally strict: unlicensed content is rejected and
 * copyleft is rejected. Pass `allowUnlicensed` for private/custom catalogs and
 * `allowed` to extend (or replace) the SPDX allow-list.
 */
export function evaluateLicense(
  raw: string | null | undefined,
  opts: { allowed?: string[]; allowUnlicensed?: boolean } = {},
): LicenseVerdict {
  const allowUnlicensed = opts.allowUnlicensed ?? false;
  const allowedSource = opts.allowed ?? DEFAULT_ALLOWED_SPDX;
  const allowed = new Set(
    allowedSource.map((entry) => normalizeSpdx(entry) ?? entry.trim()).filter(Boolean),
  );

  const spdx = normalizeSpdx(raw);

  if (!spdx) {
    if (allowUnlicensed) {
      return {
        eligible: true,
        spdx: null,
        reason: 'No license detected; allowed because allowUnlicensed is enabled for this catalog.',
        requiresAttribution: false,
      };
    }
    const label = raw?.trim() || 'no license';
    return {
      eligible: false,
      spdx: null,
      reason: `No recognized license (${label}). Strict catalog policy requires an allow-listed SPDX license.`,
      requiresAttribution: false,
    };
  }

  if (allowed.has(spdx)) {
    return {
      eligible: true,
      spdx,
      reason: `${spdx} is explicitly allowed by the active license policy.`,
      requiresAttribution: requiresAttribution(spdx),
    };
  }

  if (isCopyleft(spdx)) {
    return {
      eligible: false,
      spdx,
      reason: `${spdx} is copyleft/share-alike; the catalog redistributes content inside a permissively licensed product, so it is not eligible unless explicitly allow-listed.`,
      requiresAttribution: true,
    };
  }

  return {
    eligible: false,
    spdx,
    reason: `${spdx} is not in the catalog SPDX allow-list.`,
    requiresAttribution: requiresAttribution(spdx),
  };
}

/** Trust badge used by the UI and API filters. */
export function licenseBadge(v: LicenseVerdict): 'verified' | 'unverified' | 'ineligible' {
  if (!v.eligible) return 'ineligible';
  return v.spdx ? 'verified' : 'unverified';
}
