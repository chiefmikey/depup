/**
 * Import a package the ways a consumer can have it installed, and say what
 * happened. An outcome is `{ passed: true }` or
 * `{ error, exitCode, passed: false, stderr }`.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { withSelfLinked } from './self-import.mjs';

/** A run is killed after this many milliseconds. */
export const IMPORT_TEST_LIMIT = 30_000;

// Some packages start a server when imported and never exit. By this age a run
// that imported and is still alive has passed; it is as late as the kill allows,
// so whatever ends by itself is still judged by how it ended.
const LEFT_RUNNING_AFTER = IMPORT_TEST_LIMIT - 5000;
// A slow import still gets this long to crash before it counts as left running.
const SHORTEST_GRACE = 1000;

/** The program that imports the package. It exits 0 when that worked. */
export function importScript(
  packageName,
  leftRunningAfter = LEFT_RUNNING_AFTER,
) {
  return `
// Taken before the package can replace it.
const exit = process.exit.bind(process);
try {
  const test = await import(${JSON.stringify(packageName)});
  console.log('Import successful:', typeof test);
  console.log('Default export:', typeof test.default);
  if (test.default && typeof test.default === 'object') {
    console.log('Exports:', Object.keys(test.default).slice(0, 5).join(', '));
  }
} catch (error) {
  console.error('Import failed:', error.message);
  exit(1);
}
setTimeout(() => {
  console.log('Still running after the import: a server, not a failure');
  exit(0);
}, Math.max(${SHORTEST_GRACE}, ${leftRunningAfter} - process.uptime() * 1000)).unref();
`;
}

/**
 * The import error without the package directory and the process ID in Node's own
 * warnings, so two copies of one package give the same text.
 */
export async function normalizeImportError(stderr, packageDirectory) {
  const realDirectory = await fs.realpath(packageDirectory);
  return String(stderr ?? '')
    .replaceAll(realDirectory, '<pkg>')
    .replaceAll(packageDirectory, '<pkg>')
    .replaceAll(/\(node:\d+\)/gu, '(node)')
    .trim();
}

// The peers npm installs along with this package for a consumer: name to range.
async function readRequiredPeers(directory) {
  const manifest = JSON.parse(
    await fs.readFile(path.join(directory, 'package.json')),
  );
  return new Map(
    Object.entries(manifest.peerDependencies ?? {}).filter(
      ([name]) => !manifest.peerDependenciesMeta?.[name]?.optional,
    ),
  );
}

// The package named by each "Cannot find module 'react/jsx-runtime'" in an error.
function missingPackages(stderr) {
  return [
    ...String(stderr ?? '').matchAll(
      /Cannot find (?:module|package) '([^']+)'/gu,
    ),
  ].map(([, specifier]) =>
    specifier
      .split('/')
      .slice(0, specifier.startsWith('@') ? 2 : 1)
      .join('/'),
  );
}

/**
 * Run the import test on the package in `directory`: `alone`, and when that
 * fails also `linked`, with its original name leading to it as the published
 * alias would (see self-import.mjs). `linked` is empty when that name is already
 * installed, or when the import never finished.
 *
 * `run` throws when the test fails. `installPeers` is called at most once, with
 * the peers the package requires, and only when it lacks one of them.
 */
export async function testImport({
  directory,
  installPeers,
  originalName,
  run,
}) {
  const requiredPeers = await readRequiredPeers(directory);
  const attempt = async () => {
    try {
      await run();
      return { passed: true };
    } catch (error) {
      return {
        error,
        exitCode: error.status,
        passed: false,
        stderr: await normalizeImportError(error.stderr, directory),
      };
    }
  };
  const attemptWithPeers = async (tryImport) => {
    const outcome = await tryImport();
    if (
      !missingPackages(outcome?.stderr).some((name) => requiredPeers.has(name))
    ) {
      return outcome;
    }
    const peers = Object.fromEntries(requiredPeers);
    requiredPeers.clear();
    return (await installPeers(peers)) ? tryImport() : outcome;
  };

  const alone = await attemptWithPeers(attempt);
  if (alone.passed || alone.error.code === 'ETIMEDOUT' || !originalName) {
    return { alone };
  }
  const linked = await attemptWithPeers(() =>
    withSelfLinked(directory, originalName, attempt),
  );
  return { alone, linked };
}
