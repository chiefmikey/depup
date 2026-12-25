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
import {
  judgeFailedTest,
  normalizeImportError,
  withConsumerManifest,
} from '../smoke-test.mjs';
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
});

describe('normalizeImportError', () => {
  it('gives the same text for two copies of a package', async () => {
    const other = path.join(temporaryDirectory, 'other');
    await fs.mkdir(other);
    const message = (directory) =>
      `Import failed: Cannot find module '${directory}/index.js'\n`;

    await expect(
      normalizeImportError(message(temporaryDirectory), temporaryDirectory),
    ).resolves.toBe(await normalizeImportError(message(other), other));
  });

  it('treats a missing stderr as empty', async () => {
    await expect(
      normalizeImportError(undefined, temporaryDirectory),
    ).resolves.toBe('');
  });
});

describe('judgeFailedTest', () => {
  const failedAlike = { importError: 'no entry', installed: true };

  const pipelineWith = (upstream, { bumped = failedAlike, passed } = {}) => {
    const fake = {
      cleanupDirectory: jest.fn(async (directory) => {
        await fs.rm(directory, { force: true, recursive: true });
      }),
      downloadPackage: jest.fn(async () => {}),
      lastTest: bumped,
      removeNpmrc: jest.fn(async () => {}),
      testPackage: jest.fn(async () => {
        fake.lastTest = upstream;
        return Boolean(passed);
      }),
    };
    return fake;
  };

  const judge = (pipeline, context = { upstreamSpec: 'x@1.0.0' }) =>
    judgeFailedTest(
      pipeline,
      { startedAt: Date.now(), timeout: 1000, ...context },
      {
        bumpResult: { changes: [], updatedCount: 0 },
        packageJson: { version: '1.0.0-depup.0' },
        scopedName: '@depup/x',
        targetDirectory: temporaryDirectory,
      },
    );

  it('is not-importable when upstream installs and fails with the same error', async () => {
    const fake = pipelineWith(failedAlike);

    await expect(judge(fake)).resolves.toBe('not-importable');

    const [spec, scratch] = fake.downloadPackage.mock.calls[0];
    expect(spec).toBe('x@1.0.0');
    expect(fake.testPackage.mock.calls[0][1]).toBe('@depup/x');
    expect(existsSync(scratch)).toBe(false);
  });

  it.each([
    ['upstream imports', { installed: true }, { passed: true }],
    ['the error differs', { importError: 'other', installed: true }, {}],
    ['upstream does not install', { ...failedAlike, installed: false }, {}],
    [
      'our copy never installed',
      failedAlike,
      { bumped: { ...failedAlike, installed: false } },
    ],
    [
      'neither copy gave an import error',
      { installed: true },
      { bumped: { installed: true } },
    ],
    ['our copy was never tested', failedAlike, { bumped: null }],
  ])('is failed when %s', async (_label, upstream, options) => {
    await expect(judge(pipelineWith(upstream, options))).resolves.toBe(
      'failed',
    );
  });

  it('is failed when the upstream download fails', async () => {
    const fake = pipelineWith(failedAlike);
    fake.downloadPackage.mockRejectedValue(new Error('offline'));

    await expect(judge(fake)).resolves.toBe('failed');
    expect(fake.cleanupDirectory).toHaveBeenCalledTimes(1);
  });

  it('does not download when there is no upstream to compare', async () => {
    const fake = pipelineWith(failedAlike);

    await expect(judge(fake, {})).resolves.toBe('failed');
    expect(fake.downloadPackage).not.toHaveBeenCalled();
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
