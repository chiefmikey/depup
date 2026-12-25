import { promises as fs, realpathSync } from 'node:fs';
import path from 'node:path';

// Environment variable names that carry a credential (NPM_TOKEN, GITHUB_TOKEN,
// GH_TOKEN, BOT_PAT, GPG_PRIVATE_KEY, ACTIONS_RUNTIME_TOKEN, npm_config_*
// _authToken / _auth, ...). Matched by name so a newly added secret is
// covered without touching a list.
const CREDENTIAL_ENVIRONMENT_PATTERN =
  /token|secret|passw(?:or)?d|credential|private_?key|(?:^|_)(?:auth|pat)$/iu;
// GitHub Actions workflow-command files: code that can append to them can
// poison later workflow steps.
const WORKFLOW_FILE_ENVIRONMENT_NAMES = new Set([
  'GITHUB_ENV',
  'GITHUB_OUTPUT',
  'GITHUB_PATH',
  'GITHUB_STATE',
  'GITHUB_STEP_SUMMARY',
]);

// One registry name segment (a scope or a bare name): URL-safe characters
// only, no leading '-', '.' or '_'. Uppercase is allowed because legacy
// packages (e.g. JSONStream) still exist.
const REGISTRY_SEGMENT_PATTERN = /^[\dA-Za-z~][\w.~-]*$/u;
// npm-package-arg resolves a bare (unscoped) name with one of these suffixes as
// a path on the local disk, not a registry lookup.
const FILE_NAME_PATTERN = /\.(?:tar|tar\.gz|tgz)$/iu;

/**
 * Registry package name: `name` or `@scope/name`. Shared by the build
 * pipeline (depup.mjs) and the dependency-free staged-publish modules, which
 * re-check every name that arrives through an artifact.
 */
export function isRegistryName(name) {
  if (typeof name !== 'string' || name.length > 214) {
    return false;
  }
  if (!name.startsWith('@')) {
    return REGISTRY_SEGMENT_PATTERN.test(name) && !FILE_NAME_PATTERN.test(name);
  }
  const parts = name.slice(1).split('/');
  return (
    parts.length === 2 &&
    parts.every((part) => REGISTRY_SEGMENT_PATTERN.test(part))
  );
}

/**
 * Copy of an environment without credential variables or GitHub Actions
 * workflow-command files, for child processes that run untrusted code (or
 * that only need non-secret configuration). Always returns a fresh object.
 */
export function buildSanitizedEnvironment(environment) {
  return Object.fromEntries(
    Object.entries(environment).filter(
      ([name]) =>
        !CREDENTIAL_ENVIRONMENT_PATTERN.test(name) &&
        !WORKFLOW_FILE_ENVIRONMENT_NAMES.has(name),
    ),
  );
}

/**
 * Flatten a scoped package name for use in the @depup namespace.
 * @nestjs/common -> nestjs__common, express -> express
 */
