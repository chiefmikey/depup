/**
 * Trusted Publishing arming: the pure helpers (names, failure classes,
 * validation, selection), the ledger file, and arm() with an injected `run`
 * and `getOtp` so no real `npm` or vault is ever called.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';

import {
  arm,
  chooseToArm,
  classifyFailure,
  emptyLedger,
  errorLine,
  exitCode,
  EXPIRY_MS,
  LEDGER_VERSION,
  MAX_CONSECUTIVE_DEFERRED,
  publishedName,
  publishedSince,
  readLedger,
  STUCK_FAILED_REVISIONS,
  stuckNames,
  usedTrustSince,
  writeLedger,
} from '../trust-arm.mjs';
import { SMOKE_HARNESS } from '../utilities.mjs';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-06-10T12:00:00.000Z');

let root;
let counter;
let clock;

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'trust-arm-'));
  counter = 0;
});

// Date.now is controlled so the 20 s code-refresh floor passes without
// waiting (node:timers/promises sleeps are not covered by jest fake timers).
beforeEach(() => {
  clock = 1_800_000_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(() => {
  rmSync(root, { force: true, recursive: true });
});

const newLedgerFile = () => {
  counter += 1;
  return path.join(root, `ledger-${counter}.json`);
};

const ago = (hours) => new Date(NOW - hours * HOUR).toISOString();

const ledgerWith = (parts) => ({ ...emptyLedger('cron.yml'), ...parts });

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

const published = (timestamp) => ({
  '1.0.0': { 'rev-0': { status: 'published', timestamp } },
});

/** A run() that answers from `answer(args, callIndex)` and records calls. */
const makeRun = (answer = () => ({ kind: 'ok', stdout: '' })) => {
  const calls = [];
  const run = async ({ args, otp }) => {
    calls.push({ args, otp });
    // Each call moves the clock past the code-refresh floor.
    clock += 20_000;
    return answer(args, calls.length - 1);
  };
  return { calls, run };
};

const readCode = async () => '123456';

/** A packument whose 1.0.0 was uploaded at `timestamp`, trusted or not. */
const packument = (timestamp, trusted = true) => ({
  time: { '1.0.0': timestamp },
  versions: {
    '1.0.0': {
      _npmUser: trusted ? { trustedPublisher: { id: 'github' } } : {},
    },
  },
});

// Unless a test says otherwise, npm knows none of the names.
const noPackument = async () => null;

const armWith = (options) =>
  arm({
    backoffMs: 0,
    getOtp: readCode,
    now: NOW,
    readDocument: noPackument,
    sleepMs: 0,
    ...options,
  });

describe('publishedName', () => {
  it('prefixes unscoped names', () => {
    expect(publishedName('lodash')).toBe('@depup/lodash');
  });

  it('flattens scoped names', () => {
    expect(publishedName('@babel/core')).toBe('@depup/babel__core');
  });
});

describe('classifyFailure', () => {
  it.each([
    ['npm error code EOTP', 'otp'],
    ['This operation requires a one-time password', 'otp'],
    ['npm error code E409 conflict', 'exists'],
    ['npm error code E404', 'missing'],
    ['npm error code E429', 'rate'],
    ['npm error code ERR_SSL_TLSV1_ALERT_DECODE_ERROR', 'network'],
    ['npm error code ECONNRESET', 'network'],
    ['npm error code E503', 'network'],
    ['something exploded', 'unknown'],
  ])('%s -> %s', (text, kind) => {
    expect(classifyFailure(text)).toBe(kind);
  });
});

describe('publishedSince', () => {
  const since = '2026-06-01T00:00:00.000Z';

  it('is true for a published revision newer than since', () => {
    expect(publishedSince(published('2026-06-02T00:00:00.000Z'), since)).toBe(
      true,
    );
  });

  it('is false for a published revision older than since', () => {
    expect(publishedSince(published('2026-05-30T00:00:00.000Z'), since)).toBe(
      false,
    );
  });

  it('ignores revisions that are not published', () => {
    const data = {
      '1.0.0': {
        'rev-0': { status: 'failed', timestamp: '2026-06-05T00:00:00.000Z' },
      },
    };

    expect(publishedSince(data, since)).toBe(false);
  });

  it.each([
    [undefined],
    [null],
    [{}],
    [{ '1.0.0': null }],
    [{ '1.0.0': { 'rev-0': null } }],
    [{ '1.0.0': { 'rev-0': { status: 'published' } } }],
  ])('is false for malformed or empty data %j', (data) => {
    expect(publishedSince(data, since)).toBe(false);
  });
});

