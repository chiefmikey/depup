/**
 * After the token cutoff (scripts/publish-policy.mjs) a package name that was
 * never published as @depup cannot be first-published, so discovery skips it
 * (queued, nothing stored) instead of staging it. Every test pins the cutoff
 * with the DEPUP_TOKEN_PUBLISH_UNTIL override or the injectable clock, so none
 * depends on the real date.
 */
import { promises as fsPromises } from 'node:fs';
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

import { PackageDiscoverer } from '../cron-discover.mjs';
import {
  excludeNeverPublished,
  hasBeenPublished,
  hasPublishedRevision,
} from '../utilities.mjs';

const PAST_CUTOFF = '2000-01-01T00:00:00Z';
const FUTURE_CUTOFF = '2999-01-01T00:00:00Z';
const QUEUED_LINE =
  'new package(s) queued: awaiting npm namespace-wide trusted publishing';

const revision = (status) => ({ 1: { smokeTest: 'passed', status } });
const loggedLines = (spy) => spy.mock.calls.map((call) => String(call[0]));

describe('hasPublishedRevision', () => {
  it('is true only when some revision of some version is published', () => {
    expect(
      hasPublishedRevision({
        '1.0.0': { 1: { status: 'skipped' }, 2: { status: 'published' } },
      }),
    ).toBe(true);
    expect(hasPublishedRevision({ '1.0.0': revision('skipped') })).toBe(false);
    expect(hasPublishedRevision({ '1.0.0': revision('failed') })).toBe(false);
    expect(hasPublishedRevision({ '1.0.0': revision('prepared') })).toBe(false);
  });

  it('is false for empty and malformed data', () => {
    expect(hasPublishedRevision({})).toBe(false);
    expect(hasPublishedRevision([])).toBe(false);
    expect(hasPublishedRevision(null)).toBe(false);
    expect(hasPublishedRevision({ '1.0.0': null })).toBe(false);
    expect(hasPublishedRevision({ '1.0.0': { 1: null } })).toBe(false);
  });
});

describe('hasBeenPublished / excludeNeverPublished', () => {
  let root;

  const writeIntegrity = async (name, content) => {
    const directory = path.join(root, 'packages', name);
    await fsPromises.mkdir(directory, { recursive: true });
    await fsPromises.writeFile(
      path.join(directory, 'integrity.json'),
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  };

  beforeEach(async () => {
    root = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'depup-queued-'));
  });

  afterEach(async () => {
    await fsPromises.rm(root, { force: true, recursive: true });
  });

  it('is false for a name with no directory or no published revision', async () => {
    await writeIntegrity('only-skipped', { '1.0.0': revision('skipped') });
    await writeIntegrity('@scope/only-failed', {
      '1.0.0': revision('failed'),
    });

    await expect(hasBeenPublished('brand-new', root)).resolves.toBe(false);
    await expect(hasBeenPublished('only-skipped', root)).resolves.toBe(false);
    await expect(hasBeenPublished('@scope/only-failed', root)).resolves.toBe(
      false,
    );
  });

  it('is true for a name with a published revision, scoped or not', async () => {
    await writeIntegrity('old', { '1.0.0': revision('published') });
    await writeIntegrity('@scope/old', { '2.0.0': revision('published') });

    await expect(hasBeenPublished('old', root)).resolves.toBe(true);
    await expect(hasBeenPublished('@scope/old', root)).resolves.toBe(true);
  });

  it('treats unreadable or odd input as published (never silently queued)', async () => {
    await writeIntegrity('corrupt', '{ not json');

    await expect(hasBeenPublished('corrupt', root)).resolves.toBe(true);
    await expect(hasBeenPublished('../escape', root)).resolves.toBe(true);
    await expect(hasBeenPublished('', root)).resolves.toBe(true);
    await expect(hasBeenPublished(undefined, root)).resolves.toBe(true);
  });

  it('keeps only previously published packages, in order', async () => {
    await writeIntegrity('b', { '1.0.0': revision('published') });
    await writeIntegrity('d', { '1.0.0': revision('published') });

    const kept = await excludeNeverPublished(
      [{ name: 'b' }, { name: 'c' }, { name: 'd' }, { name: 'e' }],
      root,
    );

    expect(kept.map((package_) => package_.name)).toStrictEqual(['b', 'd']);
  });
});

