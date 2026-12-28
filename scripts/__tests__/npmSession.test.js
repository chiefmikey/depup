/**
 * npm session renewal, with the registry and the vault injected so no real
 * login or secret read ever happens.
 */
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';

import {
  codeSource,
  deferOnVaultRefusal,
  ensureSession,
  readVault,
  totpCode,
  VAULT_DEFERRED_EXIT,
  VAULT_MARGIN_MS,
} from '../npm-session.mjs';

const PREFIX = '//registry.npmjs.org/:_authToken=';

let root;
let counter;

beforeAll(() => {
  counter = 0;
  root = mkdtempSync(path.join(os.tmpdir(), 'npm-session-'));
});

afterAll(() => {
  rmSync(root, { force: true, recursive: true });
});

const userconfigWith = (text) => {
  counter += 1;
  const file = path.join(root, `npmrc-${counter}`);
  if (text !== undefined) {
    writeFileSync(file, text);
  }
  return file;
};

const answer = (status, body = {}) => ({
  json: async () => body,
  ok: status < 300,
  status,
});

const registry = ({ login = answer(201, { token: 'fresh' }), whoami }) => {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ options, url });
    return url.endsWith('/-/whoami') ? whoami : login;
  };
  return { calls, request };
};

const vault = () => {
  const reads = [];
  const read = async (field) => {
    reads.push(field);
    return `the-${field}`;
  };
  return { read, reads };
};

describe('ensureSession', () => {
  it('keeps a live session and never reads the vault', async () => {
    const userconfig = userconfigWith(`${PREFIX}old\n`);
    const { request } = registry({ whoami: answer(200) });
    const { read, reads } = vault();

    await expect(ensureSession({ read, request, userconfig })).resolves.toBe(
      'valid',
    );
    expect(reads).toStrictEqual([]);
  });

  it('logs in with the one-time code when npm rejects the session', async () => {
    const userconfig = userconfigWith(`color=false\n${PREFIX}old\n`);
    const { calls, request } = registry({ whoami: answer(401) });
    const { read } = vault();

    await expect(ensureSession({ read, request, userconfig })).resolves.toBe(
      'renewed',
    );
    expect(calls[1].options.headers['npm-otp']).toBe('the-totp');
    expect(readFileSync(userconfig, 'utf8')).toBe(
      `color=false\n${PREFIX}fresh\n`,
    );
  });

  it('creates an owner-only userconfig when there is none', async () => {
    const userconfig = userconfigWith();
    const { calls, request } = registry({ whoami: answer(200) });
    const { read } = vault();

    await ensureSession({ read, request, userconfig });

    expect(calls).toHaveLength(1);
    expect(statSync(userconfig).mode % 0o1000).toBe(0o600);
  });

  it('fails without echoing credentials when login is refused', async () => {
    const userconfig = userconfigWith(`${PREFIX}old\n`);
    const { request } = registry({ login: answer(401), whoami: answer(401) });
    const { read } = vault();

    await expect(ensureSession({ read, request, userconfig })).rejects.toThrow(
      /^npm login failed: HTTP 401$/u,
    );
    expect(readFileSync(userconfig, 'utf8')).toBe(`${PREFIX}old\n`);
  });

  it('does not log in when the registry is merely broken', async () => {
    const userconfig = userconfigWith(`${PREFIX}old\n`);
    const { request } = registry({ whoami: answer(503) });
    const { read, reads } = vault();

    await expect(ensureSession({ read, request, userconfig })).rejects.toThrow(
      'HTTP 503',
    );
    expect(reads).toStrictEqual([]);
  });
});

