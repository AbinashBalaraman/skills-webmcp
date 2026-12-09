// Shared by live ingestion, cache hydration and snapshot generation. This is a
// repository-metadata filter, not a legal clearance or content-security audit.
export const ALLOWED_LICENSES = Object.freeze([
  'MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'MPL-2.0', 'ISC', 'Unlicense',
]);
export const hasAllowedLicense = (spdx) => ALLOWED_LICENSES.includes(spdx);
export const canServeRepository = (repo) =>
  repo?.isEligibleOpenSource === true && hasAllowedLicense(repo.license);

export function filterCatalog(data) {
  if (!Array.isArray(data?.repositories) || !Array.isArray(data?.skills)) {
    throw new TypeError('Expected catalog repositories and skills arrays.');
  }
  const repos = new Map();
  for (const entry of data.repositories) {
    if (!entry || typeof entry.id !== 'string' || !entry.id || repos.has(entry.id)) {
      throw new TypeError('Missing or duplicate repository ID in catalog.');
    }
    const eligible = canServeRepository(entry);
    repos.set(entry.id, {
      ...entry, skillCount: 0, isEligibleOpenSource: eligible,
      ...(!eligible ? { status: 'error', auditNotes: 'Withheld: missing, unapproved or unverified repository license metadata.' } : {}),
    });
  }
  const skills = [];
  const ids = new Set();
  for (const skill of data.skills) {
    const repo = repos.get(skill?.repoId);
    if (!canServeRepository(repo)) continue; // Also excludes orphan records.
    if (typeof skill.id !== 'string' || !skill.id || ids.has(skill.id)) {
      throw new TypeError('Missing or duplicate skill ID in eligible catalog.');
    }
    ids.add(skill.id);
    skills.push(skill);
    repo.skillCount++;
  }
  return { repositories: [...repos.values()], skills };
}