describe('cron-discover.mjs -- queued new names after the token cutoff', () => {
  const saved = {};
  let discoverer;
  let exitSpy;
  let originalCwd;
  let root;

  const publish = async (name) => {
    const directory = path.join(root, 'packages', name);
    await fsPromises.mkdir(directory, { recursive: true });
    await fsPromises.writeFile(
      path.join(directory, 'integrity.json'),
      JSON.stringify({ '1.0.0': revision('published') }),
    );
  };

  const stubRun = (names, failing = new Set()) => {
    jest
      .spyOn(discoverer, 'getTopPackages')
      .mockResolvedValue(names.map((name) => ({ name, version: '1.0.0' })));
    return jest
      .spyOn(discoverer, 'processPackage')
      .mockImplementation(async (package_) => {
        if (failing.has(package_.name)) {
          throw new Error(`Failed to process ${package_.name}@1.0.0: Exit 1`);
        }
      });
  };

  beforeEach(async () => {
    for (const key of [
      'DEPUP_STAGE_DIR',
      'DEPUP_TOKEN_PUBLISH_UNTIL',
      'NPM_TOKEN',
    ]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    process.env.NPM_TOKEN = 'test-token';
    root = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'depup-queued-'));
    originalCwd = process.cwd;
    process.cwd = () => root;
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});
    discoverer = new PackageDiscoverer();
    discoverer.rateLimitDelay = 0;
    discoverer.concurrentPackages = 100;
  });

  afterEach(async () => {
    process.cwd = originalCwd;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    jest.restoreAllMocks();
    await fsPromises.rm(root, { force: true, recursive: true });
  });

  it('skips never-published names after the cutoff and reports queued=', async () => {
    process.env.DEPUP_TOKEN_PUBLISH_UNTIL = PAST_CUTOFF;
    await publish('old-pkg');
    await fsPromises.mkdir(path.join(root, 'packages', 'skipped-only'), {
      recursive: true,
    });
    await fsPromises.writeFile(
      path.join(root, 'packages', 'skipped-only', 'integrity.json'),
      JSON.stringify({ '1.0.0': revision('skipped') }),
    );
    const processSpy = stubRun(['brand-new', 'old-pkg', 'skipped-only']);

    await discoverer.main();

    expect(
      processSpy.mock.calls.map(([package_]) => package_.name),
    ).toStrictEqual(['old-pkg']);
    expect(console.log).toHaveBeenCalledWith(`2 ${QUEUED_LINE}`);
    expect(console.log).toHaveBeenCalledWith(
      'DEPUP_SUMMARY processed=1 failed=0 skipped=0 queued=2',
    );
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('prints the queued line once, not one line per package', async () => {
    process.env.DEPUP_TOKEN_PUBLISH_UNTIL = PAST_CUTOFF;
    stubRun(['new-a', 'new-b', 'new-c']);

    await discoverer.main();

    const lines = loggedLines(console.log);

    expect(lines.filter((line) => line.includes(QUEUED_LINE))).toHaveLength(1);
    expect(lines.join('\n')).not.toContain('DEPUP_QUEUED');
    expect(lines).toContain(
      'DEPUP_SUMMARY processed=0 failed=0 skipped=0 queued=3',
    );
  });

  it('puts queued= after fetchfailed= when both are non-zero', async () => {
    process.env.DEPUP_TOKEN_PUBLISH_UNTIL = PAST_CUTOFF;
    stubRun(['new-a']);
    discoverer.versionFetchFailures = 2;

    await discoverer.main();

    expect(console.log).toHaveBeenCalledWith(
      expect.stringMatching(
        /^DEPUP_SUMMARY processed=0 failed=0 skipped=0 fetchfailed=2 queued=1$/u,
      ),
    );
  });

  it('leaves behavior unchanged before the cutoff', async () => {
    process.env.DEPUP_TOKEN_PUBLISH_UNTIL = FUTURE_CUTOFF;
    const processSpy = stubRun(['brand-new', 'other-new']);

    await discoverer.main();

    expect(processSpy).toHaveBeenCalledTimes(2);
    expect(console.log).toHaveBeenCalledWith(
      'DEPUP_SUMMARY processed=2 failed=0 skipped=0',
    );
    expect(loggedLines(console.log).join('\n')).not.toContain('queued');
  });

  it('uses the injectable clock against the built-in cutoff when no override is set', async () => {
    discoverer.now = () => new Date('2999-01-01T00:00:00Z');
    stubRun(['brand-new']);

    await discoverer.main();

    expect(console.log).toHaveBeenCalledWith(
      'DEPUP_SUMMARY processed=0 failed=0 skipped=0 queued=1',
    );

    console.log.mockClear();
    discoverer.now = () => new Date('2026-06-01T00:00:00Z');
    const processSpy = stubRun(['brand-new']);

    await discoverer.main();

    expect(processSpy).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith(
      'DEPUP_SUMMARY processed=1 failed=0 skipped=0',
    );
  });

  it('does not count queued names as failed or toward the systemic failure rate', async () => {
    process.env.DEPUP_TOKEN_PUBLISH_UNTIL = PAST_CUTOFF;
    const old = Array.from({ length: 10 }, (_item, index) => `old-${index}`);
    const fresh = Array.from({ length: 15 }, (_item, index) => `new-${index}`);
    await Promise.all(old.map(async (name) => publish(name)));
    stubRun([...fresh, ...old], new Set(old.slice(0, 4)));

    await discoverer.main();

    expect(console.log).toHaveBeenCalledWith(
      'DEPUP_SUMMARY processed=6 failed=4 skipped=0 queued=15',
    );
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it('still exits on a systemic failure of the names that were attempted', async () => {
    process.env.DEPUP_TOKEN_PUBLISH_UNTIL = PAST_CUTOFF;
    const old = Array.from({ length: 10 }, (_item, index) => `old-${index}`);
    await Promise.all(old.map(async (name) => publish(name)));
    stubRun(['new-a', ...old], new Set(old.slice(0, 6)));

    await discoverer.main();

    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  describe('nPM_TOKEN requirement', () => {
    const exitSentinel = new Error('process.exit called');

    beforeEach(() => {
      delete process.env.NPM_TOKEN;
      exitSpy.mockImplementation(() => {
        throw exitSentinel;
      });
    });

    it('aborts without a token before the cutoff', async () => {
      process.env.DEPUP_TOKEN_PUBLISH_UNTIL = FUTURE_CUTOFF;
      stubRun([]);

      await expect(discoverer.main()).rejects.toBe(exitSentinel);

      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining('NPM_TOKEN is required'),
      );
    });

    it('does not abort without a token after the cutoff (OIDC covers existing packages)', async () => {
      process.env.DEPUP_TOKEN_PUBLISH_UNTIL = PAST_CUTOFF;
      await publish('old-pkg');
      const processSpy = stubRun(['old-pkg']);

      await discoverer.main();

      expect(exitSpy).not.toHaveBeenCalled();
      expect(processSpy).toHaveBeenCalledTimes(1);
      expect(loggedLines(console.error).join('\n')).not.toContain(
        'NPM_TOKEN is required',
      );
    });

    it('never requires a token for a staged run', async () => {
      process.env.DEPUP_TOKEN_PUBLISH_UNTIL = FUTURE_CUTOFF;
      process.env.DEPUP_STAGE_DIR = path.join(root, 'stage');
      stubRun(['any-pkg']);

      await discoverer.main();

      expect(exitSpy).not.toHaveBeenCalled();
    });
  });
});
