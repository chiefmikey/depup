import { execFileSync } from 'node:child_process';
import { promises as fs, readFileSync } from 'node:fs';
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
import { importScript } from '../import-test.mjs';

const NAME = '@depup/fixture';
// A package that listens for connections as soon as it is imported.
const SERVER =
  "require('node:net').createServer().listen(0, '127.0.0.1'); process.exit = () => {};";
const EXITS_WITHOUT_ITSELF = `
try {
  require('fixture/package.json');
} catch {
  console.error('Missing Platform Dependency');
  process.exit(1);
}`;

let directory;
let depup;

// The real import test on a package of our own. Only the installs are replaced:
// the test project gets the link npm would make.
beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'import-test-'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  depup = new DepUp();
  depup.originalName = 'fixture';
  jest.spyOn(depup, 'installProductionDeps').mockResolvedValue(true);
  jest
    .spyOn(depup, 'installTestDeps')
    .mockImplementation(async (testDirectory) => {
      const link = path.join(testDirectory, 'node_modules', NAME);
      await fs.mkdir(path.dirname(link), { recursive: true });
      await fs.symlink(directory, link, 'dir');
    });
  jest.spyOn(depup, 'installPeers').mockImplementation(async () => {
    const peer = path.join(directory, 'node_modules', 'peer');
    await fs.mkdir(peer, { recursive: true });
    await fs.writeFile(path.join(peer, 'index.js'), '');
    return true;
  });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(directory, { force: true, recursive: true });
});

const testFixture = async (code, manifest = {}) => {
  await fs.writeFile(
    path.join(directory, 'package.json'),
    JSON.stringify({ name: NAME, version: '1.0.0', ...manifest }),
  );
  await fs.writeFile(path.join(directory, 'index.js'), code);
  return depup.testPackage(directory, NAME, false, 300_000);
};

describe('a package that keeps running after the import', () => {
  const countAsLeftRunningAtOnce = () =>
    jest
      .spyOn(depup, 'writeTestFiles')
      .mockImplementation((testDirectory, _directory, name) =>
        fs.writeFile(
          path.join(testDirectory, 'test.mjs'),
          importScript(name, 0),
        ),
      );

  it('passes when it left a server running', async () => {
    countAsLeftRunningAtOnce();

    await expect(testFixture(SERVER)).resolves.toBe(true);
  });

  it('fails when it crashes after the import, server or not', async () => {
    await expect(
      testFixture(
        `${SERVER} setTimeout(() => { throw new Error('late'); }, 1);`,
      ),
    ).resolves.toBe(false);
    expect(depup.lastTest.alone.stderr).toContain('late');
  });

  it('is judged by its own exit when it exits', async () => {
    await expect(
      testFixture('setTimeout(() => process.exit(3), 1);'),
    ).resolves.toBe(false);
    expect(depup.lastTest.alone.exitCode).toBe(3);
  });

  it('does not keep a finished package waiting', async () => {
    let output;
    jest
      .spyOn(depup, 'executeImportTest')
      .mockImplementation(async (testDirectory) => {
        output = execFileSync(process.execPath, ['test.mjs'], {
          cwd: testDirectory,
          encoding: 'utf8',
        });
      });

    await testFixture('');

    expect(output).toContain('Import successful');
    expect(output).not.toContain('Still running');
  });
});

describe('a package that needs its original name', () => {
  it('is tested with the name whatever its error says', async () => {
    await expect(testFixture(EXITS_WITHOUT_ITSELF)).resolves.toBe(true);
    expect(depup.lastTest).toMatchObject({
      alone: { passed: false, stderr: 'Missing Platform Dependency' },
      linked: { passed: true },
    });
  });

  it('is not tested with the name when it passes without', async () => {
    await expect(testFixture('')).resolves.toBe(true);
    expect(depup.lastTest.linked).toBeUndefined();
  });

  it('keeps both failures when the name does not help', async () => {
    await expect(testFixture("throw new Error('broken')")).resolves.toBe(false);
    expect(depup.lastTest).toMatchObject({
      alone: { exitCode: 1, stderr: 'Import failed: broken' },
      linked: { exitCode: 1, stderr: 'Import failed: broken' },
    });
  });

  it('is not tried again when the import never finished', async () => {
    const hung = Object.assign(new Error('killed'), { code: 'ETIMEDOUT' });
    const run = jest.spyOn(depup, 'executeImportTest').mockRejectedValue(hung);

    await expect(testFixture('')).resolves.toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('a package that lacks a peer', () => {
  const peerDependencies = { peer: '^1.0.0' };

  it.each([['peer'], ['peer/index.js']])(
    'is tested again with its peers when it requires %s',
    async (specifier) => {
      await expect(
        testFixture(`require('${specifier}');`, { peerDependencies }),
      ).resolves.toBe(true);
      expect(depup.installPeers.mock.calls).toStrictEqual([
        [directory, peerDependencies, false, 300_000],
      ]);
      expect(depup.lastTest.linked).toBeUndefined();
    },
  );

  it('gets its peers when only its own name leads to the error', async () => {
    await expect(
      testFixture(`${EXITS_WITHOUT_ITSELF} require('peer');`, {
        peerDependencies,
      }),
    ).resolves.toBe(true);
    expect(depup.lastTest.linked.passed).toBe(true);
  });

  it('installs them once, even when that does not help', async () => {
    depup.installPeers.mockResolvedValue(true);

    await expect(
      testFixture("require('peer');", { peerDependencies }),
    ).resolves.toBe(false);
    expect(depup.installPeers).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'is optional',
      { peerDependencies, peerDependenciesMeta: { peer: { optional: true } } },
    ],
    ['is not declared', {}],
  ])('stays failed when the peer %s', async (_label, manifest) => {
    await expect(testFixture("require('peer');", manifest)).resolves.toBe(
      false,
    );
    expect(depup.installPeers).not.toHaveBeenCalled();
  });
});

describe('installPeers', () => {
  it('adds the peers to the tree that is there, without scripts', async () => {
    depup.installPeers.mockRestore();
    const manifestPath = path.join(directory, 'package.json');
    const manifest = JSON.stringify({ dependencies: { a: '1.0.0' } });
    await fs.writeFile(manifestPath, manifest);
    let installed;
    const install = jest
      .spyOn(depup, 'tryInstallMethods')
      .mockImplementation(() => {
        installed = JSON.parse(readFileSync(manifestPath));
        return true;
      });

    await expect(
      depup.installPeers(directory, { peer: '^1.0.0' }, false, 1000),
    ).resolves.toBe(true);

    expect(installed.dependencies).toStrictEqual({
      a: '1.0.0',
      peer: '^1.0.0',
    });
    expect(install.mock.calls[0][0]).toStrictEqual([
      [
        'npm',
        ['install', '--omit=dev', '--legacy-peer-deps', '--ignore-scripts'],
      ],
    ]);
    await expect(fs.readFile(manifestPath, 'utf8')).resolves.toBe(manifest);
  });
});