export function flattenPackageName(packageName) {
  return packageName.startsWith('@')
    ? packageName.slice(1).replace(/\//u, '__')
    : packageName;
}

function isStrictInteger(value) {
  return /^\d+$/u.test(value);
}

/**
 * Delete the given revision entries of one base version from integrity.json
 * so it doesn't keep data for revisions that no longer exist on disk.
 * Non-fatal: any read/parse/write problem is ignored.
 */
export async function pruneIntegrityEntries(
  packageDirectory,
  versionKey,
  revisionKeys,
) {
  if (revisionKeys.length === 0) {
    return;
  }
  try {
    const integrityFile = path.join(packageDirectory, 'integrity.json');
    const integrity = JSON.parse(await fs.readFile(integrityFile));
    if (
      typeof integrity !== 'object' ||
      integrity === null ||
      !integrity[versionKey]
    ) {
      return;
    }
    for (const revKey of revisionKeys) {
      delete integrity[versionKey][revKey];
    }
    await fs.writeFile(integrityFile, JSON.stringify(integrity, undefined, 2));
  } catch {
    // Non-fatal
  }
}

/**
 * True when this module is the process entry point. Compares realpaths so a
 * symlinked invocation path (npx/bin links) still runs the CLI instead of
 * silently exiting 0.
 */
export function isEntryPoint(moduleFilename, entry = process.argv[1]) {
  if (!entry || !moduleFilename) {
    return false;
  }
  try {
    return realpathSync(entry) === realpathSync(moduleFilename);
  } catch {
    return entry === moduleFilename;
  }
}

/**
 * True when an earlier revision of this base version failed (publish or a
 * flaky verification run) and no revision of it ever reached npm. The caller
 * has already refused to publish a currently failing revision. Without this, the retry revision has no
 * dependency changes, is recorded as 'skipped', and the version stays
 * unpublished forever. Missing or corrupt integrity.json means no extra
 * publish.
 */
export async function hasUnpublishedFailedRevision(
  packageDirectory,
  baseVersion,
) {
  if (!packageDirectory || !baseVersion) {
    return false;
  }
  try {
    const data = await fs.readFile(
      path.join(packageDirectory, 'integrity.json'),
    );
    const integrity = JSON.parse(data);
    const versionEntry =
      integrity !== null && typeof integrity === 'object'
        ? integrity[baseVersion]
        : undefined;
    if (
      versionEntry === null ||
      typeof versionEntry !== 'object' ||
      Array.isArray(versionEntry)
    ) {
      return false;
    }
    const revisions = Object.values(versionEntry).filter(
      (entry) => entry !== null && typeof entry === 'object',
    );
    return (
      !revisions.some((entry) => entry.status === 'published') &&
      revisions.some((entry) => entry.status === 'failed')
    );
  } catch {
    // Missing or corrupt integrity.json -- do not force a publish
    return false;
  }
}

/**
 * True when integrity.json data ({ [version]: { [revision]: { status } } })
 * records at least one revision that reached npm. 'skipped' (nothing to bump)
 * and 'failed' revisions never did.
 */
export function hasPublishedRevision(integrityData) {
  if (
    integrityData === null ||
    typeof integrityData !== 'object' ||
    Array.isArray(integrityData)
  ) {
    return false;
  }
  return Object.values(integrityData).some(
    (versionEntry) =>
      versionEntry !== null &&
      typeof versionEntry === 'object' &&
      !Array.isArray(versionEntry) &&
      Object.values(versionEntry).some(
        (rev) =>
          rev !== null && typeof rev === 'object' && rev.status === 'published',
      ),
  );
}

/**
 * False only when packages/<name>/integrity.json under `root` proves the name
 * was never published as @depup (absent, or no revision with status
 * 'published'). Anything unreadable, corrupt or odd counts as published, so
 * the normal processing path reports it instead of the name being silently
 * queued.
 */
export async function hasBeenPublished(name, root) {
  if (typeof name !== 'string' || name === '' || name.includes('..')) {
    return true;
  }
  try {
    const data = await fs.readFile(
      path.join(root, 'packages', name, 'integrity.json'),
    );
    return hasPublishedRevision(JSON.parse(data));
  } catch (error) {
    return !(error.code === 'ENOENT' || error.code === 'ENOTDIR');
  }
}

/**
 * The packages ({ name }) that were published as @depup before, in order.
 * Used after the token cutoff to leave brand-new names out of a run.
 */
export async function excludeNeverPublished(packages, root) {
  const published = await Promise.all(
    packages.map(async (package_) => hasBeenPublished(package_?.name, root)),
  );
  return packages.filter((_package, index) => published[index]);
}

/**
 * Parse shard configuration from SHARD_INDEX / SHARD_TOTAL env vars.
 * Used by cron-discover and cron-sync for parallel runner support.
 */
export function getShardConfig() {
  const rawIndex = process.env.SHARD_INDEX || '0';
  const rawTotal = process.env.SHARD_TOTAL || '1';

  // Strict decimal integers only: parseInt would silently accept "1e3" (1),
  // "2.9" (2) or "1x" (1) and quietly change how work is sharded.
  const shardIndex = Number.parseInt(rawIndex, 10);
  const shardTotal = Number.parseInt(rawTotal, 10);

  if (
    !isStrictInteger(rawIndex) ||
    !isStrictInteger(rawTotal) ||
    !Number.isSafeInteger(shardIndex) ||
    !Number.isSafeInteger(shardTotal) ||
    shardTotal < 1 ||
    shardIndex >= shardTotal
  ) {
    throw new Error(
      `Invalid shard configuration: SHARD_INDEX=${process.env.SHARD_INDEX}, SHARD_TOTAL=${process.env.SHARD_TOTAL}`,
    );
  }

  return { shardIndex, shardTotal };
}

/**
 * Check whether a dependency version specifier is a non-semver format
 * (npm alias, git URL, file path, workspace reference, etc.).
 */
export function isNonSemverSpecifier(version) {
  if (typeof version !== 'string') {
    return true;
  }
  return /^(npm:|git\+|git:|github:|http:|https:|file:|link:|workspace:)/u.test(
    version,
  );
}

/**
 * A restrictive `files` field, extended with what the npm tarball needs: our own
 * additions, and every dependency the package carries as a file. Upstream may
 * have put those in its tarball by other means (ghost); without them ours can
 * never be installed.
 */
export function listPublishedFiles({
  dependencies,
  files,
  optionalDependencies,
}) {
  const carried = [dependencies, optionalDependencies]
    .flatMap((group) => Object.values(group ?? {}))
    .filter((range) => typeof range === 'string' && range.startsWith('file:'))
    .map((range) => path.posix.normalize(range.slice('file:'.length)))
    .filter((file) => !/^(?:\.\.|\/|\.\/?$)/u.test(file));
  return [...new Set([...files, 'changes.json', 'README.md', ...carried])];
}

async function listScopeDirectories(packagesDirectory, scopeName) {
  const scopeDirectory = path.join(packagesDirectory, scopeName);
  try {
    const scopeEntries = await fs.readdir(scopeDirectory, {
      withFileTypes: true,
    });
    return scopeEntries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => ({
        name: `${scopeName}/${entry.name}`,
        path: path.join(scopeDirectory, entry.name),
      }));
  } catch (error) {
    console.warn(
      `Could not read scope directory ${scopeName}: ${error.message}`,
    );
    return [];
  }
}

