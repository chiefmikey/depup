/**
 * The parts of the smoke test (does the bumped package still import?) that do
 * not need the pipeline's own state.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import chalk from 'chalk';

const PACKAGE_JSON = 'package.json';

/**
 * Run an install with devDependencies hidden from the manifest. npm resolves
 * them even under --omit=dev, so one the registry does not have (a private
 * workspace package) fails the whole install and the real dependencies never
 * arrive. Consumers never install them. The manifest is put back byte for byte.
 */
export async function withoutDevelopmentDependencies(
  packageDirectory,
  install,
) {
  const manifestPath = path.join(packageDirectory, PACKAGE_JSON);
  const original = await fs.readFile(manifestPath, 'utf8');
  const runtimeManifest = JSON.parse(original);
  delete runtimeManifest.devDependencies;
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
 * Type declarations, platform binaries, bin-only and browser-only packages
 * cannot be imported by plain Node even before we touch them. So when the
 * import test fails, run the same test on the upstream tarball: the failure is
 * ours unless upstream installs and fails with the very same error.
 */
export async function failsUpstreamToo(pipeline, context, scopedName) {
  const bumped = pipeline.lastTest;
  if (!context.upstreamSpec || !bumped?.installed || !bumped.importError) {
    return false;
  }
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
    return (
      !passed &&
      pipeline.lastTest.installed &&
      pipeline.lastTest.importError === bumped.importError
    );
  } catch (error) {
    console.warn(
      chalk.yellow(`Could not test the upstream package: ${error.message}`),
    );
    return false;
  } finally {
    await pipeline.cleanupDirectory(scratch, context.debug);
  }
}

/** What a failed import test means for this publish. */
export async function classifyFailedTest(
  pipeline,
  context,
  { label, scopedName },
) {
  if (await failsUpstreamToo(pipeline, context, scopedName)) {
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
