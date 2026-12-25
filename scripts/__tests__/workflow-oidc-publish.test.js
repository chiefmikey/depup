/**
 * Static checks for npm Trusted Publishing (GitHub OIDC): only the jobs that
 * run `staged-publish.mjs publish-staged` get `id-token: write`, they keep the
 * token step, they never let setup-node export a placeholder token, and they
 * make sure npm is new enough before publishing.
 */
import { execFile } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { afterAll, describe, expect, it } from '@jest/globals';
import yaml from 'js-yaml';

const execFileAsync = promisify(execFile);
const workflowsDirectory = path.resolve(
  import.meta.dirname,
  '..',
  '..',
  '.github',
  'workflows',
);
const documents = Object.fromEntries(
  readdirSync(workflowsDirectory)
    .filter((name) => name.endsWith('.yml'))
    .toSorted()
    .map((name) => [
      name,
      yaml.load(readFileSync(path.join(workflowsDirectory, name), 'utf8')),
    ]),
);

const PUBLISH_JOBS = [
  ['bump.yml', 'publish'],
  ['cron.yml', 'discover-publish'],
  ['cron.yml', 'sync-publish'],
  ['depup-secure.yml', 'secure-publish'],
  ['depup.yml', 'publish'],
  ['process-package-request.yml', 'publish'],
];
const isPublishStep = (step) =>
  (step.run ?? '').includes('staged-publish.mjs publish-staged');
const GUARD_NAME = 'Ensure npm supports trusted publishing';

describe('id-token permission', () => {
  it('is granted to exactly the publish-staged jobs and no others', () => {
    const holders = Object.entries(documents).flatMap(([file, document]) =>
      Object.entries(document.jobs)
        .filter(
          ([, job]) =>
            job.permissions?.['id-token'] !== undefined ||
            (job.steps ?? []).some(isPublishStep),
        )
        .map(([id, job]) => [file, id, job.permissions?.['id-token']]),
    );

    expect(holders.toSorted()).toStrictEqual(
      PUBLISH_JOBS.map(([file, id]) => [file, id, 'write']).toSorted(),
    );
  });

  it('is never granted at the workflow level', () => {
    for (const document of Object.values(documents)) {
      expect(document.permissions?.['id-token']).toBeUndefined();
    }
  });
});

describe.each(PUBLISH_JOBS)('%s %s', (file, id) => {
  const job = documents[file].jobs[id];
  const steps = job.steps ?? [];
  const publishIndex = steps.findIndex(isPublishStep);

  it('has least-privilege permissions: contents read plus id-token write', () => {
    expect(job.permissions).toStrictEqual({
      contents: 'read',
      'id-token': 'write',
    });
  });

  it('keeps the NPM_TOKEN on the publish step only', () => {
    expect(steps[publishIndex].env.NODE_AUTH_TOKEN).toBe(
      '${{ secrets.NPM_TOKEN }}',
    );
    expect(JSON.stringify(job.env ?? {})).not.toContain('NPM_TOKEN');
  });

  it('does not use registry-url in setup-node (it exports a placeholder token)', () => {
    const setups = steps.filter((step) =>
      (step.uses ?? '').startsWith('actions/setup-node@'),
    );

    expect(setups.length).toBeGreaterThan(0);

    for (const step of setups) {
      expect(step.with?.['registry-url']).toBeUndefined();
    }
  });

  it('checks the npm version before publishing, with a clear error and a safety-net upgrade', () => {
    const guardIndex = steps.findIndex((step) => step.name === GUARD_NAME);

    expect(guardIndex).toBeGreaterThan(-1);
    expect(guardIndex).toBeLessThan(publishIndex);

    const { run } = steps[guardIndex];

    expect(run).toContain('npm --version');
    expect(run).toContain('11.5.1');
    expect(run).toContain('::error::');
    expect(run).toContain("npm install -g 'npm@^11.15.0'");
    expect(steps[guardIndex].env).toBeUndefined();
  });

  it('has no step that sets a token other than the publish and whoami steps', () => {
    const holders = steps.filter((step) =>
      JSON.stringify(step.env ?? {}).includes('secrets.NPM_TOKEN'),
    );

    for (const step of holders) {
      expect(step.run).toMatch(/publish-staged|npm whoami/u);
    }
  });
});

