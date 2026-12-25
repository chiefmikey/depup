/**
 * Packages that import themselves by name (`import 'vite'` inside vite). Node
 * resolves that through the package's own `exports`, but only while the name in
 * package.json is the one imported, so publishing under @depup/<name> breaks
 * it. Such a package is published depending on itself under its original name.
 *
 * `selfImport` is `{ directory, packageName }`: the copy that needs it and the
 * original name it imports.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

// Node's wording for an ESM import and for require(), of the name or a subpath.
function failsToFindItself(importError, packageName) {
  return ['package', 'module'].some((kind) =>
    ["'", '/'].some((end) =>
      importError?.includes(`Cannot find ${kind} '${packageName}${end}`),
    ),
  );
}

/**
 * Run the import test; when the package cannot find itself, run it again with
 * its original name linked to it, as the published alias will do. The pipeline
 * keeps the record, so later attempts on that copy are linked from the start.
 */
export async function testLinkingSelf(
  pipeline,
  { debug, packageName, timeout },
  { directory, scopedName },
) {
  const runTest = () =>
    pipeline.testPackage(directory, scopedName, debug, timeout);
  if (await runTest()) {
    return true;
  }
  if (
    pipeline.selfImport ||
    !failsToFindItself(pipeline.lastTest?.importError, packageName)
  ) {
    return false;
  }
  pipeline.selfImport = { directory, packageName };
  return runTest();
}

/**
 * Call `run` with the original name linked to the package, if this is the copy
 * that needs it and nothing is installed there. The link is gone afterwards: it
 * is a cycle that a later scan of the directory should not meet.
 */
export async function withSelfLinked(selfImport, directory, run) {
  if (selfImport?.directory !== directory) {
    return run();
  }
  const link = path.join(directory, 'node_modules', selfImport.packageName);
  await fs.mkdir(path.dirname(link), { recursive: true });
  try {
    await fs.symlink(directory, link, 'dir');
  } catch (error) {
    if (error.code === 'EEXIST') {
      return run();
    }
    throw error;
  }
  try {
    return await run();
  } finally {
    await fs.unlink(link);
  }
}

const selfAlias = ({ name, version }) => `npm:${name}@${version}`;

/** Make the published manifest provide the original name. */
export function addSelfAlias(packageJson, selfImport) {
  if (selfImport) {
    packageJson.dependencies = {
      [selfImport.packageName]: selfAlias(packageJson),
      ...packageJson.dependencies,
    };
  }
}

/** README lines for a package that carries the alias; none otherwise. */
export function selfAliasNote(packageJson, packageName) {
  const range = packageJson?.dependencies?.[packageName];
  return range && range === selfAlias(packageJson)
    ? [
        '',
        `The code imports itself as \`${packageName}\`, so the package lists itself`,
        'as a dependency under that name.',
      ]
    : [];
}
