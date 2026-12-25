import { execFileSync } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';

import { PackageSyncer } from '../cron-sync.mjs';
import { DepUp } from '../depup.mjs';
import { publishReadme } from '../publish-readme.mjs';
import { withSelfLinked } from '../self-import.mjs';

const NOT_FOUND = "Import failed: Cannot find package '@org/x' imported from";
const ALIAS = 'npm:@depup/org__x@1.0.0-depup.3';

let directory;

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'self-import-'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(directory, { force: true, recursive: true });
});

const linkPath = () => path.join(directory, 'node_modules', '@org/x');

describe('withSelfLinked', () => {
  const selfImport = () => ({ directory, packageName: '@org/x' });

  // The renamed package a consumer would install, with an entry that imports
  // the original name.
  const importRenamed = async () => {
    await fs.writeFile(
      path.join(directory, 'package.json'),
      JSON.stringify({
        exports: { '.': './index.js', './part': './part.js' },
        name: '@depup/org__x',
        type: 'module',
      }),
    );
    await fs.writeFile(
      path.join(directory, 'index.js'),
      "export { part } from '@org/x/part';",
    );
    await fs.writeFile(
      path.join(directory, 'part.js'),
      'export const part = 1;',
    );
    execFileSync(process.execPath, ['index.js'], {
      cwd: directory,
      stdio: 'pipe',
    });
  };

  it('lets a renamed package import itself, and leaves no link', async () => {
    await expect(importRenamed()).rejects.toThrow(
      "Cannot find package '@org/x'",
    );

    await withSelfLinked(selfImport(), directory, importRenamed);

    expect(existsSync(linkPath())).toBe(false);
  });

  it('removes the link when the test throws', async () => {
    await expect(
      withSelfLinked(selfImport(), directory, () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(existsSync(linkPath())).toBe(false);
  });

  it('keeps what is installed under that name', async () => {
    await fs.mkdir(linkPath(), { recursive: true });

    await withSelfLinked(selfImport(), directory, () => {});

    expect((await fs.lstat(linkPath())).isDirectory()).toBe(true);
  });

  it.each([
    ['no package needs it', () => {}],
    ['another copy needs it', () => ({ ...selfImport(), directory: '/other' })],
  ])('links nothing when %s', async (_label, record) => {
    const linked = await withSelfLinked(record(), directory, () =>
      existsSync(linkPath()),
    );

    expect(linked).toBe(false);
  });
});

describe('a package that imports itself by its original name', () => {
  // `outcomes` are the import errors of successive tests; undefined passes.
  const maybeTest = async (outcomes, packageJson = {}) => {
    const depup = new DepUp();
    const linked = [];
    jest.spyOn(depup, 'downloadPackage').mockResolvedValue();
    jest.spyOn(depup, 'removeNpmrc').mockResolvedValue();
    jest.spyOn(depup, 'testPackage').mockImplementation(async () => {
      linked.push(depup.selfImport !== undefined);
      const importError = outcomes.shift();
      depup.lastTest = { importError, installed: true };
      return importError === undefined;
    });
    const manifest = {
      name: '@depup/org__x',
      version: '1.0.0-depup.3',
      ...packageJson,
    };
    const result = await depup.maybeTest(
      {
        bumpResult: { changes: [], updatedCount: 0 },
        packageName: '@org/x',
        shouldTest: true,
        startedAt: Date.now(),
        timeout: 1000,
        upstreamSpec: '@org/x@1.0.0',
      },
      directory,
      '@depup/org__x',
      manifest,
    );
    return { linked, manifest, result };
  };

  it('publishes depending on itself under that name', async () => {
    const { linked, manifest, result } = await maybeTest(
      [`${NOT_FOUND} <pkg>/index.js`, undefined],
      { dependencies: { a: '^1.0.0' } },
    );

    expect(result).toBe('passed');
    expect(linked).toStrictEqual([false, true]);
    expect(manifest.dependencies).toStrictEqual({
      '@org/x': ALIAS,
      a: '^1.0.0',
    });
  });

  it('recognizes a required subpath of itself', async () => {
    const { manifest } = await maybeTest([
      "Import failed: Cannot find module '@org/x/part'",
      undefined,
    ]);

    expect(manifest.dependencies).toStrictEqual({ '@org/x': ALIAS });
  });

  it('is compared with upstream only once it can find itself', async () => {
    const missingPeer = "Import failed: Cannot find package 'react'";
    const { manifest, result } = await maybeTest([
      `${NOT_FOUND} <pkg>/index.js`,
      missingPeer,
      missingPeer,
    ]);

    expect(result).toBe('not-importable');
    expect(manifest.dependencies).toStrictEqual({ '@org/x': ALIAS });
  });

  it('gets no alias when it still fails', async () => {
    const { manifest, result } = await maybeTest([
      `${NOT_FOUND} <pkg>/index.js`,
      'Import failed: other',
      undefined,
    ]);

    expect(result).toBe('failed');
    expect(manifest.dependencies).toBeUndefined();
  });

  it.each([
    ["Cannot find package '@org/x-core' imported from <pkg>"],
    ["Cannot find package 'react' imported from <pkg>"],
  ])('is not what "%s" means', async (importError) => {
    const { linked, manifest } = await maybeTest([importError, undefined]);

    expect(linked).toStrictEqual([false, false]);
    expect(manifest.dependencies).toBeUndefined();
  });
});

describe('the self alias elsewhere', () => {
  it('is never out of date to the sync check', () => {
    expect(new PackageSyncer().isSignificantUpdate('9.0.0', ALIAS)).toBe(false);
  });

  it('is explained in the published README only when present', () => {
    const readme = (dependencies) =>
      publishReadme({
        baseVersion: '1.0.0',
        changesData: { bumped: {}, totalUpdated: 0 },
        packageJson: {
          dependencies,
          name: '@depup/org__x',
          version: '1.0.0-depup.3',
        },
        packageName: '@org/x',
        testResult: 'passed',
      });

    expect(readme({ '@org/x': ALIAS })).toContain('imports itself as `@org/x`');
    expect(readme({ '@org/x': '^1.0.0' })).not.toContain('imports itself');
    expect(readme()).not.toContain('imports itself');
  });
});
