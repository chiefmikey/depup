/**
 * Packages that import themselves by name (`import 'vite'` inside vite). Node
 * resolves that through the package's own `exports`, but only while the name in
 * package.json is the one imported, so publishing under @depup/<name> breaks
 * it. Such a package is published depending on itself under its original name.
 *
 * How a package fails without its own name is up to its code (nx reports a
 * missing platform), so the import test finds these by trying, not by the error.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * Call `run` with `packageName` linked to the package in `directory`. Returns
 * null without running when that name is already installed there. The link
 * is gone afterwards: it is a cycle that a later scan should not meet.
 */
export async function withSelfLinked(directory, packageName, run) {
  const link = path.join(directory, 'node_modules', packageName);
  await fs.mkdir(path.dirname(link), { recursive: true });
  try {
    await fs.symlink(directory, link, 'dir');
  } catch (error) {
    if (error.code === 'EEXIST') {
      return null;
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
export function addSelfAlias(packageJson, packageName) {
  packageJson.dependencies = {
    [packageName]: selfAlias(packageJson),
    ...packageJson.dependencies,
  };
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
