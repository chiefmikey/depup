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

    await withSelfLinked(directory, '@org/x', importRenamed);

    expect(existsSync(linkPath())).toBe(false);
  });

  it('removes the link when the test throws', async () => {
    await expect(
      withSelfLinked(directory, '@org/x', () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(existsSync(linkPath())).toBe(false);
  });

  it('leaves alone what is installed under that name', async () => {
    await fs.mkdir(linkPath(), { recursive: true });
    const run = jest.fn();

    await expect(withSelfLinked(directory, '@org/x', run)).resolves.toBeNull();

    expect(run).not.toHaveBeenCalled();
    expect((await fs.lstat(linkPath())).isDirectory()).toBe(true);
  });
});

describe('a package that needs its original name', () => {
  // What the import test reports: whether it passes alone, and when linked.
  const maybeTest = async (runs, packageJson = {}) => {
    const depup = new DepUp();
    jest.spyOn(depup, 'downloadPackage').mockResolvedValue();
    jest.spyOn(depup, 'removeNpmrc').mockResolvedValue();
    jest.spyOn(depup, 'testPackage').mockImplementation(async () => {
      depup.lastTest = { ...runs, installed: true };
      return runs.alone.passed || Boolean(runs.linked?.passed);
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
    return { manifest, originalName: depup.originalName, result };
  };
  const failure = { exitCode: 1, passed: false, stderr: 'no entry' };

  it('publishes depending on itself under that name', async () => {
    const { manifest, originalName, result } = await maybeTest(
      { alone: failure, linked: { passed: true } },
      { dependencies: { a: '^1.0.0' } },
    );

    expect(result).toBe('passed');
    expect(originalName).toBe('@org/x');
    expect(manifest.dependencies).toStrictEqual({
      '@org/x': ALIAS,
      a: '^1.0.0',
    });
  });

  it.each([
    ['passes without it', { alone: { passed: true } }, 'passed'],
    [
      'fails like upstream without it',
      { alone: failure, linked: failure },
      'not-importable',
    ],
    [
      'fails either way',
      { alone: { ...failure, stderr: '' }, linked: { ...failure, stderr: '' } },
      'failed',
    ],
  ])('gets no alias when it %s', async (_label, runs, expected) => {
    const { manifest, result } = await maybeTest(runs);

    expect(result).toBe(expected);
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
