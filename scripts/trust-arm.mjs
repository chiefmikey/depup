#!/usr/bin/env node
/**
 * Operator tool: arm npm Trusted Publishing (GitHub OIDC) for the @depup
 * packages the factory is about to publish, so its workflows publish without
 * a token.
 *
 * Why just in time: npm expires a new trust registration that has not done
 * its first successful publish within 2 days, and the first publish binds it
 * permanently. Registering every package up front would let most of them
 * expire unused. Instead each run asks the factory's own pre-check which
 * packages need an update now and arms only those, up to a cap that matches
 * what the next sync runs can publish. The next cron run publishes them
 * through OIDC, which validates each registration for good.
 *
 *   node scripts/trust-arm.mjs [--file cron.yml] [--cap 150] [--dry-run]
 *       [--ledger config/trust-ledger.json] [--sleep-ms 2000]
 *       [--names @depup/a,@depup/b]   (explicit names skip the pre-check)
 *
 * Run from the repository root on a current checkout of main. Needs the
 * npmjs.com item in 1Password: the npm session in the userconfig named by
 * NPM_CONFIG_USERCONFIG is renewed from it when expired (npm-session.mjs), and
 * it supplies the one-time codes. One code covers many `npm trust` calls, so a fresh code is
 * read only when npm answers EOTP (never per package, never more often than
 * every 20 s). Resumable: the ledger records every registration.
 *
 * No package code runs here: only registry reads and `npm trust`.
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';

import semver from 'semver';

import { ensureSession } from './npm-session.mjs';
import { flattenPackageName, SMOKE_HARNESS } from './utilities.mjs';

const execFileAsync = promisify(execFile);

export const REPOSITORY = 'chiefmikey/depup';
export const DEFAULT_FILE = 'cron.yml';
export const DEFAULT_CAP = 150;
// npm expires an unvalidated registration after 48 h; treat it as gone a
// little earlier so a late run never counts on it.
export const EXPIRY_MS = 44 * 3_600_000;
const MIN_CODE_REFRESH_MS = 20_000;
const MAX_CONSECUTIVE_UNKNOWN = 8;
// A package whose latest upstream version already failed staging or publishing
// this many times with nothing published is stuck: arming it only burns a
// registration that expires unused.
export const STUCK_FAILED_REVISIONS = 3;
const BACKOFF_MS = 30_000;
const MAX_ATTEMPTS = 4;

/** Original package name (or directory name) -> the published @depup name. */
export function publishedName(originalName) {
  return `@depup/${flattenPackageName(originalName)}`;
}

/** Classify one failed `npm trust` call from its error text. */
export function classifyFailure(text) {
  if (/EOTP|one-time password/iu.test(text)) {
    return 'otp';
  }
  if (/E409|already exists/iu.test(text)) {
    return 'exists';
  }
  if (/E404|Not Found/iu.test(text)) {
    return 'missing';
  }
  if (/E429|rate.?limit|too many requests/iu.test(text)) {
    return 'rate';
  }
  return 'unknown';
}

export function emptyLedger(file) {
  return { armed: {}, file, missing: [], validated: {}, version: 2 };
}

export async function readLedger(file, workflowFile) {
  try {
    return JSON.parse(await fs.readFile(file));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return emptyLedger(workflowFile);
    }
    throw new Error(`cannot read ledger ${file}`, { cause: error });
  }
}

const sortedEntries = (record) =>
  Object.fromEntries(
    Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)),
  );

export async function writeLedger(file, ledger) {
  const sorted = {
    ...ledger,
    armed: sortedEntries(ledger.armed),
    missing: ledger.missing.toSorted(),
    validated: sortedEntries(ledger.validated),
  };
  await fs.writeFile(`${file}.tmp`, `${JSON.stringify(sorted, null, 2)}\n`);
  await fs.rename(`${file}.tmp`, file);
}

/**
 * True when integrity data records a published revision newer than `since`:
 * the first OIDC publish after arming, which validates the registration.
 */
export function publishedSince(integrityData, since) {
  return Object.values(integrityData ?? {}).some((version) =>
    Object.values(version ?? {}).some(
      (revision) =>
        revision?.status === 'published' &&
        Date.parse(revision.timestamp) > Date.parse(since),
    ),
  );
}

// A failed revision that still says something: any failure, except a smoke-test
// verdict from an older harness, which the current one will retry.
function isLivingFailure(revision) {
  return (
    revision?.status === 'failed' &&
    (revision.smokeTest !== 'failed' || revision.harness === SMOKE_HARNESS)
  );
}

/**
 * Published names whose latest version has failed STUCK_FAILED_REVISIONS or
 * more revisions with none published, so the factory cannot publish them now.
 */
export function stuckNames(existing) {
  const stuck = new Set();
  for (const entry of existing) {
    const data = entry.integrityData ?? {};
    const latest = Object.keys(data)
      .filter((version) => semver.valid(version))
      .toSorted(semver.rcompare)[0];
    const revisions = Object.values(data[latest] ?? {});
    if (
      !revisions.some((revision) => revision?.status === 'published') &&
      revisions.filter(isLivingFailure).length >= STUCK_FAILED_REVISIONS
    ) {
      stuck.add(publishedName(entry.name));
    }
  }
  return stuck;
}