describe('readVault', () => {
  const refusal = (code, stderr = '') =>
    Object.assign(new Error('secret failed'), { code, stderr });
  const quiet = () => jest.spyOn(console, 'error').mockImplementation(() => {});
  const fakeWait = () => jest.fn(async () => {});
  const value = { stdout: '123456\n' };

  it.each([
    ['the window lasts ~7 more min', 7 * 60_000],
    ['The window frees in ~12 min, at 3:47 PM MST', 12 * 60_000],
    ['rate-limit cooldown is active (~412s remaining)', 412_000],
  ])('sleeps once through a stated window: %s', async (stderr, window) => {
    quiet();
    const wait = fakeWait();
    const exec = jest
      .fn()
      .mockRejectedValueOnce(refusal(3, `op_sdk_helper: ${stderr}`))
      .mockResolvedValue(value);

    await expect(readVault('totp', { exec, wait })).resolves.toBe('123456');
    expect(wait.mock.calls).toStrictEqual([[window + VAULT_MARGIN_MS]]);
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it('fails at once when the window outlasts the budget', async () => {
    const wait = fakeWait();
    const exec = jest
      .fn()
      .mockRejectedValue(refusal(3, 'frees in ~40 min, at 3:47 PM MST'));

    await expect(readVault('totp', { exec, wait })).rejects.toThrow(
      'cannot read npmjs.com totp: 1Password is refused for 40 more min',
    );
    expect(wait).not.toHaveBeenCalled();
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('counts earlier sleeps against the one budget', async () => {
    quiet();
    const wait = fakeWait();
    const exec = jest.fn().mockRejectedValue(refusal(3, '~900s remaining'));

    await expect(readVault('totp', { exec, wait })).rejects.toThrow(
      'longer than the 9 min left to wait',
    );
    expect(wait).toHaveBeenCalledTimes(1);
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it('waits 10 then 15 minutes when no time is stated', async () => {
    quiet();
    const wait = fakeWait();
    const exec = jest.fn().mockRejectedValue(refusal(3));

    await expect(readVault('totp', { exec, wait })).rejects.toThrow(
      /^cannot read npmjs.com totp$/u,
    );
    expect(wait.mock.calls).toStrictEqual([[10 * 60_000], [15 * 60_000]]);
    expect(exec).toHaveBeenCalledTimes(3);
  });

  it('never waits for a missing item', async () => {
    const wait = fakeWait();
    const exec = jest.fn().mockRejectedValue(refusal(1));

    await expect(readVault('totp', { exec, wait })).rejects.toThrow(
      'cannot read npmjs.com totp',
    );
    expect(wait).not.toHaveBeenCalled();
    expect(exec).toHaveBeenCalledTimes(1);
  });
});

// RFC 6238 appendix B seed ("12345678901234567890").
const SEED_URI =
  'otpauth://totp/npm:someone?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=npm';

describe('deferOnVaultRefusal', () => {
  const refused = () =>
    readVault('totp', {
      budgetMs: 0,
      exec: async () => {
        throw Object.assign(new Error('refused'), { code: 3, stderr: '' });
      },
    });

  it('keeps the exit code of a run that finished', async () => {
    await expect(deferOnVaultRefusal(async () => 1)).resolves.toBe(1);
  });

  it('defers a run the vault could not answer', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});

    await expect(deferOnVaultRefusal(refused)).resolves.toBe(
      VAULT_DEFERRED_EXIT,
    );
    expect(log).toHaveBeenCalledWith(
      'run deferred: cannot read npmjs.com totp',
    );

    log.mockRestore();
  });

  it('lets every other failure through', async () => {
    const broken = new Error('npm login failed', { cause: { code: 1 } });

    await expect(
      deferOnVaultRefusal(async () => {
        throw broken;
      }),
    ).rejects.toBe(broken);
  });
});

describe('totpCode', () => {
  it('matches the published test vectors', () => {
    expect(totpCode(SEED_URI, 59_000)).toBe('287082');
    expect(totpCode(SEED_URI, 1_111_111_109_000)).toBe('081804');
  });

  it('refuses anything else without quoting it', () => {
    for (const bad of ['123456', `${SEED_URI}&digits=8`]) {
      expect(() => totpCode(bad)).toThrow(
        /^the one-time password field is not a usable seed$/u,
      );
    }
  });
});

describe('codeSource', () => {
  it('reads the seed once, with every cache off', async () => {
    const read = jest.fn(async () => SEED_URI);
    const code = codeSource({ field: 'TOTP_x', now: () => 59_000, read });

    await expect(code()).resolves.toBe('287082');
    await expect(code()).resolves.toBe('287082');
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][1].environment).toMatchObject({
      HEY_OP_CACHE_DISABLED: '1',
      OP_CACHE_DISABLE: '1',
    });
  });

  it('asks the vault for each code when no seed field is set', async () => {
    const read = jest.fn(async () => '000111');
    const code = codeSource({ field: '', read });

    await code();
    await code();

    expect(read.mock.calls).toStrictEqual([['totp'], ['totp']]);
  });
});
