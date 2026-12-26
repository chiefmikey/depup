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
  ensureSession,
  readVault,
  totpCode,
  VAULT_WAITS,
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
  const refusal = (code) => Object.assign(new Error('secret failed'), { code });
  const quiet = () => jest.spyOn(console, 'error').mockImplementation(() => {});

  it('waits out an unavailable vault and returns the value', async () => {
    quiet();
    const exec = jest
      .fn()
      .mockRejectedValueOnce(refusal(3))
      .mockRejectedValueOnce(refusal(3))
      .mockResolvedValue({ stdout: '123456\n' });

    await expect(readVault('totp', { exec, waitMs: 0 })).resolves.toBe(
      '123456',
    );
    expect(exec).toHaveBeenCalledTimes(3);
  });

  it('gives up after the last wait', async () => {
    quiet();
    const exec = jest.fn().mockRejectedValue(refusal(3));

    await expect(readVault('totp', { exec, waitMs: 0 })).rejects.toThrow(
      'cannot read npmjs.com totp',
    );
    expect(exec).toHaveBeenCalledTimes(VAULT_WAITS + 1);
  });

  it('never waits for a missing item', async () => {
    const exec = jest.fn().mockRejectedValue(refusal(1));

    await expect(readVault('totp', { exec, waitMs: 0 })).rejects.toThrow(
      'cannot read npmjs.com totp',
    );
    expect(exec).toHaveBeenCalledTimes(1);
  });
});

// RFC 6238 appendix B seed ("12345678901234567890").
const SEED_URI =
  'otpauth://totp/npm:someone?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=npm';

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
