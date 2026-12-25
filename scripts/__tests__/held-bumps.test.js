import { promises as fs } from 'node:fs';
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
import { ReadmeGenerator } from '../generate-readme.mjs';
import {
  comparableDependencies,
  heldTable,
  isBreakingBump,
} from '../held-bumps.mjs';
import { publishReadme } from '../publish-readme.mjs';

const TIMEOUT = 300_000;
const CHANGES = [
  { depName: 'major', from: '^1.0.0', to: '^2.0.0' },
  { depName: 'minor', from: '^1.0.0', to: '^1.4.0' },
];
const HELD_MAJOR = { major: { kept: '^1.0.0', tried: '^2.0.0' } };

let temporaryDirectory;
let targetDirectory;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'held-bumps-'));
  targetDirectory = path.join(temporaryDirectory, 'rev-0');
  await fs.mkdir(targetDirectory);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(temporaryDirectory, { force: true, recursive: true });
});

const readManifest = async (directory) =>
  JSON.parse(await fs.readFile(path.join(directory, 'package.json')));

describe('isBreakingBump', () => {
  it.each([
    ['^1.0.0', '^2.0.0', true],
    ['1.0.0', '1.4.0', false],
    ['~1.0.0', '~1.4.0', false],
    ['^0.3.0', '^0.4.0', true],
    ['0.3.1', '0.3.9', false],
    ['>=1.0.0', '>=3.0.0', false],
    ['^1.0.0 || ^2.0.0', '^2.3.0', false],
  ])('%s to %s: %s', (from, to, expected) => {
    expect(isBreakingBump({ from, to })).toBe(expected);
  });
});

describe('a bump that breaks a package upstream ships working', () => {
  // A DepUp whose import test passes for upstream and for the manifests that
  // `works` accepts. Everything else it does is the real code.
  const pipelineWhere = (works, { upstreamPasses = true } = {}) => {
    const depup = new DepUp();
    depup.tested = [];
    jest
      .spyOn(depup, 'downloadPackage')
      .mockImplementation(async (_spec, directory) => {
        await fs.mkdir(directory, { recursive: true });
        await fs.writeFile(path.join(directory, 'package.json'), '{}');
        await fs.writeFile(path.join(directory, '.npmrc'), 'registry=evil');
      });
    jest
      .spyOn(depup, 'testPackage')
      .mockImplementation(async (directory, name) => {
        const isBumped = directory === targetDirectory;
        const { dependencies } = await readManifest(directory);
        if (isBumped) {
          depup.tested.push({
            dependencies,
            files: await fs.readdir(directory),
            name,
          });
        }
        const passed = isBumped ? works(dependencies) : upstreamPasses;
        depup.lastTest = passed
          ? { alone: { passed: true }, installed: true }
          : {
              alone: { passed: false, stderr: `broken ${isBumped}` },
              installed: true,
            };
        return passed;
      });
    return depup;
  };

  const judge = async (depup, overrides = {}) => {
    const packageJson = {
      dependencies: { major: '^2.0.0', minor: '^1.4.0', still: '1.0.0' },
      version: '1.0.0-depup.0',
    };
    const bumpResult = { changes: [...CHANGES], updatedCount: 2 };
    await fs.writeFile(
      path.join(targetDirectory, 'package.json'),
      JSON.stringify(packageJson),
    );
    await fs.writeFile(path.join(targetDirectory, 'leftover'), 'x');
    const result = await depup.maybeTest(
      {
        bumpResult,
        shouldTest: true,
        startedAt: Date.now(),
        timeout: TIMEOUT,
        upstreamSpec: 'x@1.0.0',
        ...overrides,
      },
      targetDirectory,
      '@depup/x',
      packageJson,
    );
    return { bumpResult, packageJson, result };
  };

  it('publishes with only the breaking bump held when that passes', async () => {
    const depup = pipelineWhere(({ major }) => major === '^1.0.0');

    const { bumpResult, packageJson, result } = await judge(depup);

    expect(result).toBe('passed');
    expect(depup.tested).toHaveLength(2);
    expect(depup.tested[1]).toStrictEqual({
      dependencies: { major: '^1.0.0', minor: '^1.4.0', still: '1.0.0' },
      // A clean copy: no leftovers of the last attempt, no .npmrc.
      files: ['package.json'],
      name: '@depup/x',
    });
    expect(packageJson.dependencies).toStrictEqual(
      depup.tested[1].dependencies,
    );
    expect(bumpResult).toStrictEqual({
      changes: [CHANGES[1]],
      held: HELD_MAJOR,
      updatedCount: 1,
    });
  });

  it('holds every bump when holding the breaking ones is not enough', async () => {
    const depup = pipelineWhere(({ minor }) => minor === '^1.0.0');

    const { bumpResult, packageJson, result } = await judge(depup);

    expect(result).toBe('passed');
    expect(depup.tested).toHaveLength(3);
    expect(packageJson.dependencies).toStrictEqual({
      major: '^1.0.0',
      minor: '^1.0.0',
      still: '1.0.0',
    });
    expect(bumpResult.updatedCount).toBe(0);
    expect(Object.keys(bumpResult.held)).toStrictEqual(['major', 'minor']);
  });

  it('records the full bump as failed when nothing passes', async () => {
    const depup = pipelineWhere(() => false);

    const { bumpResult, packageJson, result } = await judge(depup);

    expect(result).toBe('failed');
    expect(depup.tested).toHaveLength(3);
    expect(packageJson.dependencies.major).toBe('^2.0.0');
    expect(bumpResult).toStrictEqual({
      changes: CHANGES,
      held: {},
      updatedCount: 2,
    });
  });

  it('does not repeat an attempt that would hold the same bumps', async () => {
    const depup = pipelineWhere(() => false);

    await judge(depup, {
      bumpResult: { changes: [CHANGES[0]], updatedCount: 1 },
    });

    expect(depup.tested).toHaveLength(2);
  });

  it('holds nothing when upstream could not be tested', async () => {
    const depup = pipelineWhere(() => false);
    jest
      .spyOn(depup, 'downloadPackage')
      .mockRejectedValue(new Error('offline'));

    const { result } = await judge(depup);

    expect(result).toBe('failed');
    expect(depup.tested).toHaveLength(1);
  });

  it('records the full bump when no attempt does as well as upstream', async () => {
    const depup = pipelineWhere(() => false, { upstreamPasses: false });

    const { bumpResult, packageJson, result } = await judge(depup);

    expect(result).toBe('failed');
    expect(depup.tested).toHaveLength(3);
    expect(bumpResult).toMatchObject({ held: {}, updatedCount: 2 });
    expect(packageJson.dependencies.major).toBe('^2.0.0');
  });

  it('starts no attempt it could be killed in', async () => {
    const depup = pipelineWhere(({ major }) => major === '^1.0.0');

    const { bumpResult, result } = await judge(depup, {
      startedAt: Date.now() - TIMEOUT / 2,
    });

    expect(result).toBe('failed');
    expect(bumpResult.updatedCount).toBe(2);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('No time left'),
    );
  });
});