describe('errorLine', () => {
  it('returns the first npm error line without URLs or one-time codes', () => {
    const stderr =
      'npm notice hi\nnpm error Open https://x.example/auth\nnpm error code E403 otp 123456 rejected\n';

    expect(errorLine({ stderr })).toBe('npm error code E403 otp *** rejected');
  });

  it('says so when there is no npm error line', () => {
    expect(errorLine({})).toBe('no npm error line');
  });
});

describe('stuckNames', () => {
  const failed = (count) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `rev-${index}`,
        { harness: SMOKE_HARNESS, smokeTest: 'failed', status: 'failed' },
      ]),
    );

  it('counts only failed verifications, never a failed publish', () => {
    const entry = (name, revision) => ({
      integrityData: {
        '1.0.0': { 0: revision, 1: revision, 2: revision },
      },
      name,
    });
    const revision = (smokeTest) => ({
      harness: SMOKE_HARNESS,
      smokeTest,
      status: 'failed',
    });

    const stuck = stuckNames([
      entry('unarmed', revision('passed')),
      entry('unarmed-untestable', revision('not-importable')),
      entry('old-verdict', { smokeTest: 'failed', status: 'failed' }),
      entry('broken', revision('failed')),
    ]);

    expect([...stuck]).toStrictEqual(['@depup/broken']);
  });

  it('flags a latest version with enough failed revisions and none published', () => {
    const stuck = stuckNames([
      { integrityData: { '1.0.0': failed(1) }, name: 'ok' },
      {
        integrityData: {
          '1.0.0': { 'rev-0': { status: 'published' } },
          '1.1.0': failed(STUCK_FAILED_REVISIONS),
        },
        name: 'commander',
      },
    ]);

    expect([...stuck]).toStrictEqual(['@depup/commander']);
  });

  it('does not flag a version with a published revision or too few failures', () => {
    const stuck = stuckNames([
      {
        integrityData: {
          '2.0.0': {
            ...failed(STUCK_FAILED_REVISIONS),
            'rev-9': { status: 'published' },
          },
        },
        name: 'published',
      },
      {
        integrityData: { '2.0.0': failed(STUCK_FAILED_REVISIONS - 1) },
        name: 'few',
      },
      { integrityData: undefined, name: 'none' },
    ]);

    expect(stuck.size).toBe(0);
  });

  it('judges only the latest version, not an older stuck one', () => {
    const stuck = stuckNames([
      {
        integrityData: {
          '1.0.0': failed(STUCK_FAILED_REVISIONS),
          '2.0.0': failed(1),
        },
        name: 'moved-on',
      },
    ]);

    expect(stuck.size).toBe(0);
  });
});

describe('chooseToArm', () => {
  const choose = (parts) =>
    chooseToArm({
      cap: 10,
      ledger: emptyLedger('cron.yml'),
      now: NOW,
      ...parts,
    });

  it('arms up to the cap however many registrations are still waiting', () => {
    const result = choose({
      cap: 2,
      ledger: ledgerWith({
        armed: { '@depup/x': { at: ago(1) }, '@depup/y': { at: ago(1) } },
      }),
      needs: ['@depup/a', '@depup/b', '@depup/c'],
    });

    expect(result).toStrictEqual({
      outstanding: 2,
      toArm: ['@depup/a', '@depup/b'],
    });
  });

  it('never arms a stuck package', () => {
    const result = choose({
      needs: ['@depup/n', '@depup/s'],
      stuck: new Set(['@depup/s']),
    });

    expect(result.toArm).toStrictEqual(['@depup/n']);
  });

  it('skips validated and missing packages', () => {
    const result = choose({
      ledger: ledgerWith({
        missing: ['@depup/m'],
        validated: { '@depup/v': ago(1) },
      }),
      needs: ['@depup/m', '@depup/n', '@depup/v'],
    });

    expect(result.toArm).toStrictEqual(['@depup/n']);
  });

  it('re-arms an expired armed entry and does not count it as outstanding', () => {
    const result = choose({
      ledger: ledgerWith({
        armed: { '@depup/old': { at: ago(EXPIRY_MS / HOUR + 1) } },
      }),
      needs: ['@depup/old'],
    });

    expect(result).toStrictEqual({ outstanding: 0, toArm: ['@depup/old'] });
  });

  it('does not re-arm a fresh armed entry', () => {
    const result = choose({
      ledger: ledgerWith({ armed: { '@depup/new': { at: ago(1) } } }),
      needs: ['@depup/new'],
    });

    expect(result).toStrictEqual({ outstanding: 1, toArm: [] });
  });

  it('de-duplicates and sorts', () => {
    const result = choose({ needs: ['@depup/b', '@depup/a', '@depup/b'] });

    expect(result.toArm).toStrictEqual(['@depup/a', '@depup/b']);
  });
});