/**
 * Pick what to arm now. `needs` are published names that need an update;
 * armed registrations younger than the expiry count against the cap, and
 * an expired, never-validated one is re-armed. `stuck` names are never armed.
 */
export function chooseToArm({
  cap,
  ledger,
  needs,
  now = Date.now(),
  stuck = new Set(),
}) {
  const age = (name) => now - Date.parse(ledger.armed[name].at);
  const outstanding = Object.keys(ledger.armed).filter(
    (name) => age(name) < EXPIRY_MS,
  ).length;
  const candidates = needs.filter(
    (name) =>
      !ledger.validated[name] &&
      !stuck.has(name) &&
      !ledger.missing.includes(name) &&
      (!ledger.armed[name] || age(name) >= EXPIRY_MS),
  );
  return {
    outstanding,
    toArm: [...new Set(candidates)]
      .toSorted()
      .slice(0, Math.max(0, cap - outstanding)),
  };
}

async function readOtp() {
  const { stdout } = await execFileAsync('secret', ['npmjs.com', 'totp']);
  return stdout.trim();
}

async function npmTrust({ args, environment, otp }) {
  try {
    const { stdout } = await execFileAsync(
      'npm',
      ['trust', ...args, `--otp=${otp}`],
      { env: environment, maxBuffer: 8 * 1024 * 1024, timeout: 60_000 },
    );
    return { kind: 'ok', stdout };
  } catch (error) {
    const kind = classifyFailure(`${error.stderr ?? ''} ${error.message}`);
    if (kind !== 'missing' && kind !== 'exists') {
      console.error(
        `npm trust ${args[0]} ${args[1]} ${kind}: ${errorLine(error)}`,
      );
    }
    return { kind, stdout: '' };
  }
}

// First "npm error" line of a failed call, without URLs or any 6-digit code,
// so the log says why a package failed without leaking the one-time code.
export function errorLine(error) {
  const line = String(error.stderr ?? '')
    .split('\n')
    .find((text) => text.startsWith('npm error') && !text.includes('http'));
  return (line ?? 'no npm error line')
    .replaceAll(/\d{6}/gu, '***')
    .slice(0, 200);
}

// The current one-time code. refresh() reads a new one, but never more often
// than MIN_CODE_REFRESH_MS, so a run of EOTP answers cannot drain the vault.
function createCodes(getOtp) {
  const codes = {
    current: '',
    readAt: 0,
    async refresh() {
      const wait = codes.readAt + MIN_CODE_REFRESH_MS - Date.now();
      if (codes.current && wait > 0) {
        await sleep(wait);
      }
      const code = await getOtp();
      Object.assign(codes, { current: code, readAt: Date.now() });
    },
  };
  return codes;
}

// One `npm trust` call with the code refreshed on EOTP and a back-off on rate
// limits. Returns { kind, stdout } with the final kind.
async function call({ args, codes, environment, run }) {
  // One code covers many calls: read the first lazily, refresh only on EOTP.
  if (!codes.current) {
    await codes.refresh();
  }
  let result = { kind: 'ok' };
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (result.kind === 'otp') {
      await codes.refresh();
    } else if (result.kind === 'rate') {
      await sleep(BACKOFF_MS);
    }
    result = await run({ args, environment, otp: codes.current });
    if (result.kind !== 'otp' && result.kind !== 'rate') {
      return result;
    }
  }
  return { kind: 'unknown', stdout: '' };
}

const createArguments = (name, file) => [
  'github',
  name,
  '--repo',
  REPOSITORY,
  '--file',
  file,
  '--allow-publish',
  '--yes',
];

// `npm trust list --json`: an array of configs (or an object holding one),
// each with at least id and file. Anything unreadable lists nothing.
function parseTrustList(text) {
  try {
    const parsed = JSON.parse(text);
    return (Array.isArray(parsed) ? parsed : [parsed]).filter(
      (entry) => entry !== null && typeof entry === 'object',
    );
  } catch {
    return [];
  }
}

// An expired registration still blocks a new one (409). Find it by workflow
// file, revoke it, and the caller creates a fresh one.
async function revokeExisting({ codes, environment, file, name, run }) {
  const listed = await call({
    args: ['list', name, '--json'],
    codes,
    environment,
    run,
  });
  const ids = parseTrustList(listed.stdout)
    .filter((entry) => entry.file === file && entry.id)
    .map((entry) => entry.id);
  for (const id of ids) {
    await call({
      args: ['revoke', name, `--id=${id}`],
      codes,
      environment,
      run,
    });
  }
  return ids.length;
}

async function armOne({ codes, environment, file, name, rearm, run }) {
  if (rearm) {
    await revokeExisting({ codes, environment, file, name, run });
  }
  const created = await call({
    args: createArguments(name, file),
    codes,
    environment,
    run,
  });
  return created.kind;
}

const isKnownOutcome = (kind) =>
  kind === 'ok' || kind === 'exists' || kind === 'missing';

