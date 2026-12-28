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
 * packages need an update now and arms only those. The next cron run publishes
 * them through OIDC, which validates each registration for good. The cap only
 * bounds how long one run can take: registrations still waiting from earlier
 * runs never take room from packages that are about to publish.
 *
 *   node scripts/trust-arm.mjs [--file cron.yml] [--cap 400] [--dry-run]
 *       [--ledger config/trust-ledger.json] [--sleep-ms 2000]
 *       [--names @depup/a,@depup/b]   (explicit names skip the pre-check)
 *
 * Run from the repository root on a current checkout of main. Needs the
 * npmjs.com item in 1Password: the npm session in the userconfig named by
 * NPM_CONFIG_USERCONFIG is renewed from it when expired (npm-session.mjs), and
 * it supplies the one-time codes. One code covers many `npm trust` calls, so a new code is
 * made only when npm answers EOTP (never per package, never more often than
 * every 20 s). Resumable: the ledger records every registration.
 *
 * A registration counts as validated only when the registry shows a version
 * published through it: the factory's own records cannot tell a token publish
 * from a trusted one. npm limits how fast trust calls may go; a package it
 * turns away is deferred to the next run, not failed.
 *
 * No package code runs here: only registry reads and `npm trust`.
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';

import semver from 'semver';

import {
  deferOnVaultRefusal,
  ensureSession,
  oneTimeCode,
} from './npm-session.mjs';
import { countVerificationFailures, flattenPackageName } from './utilities.mjs';

const execFileAsync = promisify(execFile);

export const REPOSITORY = 'chiefmikey/depup';
export const DEFAULT_FILE = 'cron.yml';
// Above the largest tick seen (346 packages needing an update, 2026-12-25).
export const DEFAULT_CAP = 400;
// npm expires an unvalidated registration after 48 h; treat it as gone a
// little earlier so a late run never counts on it.
export const EXPIRY_MS = 44 * 3_600_000;
const MIN_CODE_REFRESH_MS = 20_000;
const MAX_CONSECUTIVE_UNKNOWN = 8;
// A package whose latest upstream version already failed verification this many
// times with nothing published is stuck: arming it only burns a registration
// that expires unused. A failed publish never counts: a package that was not
// armed in time fails to publish, and counting that would keep it unarmed for
// good.
export const STUCK_FAILED_REVISIONS = 3;
const BACKOFF_MS = 30_000;
const MAX_ATTEMPTS = 4;
// This many packages in a row refused for rate (or unreachable) means it is not
// passing: stop and leave the rest to the next run. Each one waits 30+60+120 s,
// and the longest refusal npm was measured to hold is 381 s (2026-12-25), so
// four is over twice that.
export const MAX_CONSECUTIVE_DEFERRED = 4;
export const LEDGER_VERSION = 3;
const REGISTRY = 'https://registry.npmjs.org';
const LOOKUPS_AT_ONCE = 8;
// Marks a registration as expired, so the next need revokes and re-creates it.
const EXPIRED_AT = new Date(0).toISOString();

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
  // The connection or npm's server failed, not the request. Case matters: the
  // text carries the package name.
  if (
    /ERR_SSL_|ERR_SOCKET_|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|EPIPE|ENETUNREACH|socket hang up|code E50[0234]/u.test(
      text,
    )
  ) {
    return 'network';
  }
  return 'unknown';
}

// Worth another try later: waited out here, then left to the next run.
const isTransient = (kind) => kind === 'rate' || kind === 'network';