describe('ledger file', () => {
  it('returns an empty v2 ledger when the file is missing', async () => {
    const ledger = await readLedger(path.join(root, 'absent.json'), 'x.yml');

    expect(ledger).toStrictEqual({
      armed: {},
      file: 'x.yml',
      missing: [],
      validated: {},
      version: LEDGER_VERSION,
    });
  });

  it('round-trips and writes sorted output', async () => {
    const file = newLedgerFile();
    await writeLedger(
      file,
      ledgerWith({
        armed: { '@depup/a': { at: ago(2) }, '@depup/b': { at: ago(1) } },
        missing: ['@depup/z', '@depup/y'],
        validated: { '@depup/c': ago(4), '@depup/d': ago(3) },
      }),
    );
    const written = readJson(file);

    expect(Object.keys(written.armed)).toStrictEqual(['@depup/a', '@depup/b']);
    expect(written.missing).toStrictEqual(['@depup/y', '@depup/z']);
    expect(Object.keys(written.validated)).toStrictEqual([
      '@depup/c',
      '@depup/d',
    ]);
    await expect(readLedger(file, 'cron.yml')).resolves.toStrictEqual(written);
  });

  it('throws on an unreadable ledger', async () => {
    const file = newLedgerFile();
    writeFileSync(file, '{ not json');

    await expect(readLedger(file, 'cron.yml')).rejects.toThrow(
      /cannot read ledger|JSON/u,
    );
  });
});

