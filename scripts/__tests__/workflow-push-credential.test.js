/**
 * Static checks: the repository write credential must not exist on disk while
 * untrusted package code runs, and must never be needed there. actions/checkout
 * persists GITHUB_TOKEN into .git/config by default, where the import test
 * (node test.mjs, run from a directory inside the checkout) can read it.
 *
 * After the build / publish / commit split the strongest form of that holds:
 *  - jobs that run package code are read-only, check out without persisting
 *    the credential, and contain no push step at all;
 *  - the jobs that push run no package code, and still configure the push
 *    credential inside the push step only (persist-credentials: false).
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from '@jest/globals';
import yaml from 'js-yaml';

const workflowsDirectory = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '.github',
  'workflows',
);
const loadWorkflow = (name) =>
  yaml.load(readFileSync(path.join(workflowsDirectory, name), 'utf8'));

// A step that executes (or spawns something that executes) package code.
const PACKAGE_CODE_PATTERN =
  /cron:discover|cron:sync|scripts\/depup\.mjs|npm run depup|docker "\$\{DOCKER_ARGS/u;
const EXTRAHEADER = 'http.https://github.com/.extraheader';

const runsPackageCode = (step) => PACKAGE_CODE_PATTERN.test(step.run ?? '');
const isCheckout = (step) => (step.uses ?? '').startsWith('actions/checkout@');

// [workflow file, job id] pairs whose checkout shares a filesystem with
// package code (the build jobs).
const BUILD_JOBS = [
  ['bump.yml', 'sync'],
  ['cron.yml', 'discover'],
  ['cron.yml', 'sync'],
  ['depup.yml', 'process-package'],
  ['depup-secure.yml', 'secure-processing'],
  ['process-package-request.yml', 'process'],
];

// Every job that signs and pushes to main. Each checks out without persisting
// the credential and authenticates with the write deploy key inside its push
// step(s) only (see workflow-deploy-key-push.test.js for the repo-wide rules).
const PUSH_JOBS = [
  ['bump.yml', 'commit'],
  ['cron.yml', 'discover-commit'],
  ['cron.yml', 'sync-commit'],
  ['cron.yml', 'heal'],
  ['depup.yml', 'commit'],
  ['depup-secure.yml', 'secure-commit'],
  ['process-package-request.yml', 'commit'],
  ['refresh-list.yml', 'refresh'],
];
const DEPLOY_KEY_ENV = '${{ secrets.DEPUP_DEPLOY_KEY }}';
const isPushStep = (step) => (step.run ?? '').includes('git push');

describe('build jobs never hold the repository write credential', () => {
  for (const [file, jobId] of BUILD_JOBS) {
    describe(`${file} ${jobId}`, () => {
      const job = loadWorkflow(file).jobs[jobId];

      it('runs package code and never pushes', () => {
        expect(job.steps.some(runsPackageCode)).toBe(true);

        for (const step of job.steps) {
          expect(step.run ?? '').not.toContain('git push');
          expect(step.run ?? '').not.toContain(EXTRAHEADER);
        }
      });

      it('checks out without persisting the credential', () => {
        const checkout = job.steps.find(isCheckout);

        expect(checkout.with['persist-credentials']).toBe(false);
        expect(checkout.with.token).toBeUndefined();
      });

      it('is read-only and receives no token through env', () => {
        expect(job.permissions).toStrictEqual({ contents: 'read' });
        expect(JSON.stringify(job)).not.toMatch(/github\.token|GITHUB_TOKEN/u);
      });
    });
  }
});

describe('persisted checkout credential', () => {
  for (const [file, jobId] of PUSH_JOBS) {
    describe(`${file} ${jobId}`, () => {
      const job = loadWorkflow(file).jobs[jobId];
      const pushSteps = job.steps.filter(isPushStep);
      const firstPushIndex = job.steps.findIndex(isPushStep);

      it('runs no package code', () => {
        expect(pushSteps.length).toBeGreaterThan(0);
        expect(job.steps.some(runsPackageCode)).toBe(false);
      });

      it('checks out without persisting a credential or passing a token', () => {
        const checkout = job.steps.find(isCheckout);

        expect(checkout.with['persist-credentials']).toBe(false);
        expect(checkout.with.token).toBeUndefined();
      });

      it('configures the deploy key only inside the push step(s)', () => {
        // Never present before the first push step, nor in a non-push step.
        for (const step of job.steps.filter((entry) => !isPushStep(entry))) {
          expect(JSON.stringify(step)).not.toContain('DEPUP_DEPLOY_KEY');
        }

        expect(JSON.stringify(job.env ?? {})).not.toContain('DEPUP_DEPLOY_KEY');
        expect(firstPushIndex).toBeGreaterThanOrEqual(0);

        for (const pushStep of pushSteps) {
          // The key arrives through env, not an inline expression.
          expect(pushStep.env.DEPUP_DEPLOY_KEY).toBe(DEPLOY_KEY_ENV);
          expect(pushStep.run).not.toMatch(
            /\$\{\{\s*(?:github\.token|secrets)/u,
          );
          // Written to a file before the push, pinned host key, only that key.
          expect(pushStep.run.indexOf('"$DEPUP_DEPLOY_KEY" >')).toBeGreaterThan(
            -1,
          );
          expect(pushStep.run.indexOf('GIT_SSH_COMMAND=')).toBeLessThan(
            pushStep.run.indexOf('git push'),
          );
          expect(pushStep.run).toContain('IdentitiesOnly=yes');
          expect(pushStep.run).toContain('StrictHostKeyChecking=yes');
          expect(pushStep.run).toContain('UserKnownHostsFile=$known_hosts');
          expect(pushStep.run).toMatch(/github\.com ssh-ed25519 AAAA/u);
          expect(pushStep.run).toContain('git remote set-url origin');
          // The key file is removed when the step ends.
          expect(pushStep.run).toMatch(
            /trap 'rm -f [^\n]*deploy_key[^\n]*' EXIT/u,
          );
        }
      });
    });
  }

  it('no workflow job that runs package code persists the checkout credential', () => {
    const offenders = [];
    for (const file of readdirSync(workflowsDirectory).filter((name) =>
      name.endsWith('.yml'),
    )) {
      for (const [jobId, job] of Object.entries(
        loadWorkflow(file).jobs ?? {},
      )) {
        const key = `${file}:${jobId}`;
        const checkout = (job.steps ?? []).find(isCheckout);
        if (
          (job.steps ?? []).some(runsPackageCode) &&
          checkout?.with?.['persist-credentials'] !== false
        ) {
          offenders.push(key);
        }
      }
    }

    expect(offenders).toStrictEqual([]);
  });

  it('depup-secure container mounts only packages/, security-reports/ and staging/', () => {
    const job = loadWorkflow('depup-secure.yml').jobs['secure-processing'];
    const step = job.steps.find(runsPackageCode);
    const mounts = [...step.run.matchAll(/"-v"\s+"([^"]+)"/gu)].map(
      (match) => match[1],
    );

    expect(mounts).toStrictEqual([
      '$(pwd)/packages:/app/packages:rw',
      '$(pwd)/security-reports:/app/security-reports:rw',
      '$(pwd)/staging:/app/staging:rw',
    ]);
  });

  it('depup-secure container receives no credential', () => {
    const job = loadWorkflow('depup-secure.yml').jobs['secure-processing'];
    const step = job.steps.find(runsPackageCode);

    expect(step.run).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN/u);
    expect(JSON.stringify(step.env ?? {})).not.toContain('secrets.');
  });
});
