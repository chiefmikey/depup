/**
 * Red when too much of the catalogue cannot be published. A factory run stays
 * green while packages fail their own checks, so this measures the outcome: the
 * share of packages whose latest version has failed and never published.
 *
 *   node scripts/factory-health.mjs [--max-share 0.08]
 */
import { parseArgs } from 'node:util';

import semver from 'semver';

import { PackageSyncer } from './cron-sync.mjs';
import { isLivingFailure } from './utilities.mjs';

export const MAX_BLOCKED_SHARE = 0.08;

export function blockedPackages(existing) {
  return existing
    .filter(({ integrityData }) => {
      const latest = Object.keys(integrityData ?? {})
        .filter((version) => semver.valid(version))
        .toSorted(semver.rcompare)[0];
      const revisions = Object.values(integrityData?.[latest] ?? {});
      return (
        !revisions.some((revision) => revision?.status === 'published') &&
        revisions.some((revision) => isLivingFailure(revision))
      );
    })
    .map(({ name }) => name);
}

/** One line and whether it is healthy. An empty catalogue is not healthy. */
export function judge(existing, maxShare = MAX_BLOCKED_SHARE) {
  const blocked = blockedPackages(existing);
  const share = existing.length === 0 ? 1 : blocked.length / existing.length;
  return {
    healthy: share <= maxShare,
    line: `${blocked.length} of ${existing.length} packages cannot publish their latest version (${(share * 100).toFixed(1)}%, limit ${(maxShare * 100).toFixed(1)}%) ${blocked.slice(0, 8).join(' ')}`.trim(),
  };
}

async function main() {
  const { values } = parseArgs({
    options: { 'max-share': { type: 'string' } },
  });
  const existing = await new PackageSyncer().getExistingPackages();
  const { healthy, line } = judge(
    existing,
    Number(values['max-share'] ?? MAX_BLOCKED_SHARE),
  );
  console.log(line);
  process.exitCode = healthy ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
