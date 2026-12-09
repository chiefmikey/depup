/**
 * Every automated push to main authenticates with the repository write deploy
 * key (secret DEPUP_DEPLOY_KEY), never with the Actions token. main carries a
 * required-status-checks ruleset whose bypass list can name a deploy key but not
 * the GitHub Actions app, so a push made with GITHUB_TOKEN / github.token would
 * be rejected once the ruleset is enforced.
 *
 * Static rules, over every workflow in .github/workflows:
 *  (a) each `git push` runs in a job that receives DEPUP_DEPLOY_KEY, in the same
 *      step, and uses no workflow token for the push (no token checkout, no
 *      x-access-token extraheader, no PUSH_TOKEN);
 *  (b) no job that runs package code, publishes, or holds another secret
 *      beyond the signing key references DEPUP_DEPLOY_KEY, and the key is
 *      never present in a step that runs before dependencies are installed
 *      or repository scripts over package data have run.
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
const workflowFiles = readdirSync(workflowsDirectory)
  .filter((name) => name.endsWith('.yml'))
  .toSorted();
const allJobs = workflowFiles.flatMap((file) =>
  Object.entries(
    yaml.load(readFileSync(path.join(workflowsDirectory, file), 'utf8')).jobs ??
      {},
  ).map(([id, job]) => ({ file, id, job, key: `${file}:${id}` })),
);

const KEY = 'DEPUP_DEPLOY_KEY';
// A step that executes (or spawns something that executes) package code.
const PACKAGE_CODE =
  /cron:discover|cron:sync|scripts\/depup\.mjs|npm run depup|docker "\$\{DOCKER_ARGS|docker run/u;
// Anything that downloads, installs, builds, tests or publishes package content.
const PACKAGE_CONTENT =
  /\bnpm (?:install|i|add|test|publish|pack|exec|start)\b|\bnpx\b|\byarn\b|\bpnpm\b|staged-publish\.mjs publish-staged|--stage-only/u;
const NPM_RUN = /\bnpm (?:ci|run)\b/u;

const stepsOf = (job) => job.steps ?? [];
const mentions = (value, word) => JSON.stringify(value ?? {}).includes(word);
const isPushStep = (step) => /\bgit push\b/u.test(step.run ?? '');
const pushJobs = allJobs.filter(({ job }) => stepsOf(job).some(isPushStep));
const keyJobs = allJobs.filter(({ job }) => mentions(job, KEY));
const secretsOf = (job) => [
  ...new Set(
    [...JSON.stringify(job).matchAll(/secrets\.(\w+)/gu)].map((m) => m[1]),
  ),
];

describe('pushes to main use the deploy key', () => {
  it('finds the known push jobs', () => {
    expect(pushJobs.map(({ key }) => key).toSorted()).toEqual([
      'bump.yml:commit',
      'cron.yml:discover-commit',
      'cron.yml:heal',
      'cron.yml:sync-commit',
      'depup-secure.yml:secure-commit',
      'depup.yml:commit',
      'process-package-request.yml:commit',
      'refresh-list.yml:refresh',
    ]);
  });

  describe.each(pushJobs.map(({ job, key }) => [key, job]))(
    '%s',
    (_key, job) => {
      const pushSteps = stepsOf(job).filter(isPushStep);

      it('every git push step receives DEPUP_DEPLOY_KEY through env', () => {
        for (const step of pushSteps) {
          expect(step.env?.[KEY]).toBe('${{ secrets.DEPUP_DEPLOY_KEY }}');
        }
      });

      it('every git push step pushes over SSH and uses no workflow token', () => {
        for (const step of pushSteps) {
          expect(step.run).toContain('git@github.com:');
          expect(step.run).toContain('GIT_SSH_COMMAND=');
          expect(step.run).not.toMatch(
            /x-access-token|extraheader|PUSH_TOKEN|GITHUB_TOKEN|github\.token|GH_TOKEN/u,
          );
          expect(JSON.stringify(step.env ?? {})).not.toMatch(
            /github\.token|GITHUB_TOKEN|PUSH_TOKEN|GH_TOKEN/u,
          );
        }
      });

      it('does not check out or configure the workflow token for pushing', () => {
        for (const step of stepsOf(job)) {
          if ((step.uses ?? '').startsWith('actions/checkout@')) {
            expect(step.with?.token).toBeUndefined();
            expect(step.with?.['persist-credentials']).toBe(false);
          }

          expect(step.run ?? '').not.toMatch(/x-access-token|extraheader/u);
          expect(step.env?.PUSH_TOKEN).toBeUndefined();
        }

        expect(JSON.stringify(job.env ?? {})).not.toMatch(
          /github\.token|GITHUB_TOKEN|PUSH_TOKEN/u,
        );
      });

      it('needs no contents write on the workflow token', () => {
        expect(job.permissions?.contents).not.toBe('write');
      });
    },
  );

  it('no workflow keeps the token-based push plumbing', () => {
    for (const file of workflowFiles) {
      const source = readFileSync(path.join(workflowsDirectory, file), 'utf8');

      expect(source).not.toMatch(/x-access-token|PUSH_TOKEN/u);
    }
  });
});

describe('the deploy key never reaches a job that runs package code', () => {
  it('only the push jobs reference DEPUP_DEPLOY_KEY', () => {
    expect(keyJobs.map(({ key }) => key).toSorted()).toEqual(
      pushJobs.map(({ key }) => key).toSorted(),
    );
  });

  describe.each(keyJobs.map(({ job, key }) => [key, job]))(
    '%s',
    (_key, job) => {
      it('runs no package code and no package-content command', () => {
        for (const step of stepsOf(job)) {
          expect(step.run ?? '').not.toMatch(PACKAGE_CODE);
          expect(step.run ?? '').not.toMatch(PACKAGE_CONTENT);
        }
      });

      it('holds no npm token and no other secret than the signing key and its own key', () => {
        expect(
          secretsOf(job)
            .filter((name) => name !== 'GITHUB_TOKEN')
            .toSorted(),
        ).toEqual([KEY, 'GPG_PRIVATE_KEY']);
        expect(mentions(job, 'NPM_TOKEN')).toBe(false);
        expect(mentions(job, 'NODE_AUTH_TOKEN')).toBe(false);
      });

      it('exposes the key only in env of the push step(s), after any npm install or script run', () => {
        const steps = stepsOf(job);

        for (const step of steps) {
          if (mentions(step, KEY)) {
            expect(isPushStep(step)).toBe(true);
            expect(Object.keys(step)).not.toContain('with');
          }
        }

        expect(mentions(job.env, KEY)).toBe(false);

        const firstKeyIndex = steps.findIndex((step) => mentions(step, KEY));
        const lastNpmIndex = steps.findLastIndex((step) =>
          NPM_RUN.test(step.run ?? ''),
        );

        // Dependencies installed and repository scripts run before the key
        // exists in the job.
        expect(lastNpmIndex).toBeLessThan(firstKeyIndex);
      });
    },
  );

  it('no job that runs package code, builds or publishes references the key', () => {
    for (const { job, key } of allJobs) {
      const runsCode = stepsOf(job).some(
        (step) =>
          PACKAGE_CODE.test(step.run ?? '') ||
          PACKAGE_CONTENT.test(step.run ?? ''),
      );

      if (runsCode) {
        expect([key, mentions(job, KEY)]).toEqual([key, false]);
      }
    }
  });
});
