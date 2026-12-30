/**
 * Packages that use their own version, such as to download the binary released
 * under it. Published as <version>-depup.<n> they ask for a release that does
 * not exist. Such a package keeps the original version where its code reads it.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

import chalk from 'chalk';

const OUR_SUFFIX = /-depup\.\d+$/u;
const SCRIPT_FILE = /\.[cm]?js$/u;
const RELATIVE_REQUIRE = /(?<![\w$.])require\(\s*(["'])(\.[^"']*)\1\s*\)/gu;

// True when a failed import test names the version we gave the package.
function namesVersion({ alone, linked }, version) {
  return [alone, linked].some((outcome) => outcome?.stderr?.includes(version));
}

async function listScripts(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return entry.name === 'node_modules' ? [] : listScripts(entryPath);
      }
      return entry.isFile() && SCRIPT_FILE.test(entry.name) ? [entryPath] : [];
    }),
  );
  return nested.flat();
}

/**
 * Make the package's own code read the original version wherever it requires its
 * own package.json. Everything else it reads there stays ours. Returns the files
 * changed, relative to `directory`.
 */
async function keepOriginalVersion(directory, ourVersion) {
  const version = JSON.stringify(ourVersion.replace(OUR_SUFFIX, ''));
  const manifestPath = path.join(directory, 'package.json');
  const changed = [];
  for (const file of await listScripts(directory)) {
    const source = await fs.readFile(file, 'utf8');
    const rewritten = source.replaceAll(
      RELATIVE_REQUIRE,
      (call, _quote, specifier) => {
        const target = path.resolve(path.dirname(file), specifier);
        return target === manifestPath || `${target}.json` === manifestPath
          ? `Object.assign({}, ${call}, { version: ${version} })`
          : call;
      },
    );
    if (rewritten !== source) {
      await fs.writeFile(file, rewritten);
      changed.push(path.relative(directory, file));
    }
  }
  return changed.toSorted((a, b) => a.localeCompare(b));
}

/**
 * Test the candidate with `run`, and once more reading its original version when
 * it fails naming ours. `bumpResult.originalVersionIn` then lists the files
 * changed for that.
 */
export async function testWithOriginalVersion(candidate, run) {
  const { bumpResult, packageJson, targetDirectory } = candidate;
  const { version } = packageJson;
  const result = await run();
  if (result.passed || !namesVersion(result, version)) {
    return result;
  }
  const files = await keepOriginalVersion(targetDirectory, version);
  if (files.length === 0) {
    return result;
  }
  console.log(
    chalk.cyan(`Retrying with the original version in ${files.join(', ')}`),
  );
  bumpResult.originalVersionIn = files;
  return run();
}

/** README lines for a package whose code was changed this way; none otherwise. */
export function ownVersionNote(files = []) {
  return files.length > 0
    ? [
        '',
        'The code uses its own version, for example to download the matching',
        'release, so these files were changed to read the original version:',
        '',
        ...files.map((file) => `- \`${file}\``),
      ]
    : [];
}
