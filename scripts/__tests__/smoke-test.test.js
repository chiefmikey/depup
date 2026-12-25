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

import { DepUp } from '../depup.mjs';
import { normalizeImportError } from '../import-test.mjs';
import { judgeCandidate, withConsumerManifest } from '../smoke-test.mjs';
import { countVerificationFailures, SMOKE_HARNESS } from '../utilities.mjs';

let temporaryDirectory;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'smoke-test-'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(temporaryDirectory, { force: true, recursive: true });
});

describe('withConsumerManifest', () => {
  const manifest = `{
  "name": "x",
  "dependencies": { "a": "1.0.0" },
  "devDependencies": { "@private/tsconfig": "0.0.0" },
  "devEngines": { "packageManager": { "name": "pnpm" } },
  "overrides": { "a": "2.0.0" }
}
`;
  const manifestPath = () => path.join(temporaryDirectory, 'package.json');
  const read = () => fs.readFile(manifestPath(), 'utf8');

  beforeEach(async () => {
    await fs.writeFile(manifestPath(), manifest);
  });

  it('hides what consumers never get and restores the bytes', async () => {
    const seen = await withConsumerManifest(temporaryDirectory, async () =>
      JSON.parse(await read()),
    );

    expect(seen).toStrictEqual({ dependencies: { a: '1.0.0' }, name: 'x' });
    await expect(read()).resolves.toBe(manifest);
  });

  it('keeps them hidden until an asynchronous install has finished', async () => {
    const seen = await withConsumerManifest(temporaryDirectory, async () => {
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
      return JSON.parse(await read());
    });

    expect(seen.devDependencies).toBeUndefined();
  });

  it('restores the manifest when the install throws', async () => {
    await expect(
      withConsumerManifest(temporaryDirectory, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(read()).resolves.toBe(manifest);
  });
});

describe('preparePackageJson', () => {
  it('drops the fields npm reads only in the root project', async () => {
    await fs.writeFile(
      path.join(temporaryDirectory, 'package.json'),
      JSON.stringify({
        dependencies: { a: '1.0.0' },
        devEngines: { packageManager: { name: 'pnpm' } },
        engines: { node: '>=20' },
        name: 'x',
        overrides: { a: '2.0.0' },
      }),
    );

    const manifest = await new DepUp().preparePackageJson(
      temporaryDirectory,
      '@depup/x',
      '1.0.0',
      0,
      'x',
    );

    expect(manifest).not.toHaveProperty('devEngines');
    expect(manifest).not.toHaveProperty('overrides');
    expect(manifest).toMatchObject({
      dependencies: { a: '1.0.0' },
      engines: { node: '>=20' },
    });
  });

  it('ships the dependencies the package carries as files', async () => {
    await fs.writeFile(
      path.join(temporaryDirectory, 'package.json'),
      JSON.stringify({
        dependencies: {
          a: 'file:components/a.tgz',
          b: '^1.0.0',
          outside: 'file:../outside.tgz',
          self: 'file:.',
        },
        files: ['index.js', 'README.md'],
        name: 'x',
        optionalDependencies: { c: 'file:./components/c.tgz' },
      }),
    );

    const { files } = await new DepUp().preparePackageJson(
      temporaryDirectory,
      '@depup/x',
      '1.0.0',
      0,
      'x',
    );

    expect(files).toStrictEqual([
      'index.js',
      'README.md',
      'changes.json',
      'components/a.tgz',
      'components/c.tgz',
    ]);
  });
});

describe('normalizeImportError', () => {
  it('gives the same text for two copies of a package', async () => {
    const other = path.join(temporaryDirectory, 'other');
    await fs.mkdir(other);
    const message = (directory, pid) =>
      `(node:${pid}) [DEP0005] DeprecationWarning: old\nImport failed: Cannot find module '${directory}/index.js'\n`;

    await expect(
      normalizeImportError(message(temporaryDirectory, 11), temporaryDirectory),
    ).resolves.toBe(await normalizeImportError(message(other, 222), other));
  });

  it('treats a missing stderr as empty', async () => {
    await expect(
      normalizeImportError(undefined, temporaryDirectory),
    ).resolves.toBe('');
  });
});

describe('judgeCandidate', () => {
  const failure = (stderr, exitCode = 1) => ({
    exitCode,
    passed: false,
    stderr,
  });
  const noEntry = { alone: failure('no entry'), installed: true };
  const passes = { alone: { passed: true }, installed: true };

  // Each test of our copy takes the next of `ours`, and keeps the last.
  const pipelineWith = ({ ours, upstream }) => {
    const remaining = [...ours];
    const fake = {
      cleanupDirectory: jest.fn(async (directory) => {
        await fs.rm(directory, { force: true, recursive: true });
      }),
      downloadPackage: jest.fn(async (_spec, directory) => {
        await fs.mkdir(directory, { recursive: true });
      }),
      removeNpmrc: jest.fn(async () => {}),
      testPackage: jest.fn(async (directory) => {
        let result = upstream;
        if (directory === temporaryDirectory) {
          result = remaining.length > 1 ? remaining.shift() : remaining[0];
        }
        fake.lastTest = result;
        return Boolean(result?.alone?.passed || result?.linked?.passed);
      }),
    };
    return fake;
  };

  const judge = async (fake, context = { upstreamSpec: 'x@1.0.0' }) => {
    const bumpResult = {
      changes: [{ depName: 'a', from: '^1.0.0', to: '^2.0.0' }],
      updatedCount: 1,
    };
    const judged = await judgeCandidate(
      fake,
      { startedAt: Date.now(), timeout: 300_000, ...context },
      {
        bumpResult,
        packageJson: { dependencies: {}, version: '1.0.0-depup.0' },
        scopedName: '@depup/x',
        targetDirectory: temporaryDirectory,
      },
    );
    return { ...judged, held: Object.keys(bumpResult.held ?? {}) };
  };

  it('is not-importable when upstream installs and fails the same way', async () => {
    const fake = pipelineWith({ ours: [noEntry], upstream: noEntry });

    await expect(judge(fake)).resolves.toStrictEqual({
      held: [],
      needsSelf: false,
      verdict: 'not-importable',
    });

    const [spec, scratch] = fake.downloadPackage.mock.calls[0];
    expect(spec).toBe('x@1.0.0');
    expect(fake.testPackage.mock.calls[1]).toStrictEqual([
      scratch,
      '@depup/x',
      undefined,
      300_000,
    ]);
    expect(existsSync(scratch)).toBe(false);
  });

  it.each([
    ['upstream imports', { ours: [noEntry], upstream: passes }],
    [
      'the error differs',
      {
        ours: [noEntry],
        upstream: { alone: failure('other'), installed: true },
      },
    ],
    [
      'only the exit code differs',
      {
        ours: [noEntry],
        upstream: { alone: failure('no entry', 2), installed: true },
      },
    ],
    [
      'upstream does not install',
      { ours: [noEntry], upstream: { ...noEntry, installed: false } },
    ],
    [
      'our copy never installed',
      { ours: [{ ...noEntry, installed: false }], upstream: noEntry },
    ],
    [
      'neither copy said why',
      {
        ours: [{ alone: failure(''), installed: true }],
        upstream: { alone: failure(''), installed: true },
      },
    ],
    ['our copy was never tested', { ours: [undefined], upstream: noEntry }],
  ])('is failed when %s', async (_label, results) => {
    await expect(judge(pipelineWith(results))).resolves.toStrictEqual({
      held: [],
      needsSelf: false,
      verdict: 'failed',
    });
  });

  it('is failed when the upstream download fails', async () => {
    const fake = pipelineWith({ ours: [noEntry], upstream: noEntry });
    fake.downloadPackage.mockRejectedValue(new Error('offline'));

    await expect(judge(fake)).resolves.toMatchObject({ verdict: 'failed' });
    expect(fake.cleanupDirectory).toHaveBeenCalledTimes(1);
  });

  it('does not download when there is no upstream to compare', async () => {
    const fake = pipelineWith({ ours: [noEntry], upstream: noEntry });

    await expect(judge(fake, {})).resolves.toMatchObject({ verdict: 'failed' });
    expect(fake.downloadPackage).not.toHaveBeenCalled();
  });

  // Like nx: it needs its own name, and even then starts a program that prints
  // help and exits 1, for upstream too.
  describe('a program that needs its own name and exits 1', () => {
    const missing = failure('Missing Platform Dependency');
    const help = failure('no command given');
    const crash = failure('TypeError: terminalWidth is not a function');
    const upstream = {
      alone: failure('not a workspace'),
      installed: true,
      linked: help,
    };
    const ours = (linked) => ({ alone: missing, installed: true, linked });

    it('is published with its own name when it then does as upstream', async () => {
      await expect(
        judge(pipelineWith({ ours: [ours(help)], upstream })),
      ).resolves.toStrictEqual({
        held: [],
        needsSelf: true,
        verdict: 'not-importable',
      });
    });

    it('holds the bump that makes it do worse than upstream', async () => {
      await expect(
        judge(pipelineWith({ ours: [ours(crash), ours(help)], upstream })),
      ).resolves.toStrictEqual({
        held: ['a'],
        needsSelf: true,
        verdict: 'not-importable',
      });
    });

    it('is failed when both only look alike without the name', async () => {
      await expect(
        judge(
          pipelineWith({
            ours: [ours(crash)],
            upstream: { ...upstream, alone: missing },
          }),
        ),
      ).resolves.toMatchObject({ verdict: 'failed' });
    });
  });
});

describe('testPackage when the test project will not install', () => {
  it('does not count as installed, so upstream cannot excuse it', async () => {
    const depup = new DepUp();
    jest.spyOn(depup, 'installProductionDeps').mockResolvedValue(true);
    jest.spyOn(depup, 'runTestInTempDir').mockImplementation(async () => {
      jest.spyOn(depup, 'tryInstallMethods').mockReturnValue(false);
      await depup.installTestDeps(temporaryDirectory, false, 1000);
      throw new Error('cannot find package');
    });

    await depup.testPackage(temporaryDirectory, '@depup/x', false, 1000);

    expect(depup.lastTest.installed).toBe(false);
  });
});

describe('countVerificationFailures', () => {
  const failure = (overrides) => ({
    harness: SMOKE_HARNESS,
    smokeTest: 'failed',
    status: 'failed',
    ...overrides,
  });

  it('counts only failures from the current harness that never published', () => {
    expect(
      countVerificationFailures({
        0: failure(),
        1: failure({ harness: undefined }),
        2: failure({ status: 'published' }),
        3: failure({ smokeTest: 'not-importable' }),
      }),
    ).toBe(1);
  });
});