// Armed entries whose package has since published are done for good: move them
// to validated. Returns how many.
function validateArmed({ existing, ledger, now }) {
  const byName = new Map(
    existing.map((entry) => [publishedName(entry.name), entry]),
  );
  const done = Object.entries(ledger.armed).filter(([name, { at }]) =>
    publishedSince(byName.get(name)?.integrityData, at),
  );
  for (const [name] of done) {
    ledger.validated[name] = new Date(now).toISOString();
    delete ledger.armed[name];
  }
  return done.length;
}

function countKey({ kind, rearm }) {
  if (kind === 'missing') {
    return 'missing';
  }
  if (kind !== 'ok' && kind !== 'exists') {
    return 'failed';
  }
  if (rearm) {
    return 'rearmed';
  }
  return kind === 'ok' ? 'armed' : 'exists';
}

function recordOutcome({ counts, file, kind, ledger, name, rearm }) {
  counts[countKey({ kind, rearm })] += 1;
  if (kind === 'ok' || kind === 'exists') {
    ledger.armed[name] = { at: new Date().toISOString(), file };
  } else if (kind === 'missing') {
    ledger.missing.push(name);
  } else {
    console.error(`unknown failure: ${name} ${file}`);
  }
}

/**
 * Validate what published since arming, then arm what the factory is about to
 * publish. Returns counts. Stops early on a run of unknown failures, which
 * means something systemic changed.
 */
export async function arm({
  cap = DEFAULT_CAP,
  dryRun = false,
  environment = process.env,
  existing = [],
  file = DEFAULT_FILE,
  getOtp = readOtp,
  ledgerFile,
  needs,
  now = Date.now(),
  run = npmTrust,
  sleepMs = 2000,
}) {
  const ledger = await readLedger(ledgerFile, file);
  const validated = validateArmed({ existing, ledger, now });
  const { outstanding, toArm } = chooseToArm({
    cap,
    ledger,
    needs,
    now,
    stuck: stuckNames(existing),
  });
  const counts = { ...emptyCounts(), outstanding, validated };
  if (dryRun) {
    for (const name of toArm) {
      console.log(`dry-run: arm ${name} ${file}`);
    }
    return counts;
  }
  await armAll({
    codes: createCodes(getOtp),
    counts,
    environment,
    file,
    ledger,
    ledgerFile,
    run,
    sleepMs,
    toArm,
  });
  await writeLedger(ledgerFile, ledger);
  return counts;
}

// Arm each name in turn, saving the ledger after every one; stops early after a
// run of unknown failures.
async function armAll({ ledgerFile, sleepMs, toArm, ...context }) {
  const { codes, counts, environment, file, ledger, run } = context;
  let unknownRun = 0;
  for (const name of toArm) {
    const rearm = Boolean(ledger.armed[name]);
    const kind = await armOne({ codes, environment, file, name, rearm, run });
    recordOutcome({ counts, file, kind, ledger, name, rearm });
    unknownRun = isKnownOutcome(kind) ? 0 : unknownRun + 1;
    await writeLedger(ledgerFile, ledger);
    if (unknownRun >= MAX_CONSECUTIVE_UNKNOWN) {
      console.error('stopping: too many consecutive unknown failures');
      return;
    }
    await sleep(sleepMs);
  }
}

const emptyCounts = () => ({
  armed: 0,
  exists: 0,
  failed: 0,
  missing: 0,
  outstanding: 0,
  rearmed: 0,
  validated: 0,
});

// The factory's own pre-check: which packages need an update right now.
async function planNeeds() {
  const { PackageSyncer } = await import('./cron-sync.mjs');
  const syncer = new PackageSyncer();
  const existing = await syncer.getExistingPackages();
  const { needsUpdate } = await syncer.checkBatches(existing);
  return {
    existing,
    needs: needsUpdate.map(({ package_ }) => publishedName(package_.name)),
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      cap: { default: String(DEFAULT_CAP), type: 'string' },
      'dry-run': { type: 'boolean' },
      file: { default: DEFAULT_FILE, type: 'string' },
      ledger: { default: 'config/trust-ledger.json', type: 'string' },
      names: { type: 'string' },
      'sleep-ms': { default: '2000', type: 'string' },
    },
  });
  const { PackageSyncer } = await import('./cron-sync.mjs');
  const planned = values.names
    ? {
        existing: await new PackageSyncer().getExistingPackages(),
        needs: values.names.split(','),
      }
    : await planNeeds();
  const userconfig = process.env.NPM_CONFIG_USERCONFIG;
  if (userconfig && !values['dry-run']) {
    console.log(`npm session ${await ensureSession({ userconfig })}`);
  }
  const counts = await arm({
    cap: Number(values.cap),
    dryRun: values['dry-run'],
    existing: planned.existing,
    file: values.file,
    ledgerFile: values.ledger,
    needs: planned.needs,
    sleepMs: Number(values['sleep-ms']),
  });
  console.log(
    `TRUST_ARM_SUMMARY needs=${planned.needs.length} ${Object.entries(counts)
      .map(([key, value]) => `${key}=${value}`)
      .join(' ')}`,
  );
  return counts.failed > 0 ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await main();
}