describe('arm', () => {
  it('arms new packages and records them in the ledger', async () => {
    const ledgerFile = newLedgerFile();
    const { calls, run } = makeRun();
    const counts = await armWith({
      ledgerFile,
      needs: ['@depup/b', '@depup/a'],
      run,
    });

    expect(counts.armed).toBe(2);
    expect(calls.map(({ args }) => args.slice(0, 2))).toStrictEqual([
      ['github', '@depup/a'],
      ['github', '@depup/b'],
    ]);
    expect(calls[0].args).toStrictEqual(
      expect.arrayContaining([
        '--repo',
        'chiefmikey/depup',
        '--file',
        'cron.yml',
      ]),
    );
    expect(calls[0].otp).toBe('123456');

    const ledger = readJson(ledgerFile);

    expect(Object.keys(ledger.armed)).toStrictEqual(['@depup/a', '@depup/b']);
    expect(ledger.armed['@depup/a'].file).toBe('cron.yml');
  });

  it('counts an exists (409) answer as armed', async () => {
    const ledgerFile = newLedgerFile();
    const { run } = makeRun(() => ({ kind: 'exists', stdout: '' }));
    const counts = await armWith({ ledgerFile, needs: ['@depup/a'], run });

    expect(counts.exists).toBe(1);
    expect(counts.failed).toBe(0);
    expect(Object.keys(readJson(ledgerFile).armed)).toStrictEqual(['@depup/a']);
  });

  it('reads one extra code and retries once on EOTP', async () => {
    const getOtp = jest
      .fn()
      .mockResolvedValueOnce('111111')
      .mockResolvedValueOnce('222222');
    const { calls, run } = makeRun((_arguments, index) => {
      if (index === 0) {
        return { kind: 'otp', stdout: '' };
      }
      return { kind: 'ok', stdout: '' };
    });
    const counts = await arm({
      getOtp,
      ledgerFile: newLedgerFile(),
      needs: ['@depup/a'],
      now: NOW,
      run,
      sleepMs: 0,
    });

    expect(counts.armed).toBe(1);
    expect(getOtp).toHaveBeenCalledTimes(2);
    expect(calls.map(({ otp }) => otp)).toStrictEqual(['111111', '222222']);
  });

  it('reads one code for many packages when none is refused', async () => {
    const getOtp = jest.fn().mockResolvedValue('111111');
    const { run } = makeRun();
    const counts = await arm({
      getOtp,
      ledgerFile: newLedgerFile(),
      needs: ['@depup/a', '@depup/b', '@depup/c'],
      now: NOW,
      run,
      sleepMs: 0,
    });

    expect(counts.armed).toBe(3);
    expect(getOtp).toHaveBeenCalledTimes(1);
  });

  it('revokes an expired registration by workflow file before re-arming', async () => {
    const ledgerFile = newLedgerFile();
    await writeLedger(
      ledgerFile,
      ledgerWith({ armed: { '@depup/a': { at: ago(50), file: 'cron.yml' } } }),
    );
    const listing = JSON.stringify([
      { file: 'bump.yml', id: 'keep-me' },
      { file: 'cron.yml', id: 'old-id' },
    ]);
    const { calls, run } = makeRun((arguments_) =>
      arguments_[0] === 'list'
        ? { kind: 'ok', stdout: listing }
        : { kind: 'ok', stdout: '' },
    );
    const counts = await armWith({ ledgerFile, needs: ['@depup/a'], run });

    expect(counts.rearmed).toBe(1);
    expect(calls.map(({ args }) => args[0])).toStrictEqual([
      'list',
      'revoke',
      'github',
    ]);
    expect(calls[1].args).toContain('--id=old-id');
  });

  it('records a 404 in ledger.missing', async () => {
    const ledgerFile = newLedgerFile();
    const { run } = makeRun(() => ({ kind: 'missing', stdout: '' }));
    const counts = await armWith({ ledgerFile, needs: ['@depup/a'], run });
    const ledger = readJson(ledgerFile);

    expect(counts.missing).toBe(1);
    expect(ledger.missing).toStrictEqual(['@depup/a']);
    expect(ledger.armed).toStrictEqual({});
  });

  it('moves a package published since arming from armed to validated', async () => {
    const ledgerFile = newLedgerFile();
    await writeLedger(
      ledgerFile,
      ledgerWith({ armed: { '@depup/lodash': { at: ago(5) } } }),
    );
    const { calls, run } = makeRun();
    const counts = await armWith({
      existing: [{ integrityData: published(ago(1)), name: 'lodash' }],
      ledgerFile,
      needs: ['@depup/lodash'],
      readDocument: async () => packument(ago(1)),
      run,
    });
    const ledger = readJson(ledgerFile);

    expect(counts.validated).toBe(1);
    expect(ledger.armed).toStrictEqual({});
    expect(Object.keys(ledger.validated)).toStrictEqual(['@depup/lodash']);
    expect(ledger.validated['@depup/lodash']).toBe(new Date(NOW).toISOString());
    expect(calls).toHaveLength(0);
  });

  it('re-arms an expired package: list, revoke, then create', async () => {
    const ledgerFile = newLedgerFile();
    await writeLedger(
      ledgerFile,
      ledgerWith({
        armed: { '@depup/old': { at: ago(EXPIRY_MS / HOUR + 5) } },
      }),
    );
    // The parser reads `id` before `file` within each entry.
    const listing =
      '[{"id": "other-id", "file": "other.yml"}, {"id": "abc-123", "file": "cron.yml"}]';
    const { calls, run } = makeRun((arguments_) => ({
      kind: 'ok',
      stdout: arguments_[0] === 'list' ? listing : '',
    }));
    const counts = await armWith({ ledgerFile, needs: ['@depup/old'], run });

    expect(counts.rearmed).toBe(1);
    expect(counts.armed).toBe(0);
    expect(calls.map(({ args }) => args[0])).toStrictEqual([
      'list',
      'revoke',
      'github',
    ]);
    expect(calls[1].args).toStrictEqual([
      'revoke',
      '@depup/old',
      '--id=abc-123',
    ]);
    expect(
      Date.parse(readJson(ledgerFile).armed['@depup/old'].at),
    ).toBeGreaterThan(NOW);
  });

  it('makes no run() calls on a dry run', async () => {
    const ledgerFile = newLedgerFile();
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const { calls, run } = makeRun();
    const counts = await armWith({
      dryRun: true,
      ledgerFile,
      needs: ['@depup/a'],
      run,
    });

    expect(calls).toHaveLength(0);
    expect(counts.armed).toBe(0);
    expect(log).toHaveBeenCalledWith('dry-run: arm @depup/a cron.yml');
  });

  it('stops after 8 consecutive unknown failures', async () => {
    const ledgerFile = newLedgerFile();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { calls, run } = makeRun(() => ({ kind: 'unknown', stdout: '' }));
    const needs = Array.from({ length: 12 }, (_, index) => `@depup/p${index}`);
    const counts = await armWith({ ledgerFile, needs, run });

    expect(counts.failed).toBe(8);
    expect(calls).toHaveLength(8);
    expect(readJson(ledgerFile).armed).toStrictEqual({});
  });
});