describe('the npm version guard script', () => {
  const created = [];

  afterAll(() => {
    for (const directory of created) {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  const { run } = documents['bump.yml'].jobs.publish.steps.find(
    (step) => step.name === GUARD_NAME,
  );

  // Runs the guard with a fake `npm` that reports `before`, and after an
  // `install -g` reports `after`.
  const runGuard = async (before, after) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'npm-guard-'));
    created.push(directory);
    const bin = path.join(directory, 'bin');
    mkdirSync(bin);
    const state = path.join(directory, 'upgraded');
    writeFileSync(
      path.join(bin, 'npm'),
      [
        '#!/bin/sh',
        `if [ "$1" = "install" ]; then : > '${state}'; exit 0; fi`,
        `if [ -e '${state}' ]; then echo '${after}'; else echo '${before}'; fi`,
        '',
      ].join('\n'),
    );
    chmodSync(path.join(bin, 'npm'), 0o755);
    const script = path.join(directory, 'guard.sh');
    writeFileSync(script, run);
    try {
      const { stdout } = await execFileAsync('bash', ['-e', script], {
        env: { PATH: `${bin}:/usr/bin:/bin` },
      });
      return { code: 0, stdout };
    } catch (error) {
      return { code: error.code, stdout: error.stdout };
    }
  };

  it.each(['11.5.1', '11.15.0', '12.0.0'])(
    'passes npm %s untouched',
    async (version) => {
      const result = await runGuard(version, version);

      expect(result.code).toBe(0);
      expect(result.stdout).toContain(`npm ${version}`);
      expect(result.stdout).not.toContain('::warning::');
    },
  );

  it.each(['10.9.2', '11.5.0', '11.4.9'])(
    'upgrades npm %s and passes when that fixes it',
    async (version) => {
      const result = await runGuard(version, '11.15.0');

      expect(result.code).toBe(0);
      expect(result.stdout).toContain('::warning::');
      expect(result.stdout).toContain('npm 11.15.0');
    },
  );

  it('fails with a clear ::error:: when npm is still too old after the upgrade', async () => {
    const result = await runGuard('10.0.0', '10.0.0');

    expect(result.code).toBe(1);
    expect(result.stdout).toContain('::error::npm 10.0.0 is older than 11.5.1');
  });
});

describe('bump.yml past the token cutoff', () => {
  const { jobs } = documents['bump.yml'];
  const repository = path.resolve(import.meta.dirname, '..', '..');
  const readCutoff = async (until) => {
    const output = path.join(
      mkdtempSync(path.join(tmpdir(), 'bump-cutoff-')),
      'output',
    );
    const script = jobs.route.steps.find(({ id }) => id === 'policy').run;
    await execFileAsync('bash', ['-euo', 'pipefail', '-c', script], {
      cwd: repository,
      env: {
        ...process.env,
        DEPUP_TOKEN_PUBLISH_UNTIL: until,
        GITHUB_OUTPUT: output,
      },
    });
    const text = readFileSync(output, 'utf8');
    rmSync(path.dirname(output), { force: true, recursive: true });
    return text;
  };

  it.each([
    ['2000-01-01T00:00:00Z', 'publish=false\n'],
    ['2999-01-01T00:00:00Z', 'publish=true\n'],
  ])('with a cutoff of %s answers %s', async (until, answer) => {
    await expect(readCutoff(until)).resolves.toBe(answer);
  });

  it('syncs only while the token may publish', () => {
    expect(jobs.sync.needs).toContain('route');
    expect(jobs.sync.if).toContain("needs.route.outputs.publish == 'true' &&");
  });
});
