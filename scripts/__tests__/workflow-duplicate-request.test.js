/**
 * A request for a package DepUp already has is an expected outcome: the run ends
 * green, closes the issue as a duplicate and publishes nothing. Real failures
 * still end the run red.
 */
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from '@jest/globals';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const yaml = await import('js-yaml').then((m) => m.load ?? m.default.load);
const { jobs } = yaml(
  readFileSync(
    path.join(repoRoot, '.github', 'workflows', 'process-package-request.yml'),
    'utf8',
  ),
);
const stepNamed = (job, name) => job.steps.find((s) => s.name === name);
const check = stepNamed(jobs.process, 'Check if Package Already Exists');

const run = (packageName, { directory: existing, listed = [] } = {}) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'duplicate-step-'));
  try {
    mkdirSync(path.join(directory, 'scripts'));
    mkdirSync(path.join(directory, 'config'));
    writeFileSync(path.join(directory, 'scripts', 'cron-discover.mjs'), '');
    writeFileSync(
      path.join(directory, 'config', 'user-packages.json'),
      JSON.stringify({ packages: listed }),
    );
    if (existing) {
      mkdirSync(path.join(directory, 'packages', existing), {
        recursive: true,
      });
    }
    const output = path.join(directory, 'out');
    writeFileSync(output, '');
    const result = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-e', '-c', check.run],
      {
        cwd: directory,
        encoding: 'utf8',
        env: {
          GITHUB_OUTPUT: output,
          PACKAGE_NAME: packageName,
          PATH: process.env.PATH,
        },
      },
    );
    return {
      log: result.stdout + result.stderr,
      output: readFileSync(output, 'utf8'),
      status: result.status,
    };
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

describe('duplicate package request', () => {
  it.each([
    ['listed', { listed: ['lodash'] }],
    ['already processed', { directory: 'lodash' }],
  ])('ends green with a clear message when %s', (_label, state) => {
    const result = run('lodash', state);

    expect(result.status).toBe(0);
    expect(result.output).toBe('exists=true\n');
    expect(result.log).toContain('::notice::Duplicate request');
  });

  it('lets a new package continue', () => {
    const result = run('new-pkg', { listed: ['lodash'] });

    expect(result.status).toBe(0);
    expect(result.output).toBe('exists=false\n');
  });

  it('skips every step that fetches, runs or publishes the package', () => {
    for (const name of [
      'Validate Package Exists on NPM',
      'Decide If Request Is Queued',
      'Test Package Processing (Dry Run)',
      'Process and Stage Package',
    ]) {
      expect(stepNamed(jobs.process, name).if).toContain(
        "steps.check-existing.outputs.exists != 'true'",
      );
    }
    for (const condition of [
      jobs.publish.if,
      stepNamed(jobs.commit, 'Download Package Data').if,
      stepNamed(jobs.commit, 'Validate Package Data').if,
    ]) {
      expect(condition).toContain("needs.process.outputs.exists != 'true'");
    }

    expect(stepNamed(jobs.commit, 'Close Issue if Duplicate').if).toContain(
      "needs.process.outputs.exists == 'true'",
    );
  });
});

describe('real failures still end red', () => {
  it('fails the npm check for a package that does not exist', () => {
    const { run: script } = stepNamed(
      jobs.process,
      'Validate Package Exists on NPM',
    );
    const directory = mkdtempSync(path.join(tmpdir(), 'missing-step-'));
    try {
      const result = spawnSync(
        'bash',
        [
          '--noprofile',
          '--norc',
          '-e',
          '-c',
          `timeout() { return 1; }\n${script}`,
        ],
        {
          cwd: directory,
          env: {
            PACKAGE_NAME: 'no-such-pkg',
            PATH: process.env.PATH,
            RUNNER_TEMP: directory,
          },
        },
      );

      expect(result.status).toBe(1);
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it('never swallows a failing step', () => {
    for (const job of Object.values(jobs)) {
      expect(job['continue-on-error']).toBeUndefined();
    }

    expect(check['continue-on-error']).toBeUndefined();
  });
});