describe('usedTrustSince', () => {
  const since = '2026-06-01T00:00:00.000Z';

  it.each([
    ['2026-06-02T00:00:00.000Z', true, true],
    ['2026-06-02T00:00:00.000Z', false, false],
    ['2026-05-30T00:00:00.000Z', true, false],
  ])('published %s, trusted %s -> %s', (at, trusted, used) => {
    expect(Boolean(usedTrustSince(packument(at, trusted), since))).toBe(used);
  });

  it('is false for a package npm does not know', () => {
    expect(usedTrustSince(null, since)).toBe(false);
  });
});

describe('arming against the registry', () => {
  it('keeps armed a package that published with the token', async () => {
    const ledgerFile = newLedgerFile();
    await writeLedger(
      ledgerFile,
      ledgerWith({ armed: { '@depup/lodash': { at: ago(5) } } }),
    );
    const { run } = makeRun();
    const counts = await armWith({
      existing: [{ integrityData: published(ago(1)), name: 'lodash' }],
      ledgerFile,
      needs: [],
      readDocument: async () => packument(ago(1), false),
      run,
    });

    expect(counts.validated).toBe(0);
    expect(readJson(ledgerFile).validated).toStrictEqual({});
    expect(Object.keys(readJson(ledgerFile).armed)).toStrictEqual([
      '@depup/lodash',
    ]);
  });

  it('re-checks an old ledger once and re-arms what was never used', async () => {
    const ledgerFile = newLedgerFile();
    await writeLedger(
      ledgerFile,
      ledgerWith({
        validated: { '@depup/token': ago(5), '@depup/trusted': ago(5) },
        version: 2,
      }),
    );
    const { calls, run } = makeRun((arguments_) => ({
      kind: 'ok',
      stdout:
        arguments_[0] === 'list' ? '[{"id":"old","file":"cron.yml"}]' : '',
    }));
    const counts = await armWith({
      ledgerFile,
      needs: ['@depup/token', '@depup/trusted'],
      readDocument: async (name) =>
        packument(ago(1), name === '@depup/trusted'),
      run,
    });
    const ledger = readJson(ledgerFile);

    expect(counts.rearmed).toBe(1);
    expect(calls.map(({ args }) => args[0])).toStrictEqual([
      'list',
      'revoke',
      'github',
    ]);
    expect(Object.keys(ledger.validated)).toStrictEqual(['@depup/trusted']);
    expect(ledger.version).toBe(LEDGER_VERSION);
  });

  it('stays on the old ledger version until every lookup answers', async () => {
    const ledgerFile = newLedgerFile();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await writeLedger(
      ledgerFile,
      ledgerWith({ validated: { '@depup/a': ago(5) }, version: 2 }),
    );
    const { run } = makeRun();
    await armWith({
      ledgerFile,
      needs: [],
      readDocument: async () => {
        throw new Error('registry down');
      },
      run,
    });
    const ledger = readJson(ledgerFile);

    expect(ledger.version).toBe(2);
    expect(Object.keys(ledger.validated)).toStrictEqual(['@depup/a']);
  });

  it('arms a once-missing package after its first publish', async () => {
    const ledgerFile = newLedgerFile();
    await writeLedger(ledgerFile, ledgerWith({ missing: ['@depup/new'] }));
    const { run } = makeRun();
    const counts = await armWith({
      ledgerFile,
      needs: ['@depup/new'],
      readDocument: async () => packument(ago(1), false),
      run,
    });

    expect(counts.armed).toBe(1);
    expect(readJson(ledgerFile).missing).toStrictEqual([]);
  });
});

