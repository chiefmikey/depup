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

import { DepUp } from '../depup.mjs';
import { ownVersionNote, testWithOriginalVersion } from '../own-version.mjs';
import { judgeCandidate } from '../smoke-test.mjs';

const VERSION = '1.2.3-depup.4';
const NOT_FOUND = `404 for https://example.com/v${VERSION}/x-v${VERSION}.zip`;

let temporaryDirectory;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'own-version-'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(temporaryDirectory, { force: true, recursive: true });
});

const writeFiles = async (files) => {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(temporaryDirectory, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
  }
};
const read = (name) => fs.readFile(path.join(temporaryDirectory, name), 'utf8');
const failure = (stderr) => ({
  alone: { exitCode: 1, passed: false, stderr },
  installed: true,
  passed: false,
});
const PASSED = { alone: { passed: true }, installed: true, passed: true };

// Test the package in the temporary directory; each run takes the next result.
const testPackage = async (...results) => {
  const run = jest.fn();
  for (const result of results) {
    run.mockResolvedValueOnce(result);
  }
  const bumpResult = { changes: [], updatedCount: 0 };
  const result = await testWithOriginalVersion(
    {
      bumpResult,
      packageJson: { version: VERSION },
      targetDirectory: temporaryDirectory,
    },
    run,
  );
  return { bumpResult, result, runs: run.mock.calls.length };
};

describe('testWithOriginalVersion', () => {
  it('makes a package that fails naming our version read the original', async () => {
    await writeFiles({
      'install.js': "const { version } = require('./package');\n",
      'package.json': JSON.stringify({ main: 'install.js', version: VERSION }),
    });

    await expect(
      testPackage(failure(NOT_FOUND), PASSED),
    ).resolves.toStrictEqual({
      bumpResult: {
        changes: [],
        originalVersionIn: ['install.js'],
        updatedCount: 0,
      },
      result: PASSED,
      runs: 2,
    });
    await expect(read('install.js')).resolves.toBe(
      `const { version } = Object.assign({}, require('./package'), { version: "1.2.3" });\n`,
    );
  });

  it('counts the error of the run under its own name too', async () => {
    await writeFiles({ 'a.js': "require('./package.json').version;" });
    const { runs } = await testPackage(
      { ...failure('cannot find itself'), linked: failure(NOT_FOUND).alone },
      PASSED,
    );

    expect(runs).toBe(2);
  });

  it('changes only what reads the package.json of the package', async () => {
    const untouched = {
      'lib/other.js': "require('./package.json');",
      'lib/package.json': '{}',
      'node_modules/dep/index.js': "require('../../package.json');",
      'notes.md': "require('./package.json')",
      'other.js': "require('./package-lock'); loader.require('./package');",
    };
    await writeFiles({
      ...untouched,
      'lib/own.cjs': 'module.exports = require("../package.json").version;',
    });

    const { bumpResult } = await testPackage(failure(NOT_FOUND), PASSED);

    expect(bumpResult.originalVersionIn).toStrictEqual([
      path.join('lib', 'own.cjs'),
    ]);
    await expect(read('lib/own.cjs')).resolves.toBe(
      'module.exports = Object.assign({}, require("../package.json"), { version: "1.2.3" }).version;',
    );

    for (const [name, content] of Object.entries(untouched)) {
      await expect(read(name)).resolves.toBe(content);
    }
  });

  it.each([
    ['it passes', PASSED],
    ['the error does not name our version', failure('no entry')],
    ['the run left no error', { installed: false, passed: false }],
  ])('leaves the code alone when %s', async (_label, result) => {
    const source = "require('./package').version;";
    await writeFiles({ 'index.js': source });

    await expect(testPackage(result)).resolves.toStrictEqual({
      bumpResult: { changes: [], updatedCount: 0 },
      result,
      runs: 1,
    });
    await expect(read('index.js')).resolves.toBe(source);
  });

  it('does not test again when nothing reads the version', async () => {
    await writeFiles({ 'index.js': 'throw new Error();' });

    await expect(testPackage(failure(NOT_FOUND))).resolves.toMatchObject({
      result: failure(NOT_FOUND),
      runs: 1,
    });
  });
});

describe('judgeCandidate with a package that downloads its own release', () => {
  // The import works when the code reads a version that was released, and, when
  // `breaks` is set, only without that bump.
  const judge = async ({ breaks } = {}) => {
    const depup = new DepUp();
    const install = "const { version } = require('./package');";
    await writeFiles({ 'install.js': install });
    jest
      .spyOn(depup, 'downloadPackage')
      .mockImplementation(async (_spec, directory) => {
        await fs.mkdir(directory, { recursive: true });
        await fs.writeFile(path.join(directory, 'install.js'), install);
        await fs.writeFile(path.join(directory, 'package.json'), '{}');
      });
    const packageJson = { dependencies: { a: '^2.0.0' }, version: VERSION };
    jest.spyOn(depup, 'testPackage').mockImplementation(async (directory) => {
      let error;
      if (directory === temporaryDirectory) {
        const code = await fs.readFile(
          path.join(directory, 'install.js'),
          'utf8',
        );
        if (code === install) {
          error = NOT_FOUND;
        } else if (packageJson.dependencies.a === breaks) {
          error = 'broken by the bump';
        }
      }
      depup.lastTest = error ? failure(error) : PASSED;
      return !error;
    });
    const bumpResult = {
      changes: [{ depName: 'a', from: '^1.0.0', to: '^2.0.0' }],
      updatedCount: 1,
    };
    const judged = await judgeCandidate(
      depup,
      { startedAt: Date.now(), timeout: 300_000, upstreamSpec: 'x@1.2.3' },
      {
        bumpResult,
        packageJson,
        scopedName: '@depup/x',
        targetDirectory: temporaryDirectory,
      },
    );
    return { bumpResult, ...judged };
  };

  it('passes, and says which file was changed', async () => {
    await expect(judge()).resolves.toMatchObject({
      bumpResult: { originalVersionIn: ['install.js'], updatedCount: 1 },
      verdict: 'passed',
    });
  });

  it('is changed again in the fresh copy that holds a bump', async () => {
    const { bumpResult, verdict } = await judge({ breaks: '^2.0.0' });

    expect(verdict).toBe('passed');
    expect(Object.keys(bumpResult.held)).toStrictEqual(['a']);
    expect(bumpResult.originalVersionIn).toStrictEqual(['install.js']);
    await expect(read('install.js')).resolves.toContain('version: "1.2.3"');
  });

  it('writes the changed files to changes.json', async () => {
    const changes = await new DepUp().writeChangesJson(
      { changes: [], originalVersionIn: ['install.js'] },
      temporaryDirectory,
    );

    expect(changes.originalVersionIn).toStrictEqual(['install.js']);
    expect(JSON.parse(await read('changes.json'))).toStrictEqual(changes);
  });
});

describe('ownVersionNote', () => {
  it('names the changed files, or says nothing', () => {
    expect(ownVersionNote(['install.js']).at(-1)).toBe('- `install.js`');
    expect(ownVersionNote()).toStrictEqual([]);
  });
});