/**
 * Enumerate package directories under a packages/ root, handling both
 * unscoped (express/) and scoped (@nestjs/common/) layouts.
 * Returns an array of { name, path } objects.
 */
export async function listPackageDirectories(packagesDirectory) {
  const directories = [];
  const entries = await fs.readdir(packagesDirectory, {
    withFileTypes: true,
  });

  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      entry.name.startsWith('.') ||
      !entry.name.trim()
    ) {
      // skip non-directories, hidden dirs, and whitespace-only names
    } else if (entry.name.startsWith('@')) {
      const scoped = await listScopeDirectories(packagesDirectory, entry.name);
      directories.push(...scoped);
    } else {
      directories.push({
        name: entry.name,
        path: path.join(packagesDirectory, entry.name),
      });
    }
  }

  return directories;
}

/**
 * Promise-based sleep for rate limiting between batches.
 */
export async function sleep(ms) {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Convert a package name to its @depup/ scoped equivalent.
 * @nestjs/common -> @depup/nestjs__common, express -> @depup/express
 */
export function toScopedName(packageName) {
  return `@depup/${flattenPackageName(packageName)}`;
}

/**
 * Log failures grouped by message, most frequent first, as an actionable
 * breakdown in the CI log. No-op when there is nothing to report.
 */
export function logFailureBreakdown(messages) {
  const counts = new Map();
  for (const message of messages) {
    counts.set(message, (counts.get(message) || 0) + 1);
  }
  if (counts.size === 0) {
    return;
  }
  const breakdown = [...counts.entries()]
    .toSorted((a, b) => b[1] - a[1])
    .map(([message, count]) => `  ${count}x ${message}`)
    .join('\n');
  console.error(`Failure breakdown:\n${breakdown}`);
}

/**
 * Remove every case variant of README.md (Readme.md, readme.md) from a
 * directory. The staged artifact refuses two entries whose names differ only
 * by case, so a package shipping its own Readme.md would clash with the
 * generated README.md and never be staged.
 * @param {string} directory
 */
export async function removeReadmeCaseVariants(directory) {
  const entries = await fs.readdir(directory);
  await Promise.all(
    entries
      .filter(
        (name) => name !== 'README.md' && name.toLowerCase() === 'readme.md',
      )
      .map((name) => fs.rm(path.join(directory, name), { force: true })),
  );
}

// Version of the smoke test. A failed verdict counts toward the retry cap only
// when the current test produced it, so fixing the test retries every package
// the old one wrongly rejected. Bump it whenever the verdict logic changes.
export const SMOKE_HARNESS = 4;

// Number of verification-failed, never-published revisions in one
// integrity.json version entry ({ [revision]: { smokeTest, status } }).
export function countVerificationFailures(versionEntry) {
  if (
    versionEntry === null ||
    typeof versionEntry !== 'object' ||
    Array.isArray(versionEntry)
  ) {
    return 0;
  }
  return Object.values(versionEntry).filter(
    (rev) =>
      rev !== null &&
      typeof rev === 'object' &&
      rev.harness === SMOKE_HARNESS &&
      rev.smokeTest === 'failed' &&
      rev.status !== 'published',
  ).length;
}

// A failed revision that still says something: any failure, except a smoke-test
// verdict from an older harness, which the current one will retry.
export function isLivingFailure(revision) {
  return (
    revision?.status === 'failed' &&
    (revision.smokeTest !== 'failed' || revision.harness === SMOKE_HARNESS)
  );
}
