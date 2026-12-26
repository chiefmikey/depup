/**
 * Keeps the armer's npm login alive without a browser or a person. npm login
 * sessions expire after a few days; this checks the session in the given
 * userconfig and, when npm rejects it, logs in again with the npmjs.com item
 * in 1Password (password plus one-time code) and rewrites the token line.
 *
 * The vault is read only when the session is actually dead. No token, code or
 * password is ever printed or put in an error message.
 */
import { execFile } from 'node:child_process';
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

export async function readVault(
  field,
  { exec = execFileAsync, waitMs = VAULT_WAIT_MS, waits = VAULT_WAITS } = {},
) {
  try {
    const { stdout } = await exec('secret', ['npmjs.com', field]);
    return stdout.trim();
  } catch (error) {
    if (error.code !== VAULT_UNAVAILABLE || waits === 0) {
      throw new Error(`cannot read npmjs.com ${field}`, { cause: error });
    }
    console.error(`1Password unavailable for ${field}; ${waits} waits left`);
    await sleep(waitMs);
    return readVault(field, { exec, waitMs, waits: waits - 1 });
  }
}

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
  read = readVault,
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
