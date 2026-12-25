/**
 * The parts of the smoke test (does the bumped package still import?) that do
 * not need the pipeline's own state.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import chalk from 'chalk';

import { passesWithHeldBumps } from './held-bumps.mjs';

const PACKAGE_JSON = 'package.json';

/**
 * Manifest fields npm reads only in the project being worked on, never in an
 * installed package. Kept, they change nothing for consumers but make our own
 * npm commands fail: `devEngines` refuses to pack under npm (EBADDEVENGINES),
 * and `overrides` can contradict a bumped dependency (EOVERRIDE).
 */
export const ROOT_ONLY_FIELDS = ['devEngines', 'overrides'];

/**
 * Run an install with what consumers never get hidden from the manifest. npm
 * resolves devDependencies even under --omit=dev, so one the registry does not
 * have (a private workspace package) fails the whole install and the real
 * dependencies never arrive. The manifest is put back byte for byte.
 */
export async function withConsumerManifest(packageDirectory, install) {
  const manifestPath = path.join(packageDirectory, PACKAGE_JSON);
  const original = await fs.readFile(manifestPath, 'utf8');
  const runtimeManifest = JSON.parse(original);
  for (const field of ['devDependencies', ...ROOT_ONLY_FIELDS]) {
    delete runtimeManifest[field];
  }
  try {
    await fs.writeFile(manifestPath, JSON.stringify(runtimeManifest));
    return await install();
  } finally {
    await fs.writeFile(manifestPath, original);
  }
}

/**
 * The import error with the package directory taken out, so two copies of one
 * package give the same text.
 */
export async function normalizeImportError(stderr, packageDirectory) {
  const realDirectory = await fs.realpath(packageDirectory);
  return String(stderr ?? '')
    .replaceAll(realDirectory, '<pkg>')
    .replaceAll(packageDirectory, '<pkg>')
    .trim();
}

/** The throwaway project that depends on the package and imports it. */
export async function writeTestFiles(
  testDirectory,
  packageDirectory,
  packageName,
) {
  const testPackageJson = {
    dependencies: {
      [packageName]: `file:${packageDirectory}`,
    },
    name: 'depup-test',
    type: 'module',
    version: '1.0.0',
  };

  await fs.writeFile(
    path.join(testDirectory, PACKAGE_JSON),
    JSON.stringify(testPackageJson, undefined, 2),
  );

  const safePackageName = JSON.stringify(packageName);
  const testFile = `
try {
  const test = await import(${safePackageName});
  console.log('Import successful:', typeof test);
  console.log('Default export:', typeof test.default);
  if (test.default && typeof test.default === 'object') {
    console.log('Exports:', Object.keys(test.default).slice(0, 5).join(', '));
  }
} catch (error) {
  console.error('Import failed:', error.message);
  process.exit(1);
}
`;

  await fs.writeFile(path.join(testDirectory, 'test.mjs'), testFile);
}

/**
 * Run the import test on the untouched upstream tarball. Returns
 * `{ importError, installed, passed }`, or null when it could not be tested.
 */
export async function testUpstream(pipeline, context, scopedName) {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'depup-upstream-'));
  try {
    await pipeline.downloadPackage(
      context.upstreamSpec,
      scratch,
      context.timeout,
    );
    await pipeline.removeNpmrc(scratch);
    const passed = await pipeline.testPackage(
      scratch,
      scopedName,
      context.debug,
      context.timeout,
    );
    return { ...pipeline.lastTest, passed };
  } catch (error) {
    console.warn(
      chalk.yellow(`Could not test the upstream package: ${error.message}`),
    );
    return null;
  } finally {
    await pipeline.cleanupDirectory(scratch, context.debug);
  }
}

// Both copies installed and gave the very same import error.
function failsAlike(bumped, upstream) {
  return Boolean(
    bumped?.installed &&
    bumped.importError &&
    upstream?.installed &&
    upstream.importError === bumped.importError,
  );
}

/**
 * What a failed import test means for this publish, judged against the
 * untouched upstream package:
 *
 *  - upstream fails with the very same error: `not-importable`. Type
 *    declarations, platform binaries, bin-only and browser-only packages cannot
 *    be imported by plain Node even before we touch them.
 *  - upstream passes, so a bump broke it: `passed` when it works with bumps
 *    held (the candidate then describes what is applied, see held-bumps.mjs).
 *  - anything else: `failed`.
 *
 * `candidate` is `{ bumpResult, packageJson, scopedName, targetDirectory }`.
 */
export async function judgeFailedTest(pipeline, context, candidate) {
  const { packageJson, scopedName } = candidate;
  const label = `${scopedName}@${packageJson.version}`;
  const bumped = pipeline.lastTest;
  const upstream = context.upstreamSpec
    ? await testUpstream(pipeline, context, scopedName)
    : null;
  if (upstream?.passed) {
    if (await passesWithHeldBumps(pipeline, context, candidate)) {
      return 'passed';
    }
  } else if (failsAlike(bumped, upstream)) {
    console.warn(
      chalk.yellow(
        `${label}: the untouched upstream package fails the import test the same way, so the bump did not break it`,
      ),
    );
    return 'not-importable';
  }
  console.warn(chalk.yellow(`Tests failed for ${label}`));
  return 'failed';
}
