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
  failsUpstreamToo,
  normalizeImportError,
  withoutDevelopmentDependencies,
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

describe('withoutDevelopmentDependencies', () => {
  const manifest = `{
  "name": "x",
  "dependencies": { "a": "1.0.0" },
  "devDependencies": { "@private/tsconfig": "0.0.0" }
}
`;
  const manifestPath = () => path.join(temporaryDirectory, 'package.json');
  const read = () => fs.readFile(manifestPath(), 'utf8');

  beforeEach(async () => {
    await fs.writeFile(manifestPath(), manifest);
  });

  it('hides devDependencies from the install and restores the bytes', async () => {
    const seen = await withoutDevelopmentDependencies(
      temporaryDirectory,
      async () => JSON.parse(await read()),
    );

    expect(seen).toStrictEqual({ dependencies: { a: '1.0.0' }, name: 'x' });
    await expect(read()).resolves.toBe(manifest);
  });

  it('keeps them hidden until an asynchronous install has finished', async () => {
    const seen = await withoutDevelopmentDependencies(
      temporaryDirectory,
      async () => {
        await new Promise((resolve) => {
          setImmediate(resolve);
        });
        await new Promise((resolve) => {
          setImmediate(resolve);
        });
        return JSON.parse(await read());
      },
    );

    expect(seen.devDependencies).toBeUndefined();
  });

  it('restores the manifest when the install throws', async () => {
    await expect(
      withoutDevelopmentDependencies(temporaryDirectory, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(read()).resolves.toBe(manifest);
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

describe('failsUpstreamToo', () => {
  const context = { timeout: 1000, upstreamSpec: 'x@1.0.0' };
  const names = '@depup/x';
  const failedAlike = { importError: 'no entry', installed: true };

  const pipeline = (upstream, passed = false) => {
    const fake = {
      cleanupDirectory: jest.fn(async (directory) => {
        await fs.rm(directory, { force: true, recursive: true });
      }),
      downloadPackage: jest.fn(async () => {}),
      lastTest: failedAlike,
      removeNpmrc: jest.fn(async () => {}),
      testPackage: jest.fn(async () => {
        fake.lastTest = upstream;
        return passed;
      }),
    };
    return fake;
  };

  it('is true when upstream installs and fails with the same error', async () => {
    const fake = pipeline(failedAlike);

    await expect(failsUpstreamToo(fake, context, names)).resolves.toBe(true);

    const [spec, scratch] = fake.downloadPackage.mock.calls[0];
    expect(spec).toBe('x@1.0.0');
    expect(fake.testPackage.mock.calls[0][1]).toBe('@depup/x');
    expect(existsSync(scratch)).toBe(false);
  });

  it.each([
    ['upstream imports', { installed: true }, true],
    ['the error differs', { importError: 'other', installed: true }, false],
    ['upstream does not install', { ...failedAlike, installed: false }, false],
  ])('is false when %s', async (_label, upstream, passed) => {
    await expect(
      failsUpstreamToo(pipeline(upstream, passed), context, names),
    ).resolves.toBe(false);
  });

  it('is false when the upstream download fails', async () => {
    const fake = pipeline(failedAlike);
    fake.downloadPackage.mockRejectedValue(new Error('offline'));

    await expect(failsUpstreamToo(fake, context, names)).resolves.toBe(false);
    expect(fake.cleanupDirectory).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['there is no upstream to compare', { timeout: 1000 }, failedAlike],
    ['our copy never installed', context, { ...failedAlike, installed: false }],
    ['our copy gave no import error', context, { installed: true }],
  ])('does not download when %s', async (_label, given, bumped) => {
    const fake = pipeline(failedAlike);
    fake.lastTest = bumped;

    await expect(failsUpstreamToo(fake, given, names)).resolves.toBe(false);
    expect(fake.downloadPackage).not.toHaveBeenCalled();
  });
});

describe('maybeTest with a package upstream cannot import either', () => {
  it('lets it publish as not-importable', async () => {
    const depup = new DepUp();
    jest.spyOn(depup, 'downloadPackage').mockResolvedValue();
    jest.spyOn(depup, 'removeNpmrc').mockResolvedValue();
    jest.spyOn(depup, 'testPackage').mockImplementation(async () => {
      depup.lastTest = { importError: 'types only', installed: true };
      return false;
    });

    const result = await depup.maybeTest(
      { shouldTest: true, timeout: 1000, upstreamSpec: 'x@1.0.0' },
      temporaryDirectory,
      '@depup/x',
      { version: '1.0.0-depup.0' },
    );

    expect(result).toBe('not-importable');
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