export function emptyLedger(file) {
  return {
    armed: {},
    file,
    missing: [],
    validated: {},
    version: LEDGER_VERSION,
  };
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

/**
 * The registry document for `name`, null when npm has no such package.
 */
export async function readPackument(name) {
  const response = await fetch(`${REGISTRY}/${name.replace('/', '%2F')}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`registry answered ${response.status} for ${name}`);
  }
  return response.json();
}

/**
 * True when a version newer than `since` was uploaded by a trusted publisher,
 * which npm marks on the uploading user.
 */
export function usedTrustSince(packument, since) {
  return Object.entries(packument?.versions ?? {}).some(
    ([version, manifest]) =>
      manifest?._npmUser?.trustedPublisher &&
      Date.parse(packument.time?.[version]) > Date.parse(since),
  );
}

// Look names up a few at a time. A lookup that fails is left out, so nothing is
// decided on a registry that did not answer.
async function lookUp(names, readDocument) {
  const found = new Map();
  for (let index = 0; index < names.length; index += LOOKUPS_AT_ONCE) {
    await Promise.all(
      names.slice(index, index + LOOKUPS_AT_ONCE).map(async (name) => {
        try {
          found.set(name, await readDocument(name));
        } catch (error) {
          console.error(`lookup ${name}: ${error.message}`);
        }
      }),
    );
  }
  return found;
}

/**
 * Published names whose latest version has failed verification in
 * STUCK_FAILED_REVISIONS or more revisions with none published.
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
      countVerificationFailures(data[latest]) >= STUCK_FAILED_REVISIONS
    ) {
      stuck.add(publishedName(entry.name));
    }
  }
  return stuck;
}

/**
 * Pick what to arm now. `needs` are published names that need an update, at
 * most `cap` of them per run; an expired, never-validated registration is
 * re-armed. `stuck` names are never armed. `outstanding` (registrations still
 * waiting to be used) is reported, not held against the cap.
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
    toArm: [...new Set(candidates)].toSorted().slice(0, cap),
  };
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

// One `npm trust` call with the code refreshed on EOTP and a doubling back-off
// on rate limits and dropped connections. Returns { kind, stdout } with the
// final kind.
async function call({ args, backoffMs, codes, environment, run }) {
  // One code covers many calls: read the first lazily, refresh only on EOTP.
  if (!codes.current) {
    await codes.refresh();
  }
  let result = { kind: 'ok' };
  let wait = backoffMs;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (result.kind === 'otp') {
      await codes.refresh();
    } else if (isTransient(result.kind)) {
      await sleep(wait);
      wait *= 2;
    }
    result = await run({ args, environment, otp: codes.current });
    if (result.kind !== 'otp' && !isTransient(result.kind)) {
      return result;
    }
  }
  return result;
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
// file and revoke it, so the caller can create a fresh one. Returns 'ok', or the
// kind of the call that failed: creating after that would answer 409 and record
// the dead registration as armed.
async function revokeExisting({ file, name, ...context }) {
  const listed = await call({ args: ['list', name, '--json'], ...context });
  if (listed.kind !== 'ok') {
    return listed.kind;
  }
  const ids = parseTrustList(listed.stdout)
    .filter((entry) => entry.file === file && entry.id)
    .map((entry) => entry.id);
  for (const id of ids) {
    const revoked = await call({
      args: ['revoke', name, `--id=${id}`],
      ...context,
    });
    if (revoked.kind !== 'ok') {
      return revoked.kind;
    }
  }
  return 'ok';
}

async function armOne({ file, name, rearm, ...context }) {
  if (rearm) {
    const cleared = await revokeExisting({ file, name, ...context });
    if (cleared !== 'ok') {
      return cleared;
    }
  }
  const created = await call({
    args: createArguments(name, file),
    ...context,
  });
  // A conflict straight after clearing means the dead registration is still
  // there: recording it as armed would hide that for good.
  return rearm && created.kind === 'exists' ? 'stale' : created.kind;
}

// The package now has a registration: just created, or already there.
const isRegistered = (kind) => kind === 'ok' || kind === 'exists';

const isKnownOutcome = (kind) => isRegistered(kind) || kind === 'missing';

// Armed entries the registry shows were used are done for good: move them to
// validated. The factory's records only narrow down which to look up. Returns
// how many.
async function validateArmed({ existing, ledger, now, readDocument }) {
  const byName = new Map(
    existing.map((entry) => [publishedName(entry.name), entry]),
  );
  const candidates = Object.entries(ledger.armed)
    .filter(([name, { at }]) =>
      publishedSince(byName.get(name)?.integrityData, at),
    )
    .map(([name]) => name);
  const found = await lookUp(candidates, readDocument);
  const done = candidates.filter((name) =>
    usedTrustSince(found.get(name), ledger.armed[name].at),
  );
  for (const name of done) {
    ledger.validated[name] = new Date(now).toISOString();
    delete ledger.armed[name];
  }
  return done.length;
}

// Earlier ledgers called any later publish a validation, token publishes
// included. Check every one once; an unused one goes back to armed, expired.
// Stays on the old version until every lookup has answered.
async function auditValidated({ file, ledger, readDocument }) {
  if (ledger.version >= LEDGER_VERSION) {
    return;
  }
  const names = Object.keys(ledger.validated);
  const found = await lookUp(names, readDocument);
  for (const [name, packument] of found) {
    if (!usedTrustSince(packument, EXPIRED_AT)) {
      delete ledger.validated[name];
      ledger.armed[name] = { at: EXPIRED_AT, file };
    }
  }
  if (found.size === names.length) {
    Object.assign(ledger, { version: LEDGER_VERSION });
  }
}

// A name npm did not know may have had its first publish since.
async function forgetFound({ ledger, readDocument }) {
  const found = await lookUp(ledger.missing, readDocument);
  Object.assign(ledger, {
    missing: ledger.missing.filter((name) => !found.get(name)),
  });
}

// Bring the ledger up to date with the registry before choosing what to arm.
// Returns how many registrations were newly validated.
async function settleLedger(context) {
  await auditValidated(context);
  await forgetFound(context);
  return validateArmed(context);
}

function countKey({ kind, rearm }) {
  if (kind === 'missing') {
    return 'missing';
  }
  if (isTransient(kind)) {
    return 'deferred';
  }
  if (!isRegistered(kind)) {
    return 'failed';
  }
  if (rearm) {
    return 'rearmed';
  }
  return kind === 'ok' ? 'armed' : 'exists';
}

function recordOutcome({ counts, file, kind, ledger, name, rearm }) {
  counts[countKey({ kind, rearm })] += 1;
  if (isRegistered(kind)) {
    ledger.armed[name] = { at: new Date().toISOString(), file };
  } else if (kind === 'missing') {
    ledger.missing.push(name);
  } else if (!isTransient(kind)) {
    console.error(`${kind} failure: ${name} ${file}`);
  }
}

function printPlan(toArm, file) {
  for (const name of toArm) {
    console.log(`dry-run: arm ${name} ${file}`);
  }
}

/**
 * Validate what published since arming, then arm what the factory is about to
 * publish. Returns counts. Stops early on a run of unknown failures, which
 * means something systemic changed, or of rate limits.
 */
export async function arm({
  backoffMs,
  cap = DEFAULT_CAP,
  dryRun = false,
  environment = process.env,
  existing = [],
  file = DEFAULT_FILE,
  getOtp = oneTimeCode,
  ledgerFile,
  needs,
  now = Date.now(),
  readDocument = readPackument,
  run = npmTrust,
  sleepMs = 2000,
}) {
  const ledger = await readLedger(ledgerFile, file);
  const validated = await settleLedger({
    existing,
    file,
    ledger,
    now,
    readDocument,
  });
  const { outstanding, toArm } = chooseToArm({
    cap,
    ledger,
    needs,
    now,
    stuck: stuckNames(existing),
  });
  const counts = { ...emptyCounts(), outstanding, validated };
  if (dryRun) {
    printPlan(toArm, file);
    return counts;
  }
  await armAll({
    backoffMs,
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
// run of unknown failures or of rate limits.
async function armAll({
  backoffMs = BACKOFF_MS,
  counts,
  ledger,
  ledgerFile,
  sleepMs,
  toArm,
  ...context
}) {
  const { file } = context;
  const calls = { ...context, backoffMs };
  let unknownRun = 0;
  let deferredRun = 0;
  for (const name of toArm) {
    const rearm = Boolean(ledger.armed[name]);
    const kind = await armOne({ ...calls, name, rearm });
    recordOutcome({ counts, file, kind, ledger, name, rearm });
    deferredRun = isTransient(kind) ? deferredRun + 1 : 0;
    unknownRun = isKnownOutcome(kind) || isTransient(kind) ? 0 : unknownRun + 1;
    await writeLedger(ledgerFile, ledger);
    if (unknownRun >= MAX_CONSECUTIVE_UNKNOWN) {
      console.error('stopping: too many consecutive unknown failures');
      return;
    }
    if (deferredRun >= MAX_CONSECUTIVE_DEFERRED) {
      console.error(
        'stopping: npm is rate limiting or unreachable; the next run continues',
      );
      return;
    }
    await sleep(sleepMs);
  }
}

const emptyCounts = () => ({
  armed: 0,
  deferred: 0,
  exists: 0,
  failed: 0,
  missing: 0,
  outstanding: 0,
  rearmed: 0,
  validated: 0,
});

/**
 * Red on a failure, or when rate limits or the network let nothing at all
 * through: a few deferred packages are normal, a run that armed none is not.
 */
export function exitCode({ armed, deferred, exists, failed, rearmed }) {
  return failed > 0 || (deferred > 0 && armed + exists + rearmed === 0) ? 1 : 0;
}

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
  return exitCode(counts);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await deferOnVaultRefusal(main);
}
