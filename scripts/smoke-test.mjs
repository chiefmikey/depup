/**
 * The parts of the smoke test (does the bumped package still import?) that do
 * not need the pipeline's own state.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import chalk from 'chalk';

import { judgeWithHeldBumps } from './held-bumps.mjs';
import { importScript } from './import-test.mjs';
import { testWithOriginalVersion } from './own-version.mjs';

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
 * dependencies never arrive. `peers` are added as dependencies, because npm skips
 * peers under --legacy-peer-deps. The manifest is put back byte for byte.
 */
export async function withConsumerManifest(packageDirectory, install, peers) {
  const manifestPath = path.join(packageDirectory, PACKAGE_JSON);
  const original = await fs.readFile(manifestPath, 'utf8');
  const runtimeManifest = JSON.parse(original);
  for (const field of ['devDependencies', ...ROOT_ONLY_FIELDS]) {
    delete runtimeManifest[field];
  }
  if (peers) {
    runtimeManifest.dependencies = {
      ...peers,
      ...runtimeManifest.dependencies,
    };
  }
  try {
    await fs.writeFile(manifestPath, JSON.stringify(runtimeManifest));
    return await install();
  } finally {
    await fs.writeFile(manifestPath, original);
  }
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

  await fs.writeFile(
    path.join(testDirectory, 'test.mjs'),
    importScript(packageName),
  );
}

/**
 * Run the import test on the untouched upstream tarball. Returns
 * `{ alone, installed, linked, passed }` (see import-test.mjs), or null when it
 * could not be tested.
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

// Both runs failed, and said and returned the very same thing.
function failsAlike(ours, theirs) {
  return Boolean(
    ours?.stderr &&
    ours.stderr === theirs?.stderr &&
    ours.exitCode === theirs.exitCode,
  );
}

/**
 * The verdict on a tested copy of ours, or null when it does worse than
 * upstream. Upstream is taken as its users have it, under its own name;
 * `needsSelf` says ours only does as well with that name leading to it.
 */
function verdictOn(ours, upstream) {
  if (ours.passed) {
    return { needsSelf: Boolean(ours.linked), verdict: 'passed' };
  }
  if (ours.installed && upstream?.installed) {
    const theirs = upstream.linked ?? upstream.alone;
    if (failsAlike(ours.alone, theirs)) {
      return { needsSelf: false, verdict: 'not-importable' };
    }
    if (failsAlike(ours.linked, theirs)) {
      return { needsSelf: true, verdict: 'not-importable' };
    }
  }
  return null;
}

// The verdict on the candidate after comparing it with upstream.
async function judgeAgainstUpstream(pipeline, context, candidate, test) {
  const bumped = await test();
  if (bumped.passed || !context.upstreamSpec) {
    return verdictOn(bumped);
  }
  const upstream = await testUpstream(pipeline, context, candidate.scopedName);
  if (!upstream?.passed && !upstream?.installed) {
    return null;
  }
  return (
    verdictOn(bumped, upstream) ??
    judgeWithHeldBumps(pipeline, context, candidate, async () =>
      verdictOn(await test(), upstream),
    )
  );
}

/**
 * Test the candidate and say what the result means for this publish, judged
 * against the untouched upstream package. Returns `{ needsSelf, verdict }`:
 *
 *  - `passed`: it imports.
 *  - `not-importable`: it fails exactly as upstream does. Type declarations,
 *    platform binaries, bin-only and browser-only packages cannot be imported by
 *    plain Node even before we touch them.
 *  - `failed`: it does worse than upstream, also with bumps held. (When holding
 *    some helps, the candidate describes what is applied, see held-bumps.mjs.)
 *
 * `needsSelf`: publish it depending on itself, see self-import.mjs.
 *
 * A copy that fails naming the version we gave it is tested again reading the
 * original one, see own-version.mjs.
 *
 * `candidate` is `{ bumpResult, packageJson, scopedName, targetDirectory }`.
 */
export async function judgeCandidate(pipeline, context, candidate) {
  const { packageJson, scopedName, targetDirectory } = candidate;
  const label = `${scopedName}@${packageJson.version}`;
  const run = async () => {
    const passed = await pipeline.testPackage(
      targetDirectory,
      scopedName,
      context.debug,
      context.timeout,
    );
    return { ...pipeline.lastTest, passed };
  };
  const test = () => testWithOriginalVersion(candidate, run);
  const judged = await judgeAgainstUpstream(pipeline, context, candidate, test);
  if (!judged) {
    console.warn(chalk.yellow(`Tests failed for ${label}`));
    return { needsSelf: false, verdict: 'failed' };
  }
  if (judged.verdict === 'not-importable') {
    console.warn(
      chalk.yellow(
        `${label}: the untouched upstream package fails the import test the same way, so the bump did not break it`,
      ),
    );
  }
  return judged;
}
