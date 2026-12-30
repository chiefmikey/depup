/**
 * What to publish when the newest dependencies make a package behave worse than
 * upstream ships it: the same package with the breaking bumps held at the range
 * upstream declares, or with every bump held if that is not enough.
 *
 * `held` records are { [dependency]: { kept, tried } }: the upstream range that
 * was kept and the bump that was tried and given up.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

import chalk from 'chalk';
import semver from 'semver';

const PACKAGE_JSON = 'package.json';
// The callers kill a run at `timeout`, and a killed run is never recorded. Past
// this share of it no further attempt starts, so the failure is recorded.
const ATTEMPT_BUDGET_SHARE = 0.4;

/**
 * True when a bump leaves what upstream's range promises: a new major, or for
 * 0.x a new minor. A range that already admits the new version is not breaking,
 * because upstream itself installs that version.
 */
export function isBreakingBump({ from, to }) {
  const target = semver.coerce(to)?.version;
  const current = semver.coerce(from)?.version;
  return (
    !semver.satisfies(target, from) && !semver.satisfies(target, `^${current}`)
  );
}

// What each attempt holds, least first.
const RUNGS = [
  { holds: isBreakingBump, label: 'breaking bumps held' },
  { holds: () => true, label: 'all bumps held' },
];

/** The `held` record for the changes that were given up. */
export function describeHeld(changes) {
  return Object.fromEntries(
    changes.map(({ depName, from, to }) => [
      depName,
      { kept: from, tried: to },
    ]),
  );
}

// Make the candidate (its bump result and manifest) say exactly what is applied.
function applyHeld({ bumpResult, packageJson }, changes, heldChanges) {
  const held = new Set(heldChanges);
  bumpResult.changes = changes.filter((change) => !held.has(change));
  bumpResult.updatedCount = bumpResult.changes.length;
  bumpResult.held = describeHeld(heldChanges);
  // The next copy is a fresh one, see own-version.mjs.
  delete bumpResult.originalVersionIn;
  for (const change of changes) {
    packageJson.dependencies[change.depName] = held.has(change)
      ? change.from
      : change.to;
  }
}

// Put a clean copy of the candidate in place: the last attempt left its installs
// behind, and ran code that could write into the package.
async function renewCopy(pipeline, context, candidate) {
  const { packageJson, targetDirectory } = candidate;
  await fs.rm(targetDirectory, { force: true, recursive: true });
  await pipeline.downloadPackage(
    context.upstreamSpec,
    targetDirectory,
    context.timeout,
  );
  await pipeline.removeNpmrc(targetDirectory);
  await fs.writeFile(
    path.join(targetDirectory, PACKAGE_JSON),
    JSON.stringify(packageJson, undefined, 2),
  );
}

/**
 * Find the first set of held bumps that `test` gives a verdict, and return that
 * verdict. The candidate's bump result and manifest then describe that set. With
 * no verdict they are the full bump again, so the failed revision records what
 * was tried.
 */
export async function judgeWithHeldBumps(pipeline, context, candidate, test) {
  const { changes } = candidate.bumpResult;
  const deadline = context.startedAt + context.timeout * ATTEMPT_BUDGET_SHARE;
  let heldCount = 0;
  for (const { holds, label } of RUNGS) {
    const heldChanges = changes.filter((change) => holds(change));
    // Holding no more than the last attempt did would repeat it.
    const isNewAttempt = heldChanges.length > heldCount;
    if (isNewAttempt && Date.now() >= deadline) {
      console.warn(chalk.yellow(`No time left to retry with ${label}`));
    } else if (isNewAttempt) {
      heldCount = heldChanges.length;
      console.log(chalk.cyan(`Retrying with ${label} (${heldCount})`));
      applyHeld(candidate, changes, heldChanges);
      await renewCopy(pipeline, context, candidate);
      const verdict = await test();
      if (verdict) {
        return verdict;
      }
    }
  }
  applyHeld(candidate, changes, []);
  return null;
}

/**
 * [name, version] for every dependency of a processed revision, where a held
 * dependency counts as the bump that was tried. Without that a held dependency
 * is out of date on every run, and the same revision is published forever.
 */
export function comparableDependencies({ dependencies, depup }) {
  const held = depup?.held ?? {};
  return Object.entries(dependencies ?? {}).map(([name, range]) => [
    name,
    Object.hasOwn(held, name) ? (held[name]?.tried ?? range) : range,
  ]);
}

/** Markdown lines listing what was held; none when nothing was. */
export function heldTable(held) {
  const entries = Object.entries(held ?? {});
  if (entries.length === 0) {
    return [];
  }
  return [
    'These stay at the range the original declares, because the package stopped',
    'working when they were updated:',
    '',
    '| Dependency | Kept | Not applied |',
    '|------------|------|-------------|',
    ...entries
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([name, { kept, tried }]) => `| ${name} | ${kept} | ${tried} |`),
  ];
}