describe('rate limits', () => {
  const needs = Array.from({ length: 6 }, (_, index) => `@depup/r${index}`);

  it('defers instead of failing, and stops after a few in a row', async () => {
    const ledgerFile = newLedgerFile();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { calls, run } = makeRun(() => ({ kind: 'rate', stdout: '' }));
    const counts = await armWith({ ledgerFile, needs, run });

    expect(counts.failed).toBe(0);
    expect(counts.deferred).toBe(MAX_CONSECUTIVE_DEFERRED);
    expect(calls).toHaveLength(MAX_CONSECUTIVE_DEFERRED * 4);
    expect(readJson(ledgerFile).armed).toStrictEqual({});
  });

  it('retries a dropped connection and arms the package', async () => {
    const { calls, run } = makeRun((_arguments, index) => ({
      kind: index === 0 ? 'network' : 'ok',
      stdout: '',
    }));
    const counts = await armWith({
      ledgerFile: newLedgerFile(),
      needs: ['@depup/a'],
      run,
    });

    expect(counts).toMatchObject({ armed: 1, deferred: 0, failed: 0 });
    expect(calls).toHaveLength(2);
  });

  it('leaves a package npm stays unreachable for to the next run', async () => {
    const ledgerFile = newLedgerFile();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const { run } = makeRun(() => ({ kind: 'network', stdout: '' }));
    const counts = await armWith({ ledgerFile, needs, run });

    expect(counts.failed).toBe(0);
    expect(counts.deferred).toBe(MAX_CONSECUTIVE_DEFERRED);
    expect(exitCode(counts)).toBe(1);
    expect(readJson(ledgerFile).armed).toStrictEqual({});
  });

  it('waits out over twice the longest refusal measured before stopping', () => {
    expect(MAX_CONSECUTIVE_DEFERRED * (30 + 60 + 120)).toBeGreaterThan(2 * 381);
  });

  it('does not create over a registration it could not revoke', async () => {
    const ledgerFile = newLedgerFile();
    await writeLedger(
      ledgerFile,
      ledgerWith({ armed: { '@depup/a': { at: ago(50), file: 'cron.yml' } } }),
    );
    const { calls, run } = makeRun(() => ({ kind: 'rate', stdout: '' }));
    const counts = await armWith({ ledgerFile, needs: ['@depup/a'], run });

    expect(counts.deferred).toBe(1);
    expect(calls.every(({ args }) => args[0] === 'list')).toBe(true);
    expect(readJson(ledgerFile).armed['@depup/a'].at).toBe(ago(50));
  });

  it('fails a re-arm that still conflicts after clearing', async () => {
    const ledgerFile = newLedgerFile();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await writeLedger(
      ledgerFile,
      ledgerWith({ armed: { '@depup/a': { at: ago(50), file: 'cron.yml' } } }),
    );
    const { run } = makeRun((arguments_) => ({
      kind: arguments_[0] === 'github' ? 'exists' : 'ok',
      stdout: '',
    }));
    const counts = await armWith({ ledgerFile, needs: ['@depup/a'], run });

    expect(counts.failed).toBe(1);
    expect(readJson(ledgerFile).armed['@depup/a'].at).toBe(ago(50));
  });

  it.each([
    [{ armed: 0, deferred: 0, exists: 0, failed: 0, rearmed: 0 }, 0],
    [{ armed: 2, deferred: 3, exists: 0, failed: 0, rearmed: 0 }, 0],
    [{ armed: 0, deferred: 3, exists: 0, failed: 0, rearmed: 0 }, 1],
    [{ armed: 9, deferred: 0, exists: 0, failed: 1, rearmed: 0 }, 1],
  ])('exits %o -> %i', (counts, code) => {
    expect(exitCode(counts)).toBe(code);
  });
});
