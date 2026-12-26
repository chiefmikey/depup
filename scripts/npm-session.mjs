/**
 * Keeps the armer's npm login alive without a browser or a person. npm login
 * sessions expire after a few days; this checks the session in the given
 * userconfig and, when npm rejects it, logs in again with the npmjs.com item
 * in 1Password (password plus one-time code) and rewrites the token line.
 *
 * The vault is read only when the session is actually dead. No token, code,
 * seed or password is ever printed or put in an error message.
 *
 * One-time codes: with DEPUP_TOTP_SEED_FIELD naming the item's one-time
 * password field id, the seed is read once, kept in memory only, and codes are
 * computed here. Without it every code is a vault read, which is what drained
 * the shared daily read budget.
 */
import { execFile } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const REGISTRY = 'https://registry.npmjs.org';
const TOKEN_PREFIX = '//registry.npmjs.org/:_authToken=';

// `secret` exits 3 when it could not ask 1Password at all (the shared quota
// guard, or no connection). The item is fine, so wait: 25 minutes in all, which
// the run started 30 minutes before a cron tick can still afford.
const VAULT_UNAVAILABLE = 3;
export const VAULT_WAITS = 5;
export const VAULT_WAIT_MS = 5 * 60_000;

const BASE32 = `${'ABCDEFGHIJKLM'}${'NOPQRSTUVWXYZ'}234567`;
const TOTP_PERIOD_MS = 30_000;
// Reading the seed must leave nothing behind on disk: every secret cache off.
const NO_CACHE = {
  HEY_OP_CACHE_DISABLED: '1',
  OP_CACHE_DISABLE: '1',
  OP_SA_BROKER_RESULT_CACHE_TTL_SEC: '0',
};

export async function readVault(
  field,
  {
    environment = process.env,
    exec = execFileAsync,
    waitMs = VAULT_WAIT_MS,
    waits = VAULT_WAITS,
  } = {},
) {
  try {
    const { stdout } = await exec('secret', ['npmjs.com', field], {
      env: environment,
    });
    return stdout.trim();
  } catch (error) {
    if (error.code !== VAULT_UNAVAILABLE || waits === 0) {
      throw new Error(`cannot read npmjs.com ${field}`, { cause: error });
    }
    console.error(`1Password unavailable for ${field}; ${waits} waits left`);
    await sleep(waitMs);
    return readVault(field, { environment, exec, waitMs, waits: waits - 1 });
  }
}

/**
 * RFC 6238 code for an otpauth URI with the defaults npm issues (SHA-1, six
 * digits, 30 s). The URI carries the seed, so no error ever quotes it.
 */
export function totpCode(uri, at = Date.now()) {
  const seed = uri.startsWith('otpauth://totp/')
    ? /[&?]secret=([2-7a-z]+)/iu.exec(uri)?.[1]
    : undefined;
  if (
    !seed ||
    /[&?](?:algorithm=(?!sha1)|digits=(?!6)|period=(?!30))/iu.test(uri)
  ) {
    throw new Error('the one-time password field is not a usable seed');
  }
  const bits = [...seed.toUpperCase()]
    .map((letter) => BASE32.indexOf(letter).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from(
    bits.match(/.{8}/gu).map((byte) => Number.parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / TOTP_PERIOD_MS)));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest.at(-1) % 16;
  const value = digest.readUInt32BE(offset) % 2 ** 31;
  return String(value % 1_000_000).padStart(6, '0');
}

/** A function giving the current one-time code. */
export function codeSource({
  field = process.env.DEPUP_TOTP_SEED_FIELD,
  now = Date.now,
  read = readVault,
} = {}) {
  let seed;
  return async () => {
    if (!field) {
      return read('totp');
    }
    seed ??= read(field, { environment: { ...process.env, ...NO_CACHE } });
    return totpCode(await seed, now());
  };
}

export const oneTimeCode = codeSource();

const readLogin = (field) =>
  field === 'totp' ? oneTimeCode() : readVault(field);

async function readUserconfig(userconfig) {
  try {
    return await fs.readFile(userconfig, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return '';
    }
    throw new Error(`cannot read ${userconfig}`, { cause: error });
  }
}

/** True or false for a live or rejected token; throws when npm cannot say. */
async function isLive(token, request) {
  if (!token) {
    return false;
  }
  const response = await request(`${REGISTRY}/-/whoami`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (response.ok) {
    return true;
  }
  if (response.status === 401 || response.status === 403) {
    return false;
  }
  throw new Error(`npm whoami answered HTTP ${response.status}`);
}

async function logIn({ read, request }) {
  const name = await read('username');
  const password = await read('password');
  const otp = await read('totp');
  const id = `org.couchdb.user:${name}`;
  const response = await request(
    `${REGISTRY}/-/user/${encodeURIComponent(id)}`,
    {
      body: JSON.stringify({
        _id: id,
        date: new Date().toISOString(),
        name,
        password,
        roles: [],
        type: 'user',
      }),
      headers: {
        'content-type': 'application/json',
        'npm-auth-type': 'legacy',
        'npm-command': 'login',
        'npm-otp': otp,
      },
      method: 'PUT',
    },
  );
  const body = response.ok ? await response.json() : {};
  if (!body.token) {
    throw new Error(`npm login failed: HTTP ${response.status}`);
  }
  return body.token;
}

/** 'valid' when the session works, 'renewed' after a fresh login. */
export async function ensureSession({
  read = readLogin,
  request = fetch,
  userconfig,
}) {
  const text = await readUserconfig(userconfig);
  const lines = text.split('\n');
  const current = lines
    .find((line) => line.startsWith(TOKEN_PREFIX))
    ?.slice(TOKEN_PREFIX.length)
    .trim();
  if (await isLive(current, request)) {
    return 'valid';
  }
  const token = await logIn({ read, request });
  const kept = lines.filter((line) => line && !line.startsWith(TOKEN_PREFIX));
  const next = [...kept, `${TOKEN_PREFIX}${token}`, ''].join('\n');
  await fs.writeFile(`${userconfig}.tmp`, next, { mode: 0o600 });
  // mode above applies only to a new file; a leftover .tmp keeps its own.
  await fs.chmod(`${userconfig}.tmp`, 0o600);
  await fs.rename(`${userconfig}.tmp`, userconfig);
  return 'renewed';
}