describe('records of a held bump', () => {
  it('reach changes.json only when something was held', async () => {
    const depup = new DepUp();
    const bumpResult = { changes: [CHANGES[1]], updatedCount: 1 };

    const plain = await depup.writeChangesJson(
      { ...bumpResult, held: {} },
      targetDirectory,
    );

    expect(plain.held).toBeUndefined();

    await depup.writeChangesJson(
      { ...bumpResult, held: HELD_MAJOR },
      targetDirectory,
    );
    const written = JSON.parse(
      await fs.readFile(path.join(targetDirectory, 'changes.json')),
    );

    expect(written).toMatchObject({
      bumped: { minor: { from: '^1.0.0', to: '^1.4.0' } },
      held: HELD_MAJOR,
      totalUpdated: 1,
    });
  });

  it('reach the published manifest and integrity.json', async () => {
    const depup = new DepUp();
    const changesData = { bumped: {}, held: HELD_MAJOR, totalUpdated: 0 };

    await depup.preparePublishArtifacts({
      baseVersion: '1.0.0',
      changesData,
      packageJson: { name: '@depup/x' },
      packageName: 'x',
      targetDirectory,
      testResult: 'passed',
    });
    const manifest = await readManifest(targetDirectory);

    expect(manifest.depup).toMatchObject({ depsUpdated: 0, held: HELD_MAJOR });

    await depup.updateIntegrityData(
      temporaryDirectory,
      '1.0.0',
      0,
      '1.0.0-depup.0',
      { changes: {}, held: HELD_MAJOR, smokeTest: 'passed' },
    );
    const integrity = JSON.parse(
      await fs.readFile(path.join(temporaryDirectory, 'integrity.json')),
    );

    expect(integrity['1.0.0'][0].held).toStrictEqual(HELD_MAJOR);
  });

  it('are listed in both READMEs', () => {
    const row = '| major | ^1.0.0 | ^2.0.0 |';
    const published = publishReadme({
      baseVersion: '1.0.0',
      changesData: { bumped: {}, held: HELD_MAJOR, totalUpdated: 0 },
      packageName: 'x',
      testResult: 'passed',
    });

    expect(published).toContain('## Dependencies Not Updated');
    expect(published).toContain('except those listed below');
    expect(published).toContain(row);

    const generator = new ReadmeGenerator();
    const minor = { minor: { from: '^1.0.0', to: '^1.4.0' } };

    expect(
      generator.formatRevisionChanges({ changes: {}, held: HELD_MAJOR }),
    ).toContain(row);

    const both = generator.formatRevisionChanges({
      changes: minor,
      held: HELD_MAJOR,
    });

    expect(both).toContain(row);
    expect(both).toContain('| minor | `^1.0.0` | `^1.4.0` |');
    expect(generator.formatRevisionChanges({ changes: minor })).not.toContain(
      'Not applied',
    );
  });

  it('render nothing when there are none', () => {
    expect(heldTable()).toStrictEqual([]);
    expect(heldTable({})).toStrictEqual([]);
  });
});

describe('a held dependency in the sync check', () => {
  it('counts as the version that was tried', () => {
    expect(
      comparableDependencies({
        dependencies: { free: '^3.0.0', major: '^1.0.0' },
        depup: { held: HELD_MAJOR },
      }),
    ).toStrictEqual([
      ['free', '^3.0.0'],
      ['major', '^2.0.0'],
    ]);
    expect(comparableDependencies({})).toStrictEqual([]);
  });

  it('is outdated again only once something newer than the tried bump is out', () => {
    const syncer = new PackageSyncer();
    const [[, range]] = comparableDependencies({
      dependencies: { major: '^1.0.0' },
      depup: { held: HELD_MAJOR },
    });

    expect(syncer.isSignificantUpdate('2.0.0', '^1.0.0')).toBe(true);
    expect(syncer.isSignificantUpdate('2.0.0', range)).toBe(false);
    expect(syncer.isSignificantUpdate('3.0.0', range)).toBe(true);
  });
});
