/**
 * Static and behavioral checks for the post-cutoff queue in
 * process-package-request.yml: after the token cutoff a request for a name
 * never published as @depup is not processed or published. The issue stays
 * open, gets the `queued` label and exactly one comment. The decision is made
 * in the secretless process job from trusted code; later jobs only read it.
 * The cutoff is pinned through DEPUP_TOKEN_PUBLISH_UNTIL, never the real date.
 */
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { afterAll, describe, expect, it } from '@jest/globals';
import yaml from 'js-yaml';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const workflowsDirectory = path.join(repoRoot, '.github', 'workflows');
const document = yaml.load(
  readFileSync(
    path.join(workflowsDirectory, 'process-package-request.yml'),
    'utf8',
  ),
);
const { jobs } = document;
const stepNamed = (job, name) => job.steps.find((step) => step.name === name);
const stepIndex = (job, name) =>
  job.steps.findIndex((step) => step.name === name);

const PAST_CUTOFF = '2000-01-01T00:00:00Z';
const FUTURE_CUTOFF = '2999-01-01T00:00:00Z';
const MARKER = '<!-- depup-queued -->';
const NOT_QUEUED = "steps.queue-decision.outputs.queued != 'true'";

const temporaryDirectories = [];

afterAll(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe('process job: the queued decision', () => {
  const decide = stepNamed(jobs.process, 'Decide If Request Is Queued');

  const runDecision = (cutoff) => {
    const directory = mkdtempSync(path.join(tmpdir(), 'depup-queue-step-'));
    temporaryDirectories.push(directory);
    const output = path.join(directory, 'output');
    writeFileSync(output, '');
    const result = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-e', '-c', decide.run],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        env: {
          DEPUP_TOKEN_PUBLISH_UNTIL: cutoff,
          GITHUB_OUTPUT: output,
          PATH: process.env.PATH,
        },
      },
    );
    return {
      output: readFileSync(output, 'utf8'),
      status: result.status,
      stderr: result.stderr,
    };
  };

  it('is exposed as a job output and has an id the output points at', () => {
    expect(decide.id).toBe('queue-decision');
    expect(jobs.process.outputs.queued).toBe(
      '${{ steps.queue-decision.outputs.queued }}',
    );
  });

  it('runs after the existence and npm checks, before any package code', () => {
    const decision = stepIndex(jobs.process, decide.name);

    expect(decision).toBeGreaterThan(
      stepIndex(jobs.process, 'Check if Package Already Exists'),
    );
    expect(decision).toBeGreaterThan(
      stepIndex(jobs.process, 'Validate Package Exists on NPM'),
    );
    expect(decision).toBeLessThan(
      stepIndex(jobs.process, 'Test Package Processing (Dry Run)'),
    );
    expect(decision).toBeLessThan(
      stepIndex(jobs.process, 'Process and Stage Package'),
    );
  });

  it('decides with the trusted policy module and holds no secret or env of its own', () => {
    expect(decide.run).toContain('scripts/publish-policy.mjs');
    expect(decide.run).toContain('tokenPublishAllowed');
    expect(decide.env).toBeUndefined();
    expect(decide.uses).toBeUndefined();
  });

  it('writes queued=true after the cutoff', () => {
    const result = runDecision(PAST_CUTOFF);

    expect(result.status).toBe(0);
    expect(result.output.trim()).toBe('queued=true');
  });

  it('writes queued=false before the cutoff', () => {
    const result = runDecision(FUTURE_CUTOFF);

    expect(result.status).toBe(0);
    expect(result.output.trim()).toBe('queued=false');
  });

  it('fails closed when the policy cannot be evaluated', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'depup-queue-step-'));
    temporaryDirectories.push(directory);
    const output = path.join(directory, 'output');
    writeFileSync(output, '');
    const result = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-e', '-c', decide.run],
      {
        cwd: directory,
        encoding: 'utf8',
        env: { GITHUB_OUTPUT: output, PATH: process.env.PATH },
      },
    );

    expect(result.status).not.toBe(0);
    expect(readFileSync(output, 'utf8')).toBe('');
  });
});

describe('process job: stays secretless and unprivileged', () => {
  it('references no secret and keeps read-only contents permission', () => {
    expect(JSON.stringify(jobs.process)).not.toContain('secrets.');
    expect(jobs.process.permissions).toStrictEqual({ contents: 'read' });
  });

  it('skips every package-code step for a queued request', () => {
    for (const name of [
      'Test Package Processing (Dry Run)',
      'Process and Stage Package',
    ]) {
      const step = stepNamed(jobs.process, name);

      expect(step.if).toContain('success()');
      expect(step.if).toContain(NOT_QUEUED);
    }
  });

  it('uploads only what the stage step produced', () => {
    for (const name of [
      'Upload Staged Package',
      'Stage Package Data',
      'Upload Package Data',
    ]) {
      expect(stepNamed(jobs.process, name).if).toBe(
        "steps.stage.outcome == 'success'",
      );
    }
  });
});

describe('publish and commit jobs', () => {
  it('publish does not run for a queued request', () => {
    expect(jobs.publish.if).toContain("needs.process.outputs.queued != 'true'");
    expect(jobs.publish.permissions).toStrictEqual({
      contents: 'read',
      'id-token': 'write',
    });
  });

  it('the commit job skips package data, retry queueing and the result comment', () => {
    for (const name of [
      'Download Package Data',
      'Validate Package Data',
      'Queue for Retry on Failure',
      'Comment on Issue',
    ]) {
      expect(stepNamed(jobs.commit, name).if).toContain(
        "needs.process.outputs.queued != 'true'",
      );
    }
  });

  it('only jobs that already have issues: write get any new write access', () => {
    const writers = Object.entries(jobs)
      .filter(([, job]) => job.permissions?.issues === 'write')
      .map(([name]) => name)
      .toSorted();

    expect(writers).toStrictEqual(['commit', 'gate']);
    expect(jobs.commit.permissions).toStrictEqual({
      contents: 'read',
      issues: 'write',
    });
  });

  it('the label and comment step lives in commit, runs only for a validated queued request', () => {
    const step = stepNamed(jobs.commit, 'Label and Comment Queued Request');

    expect(step.if).toContain("needs.process.outputs.queued == 'true'");
    expect(step.if).toContain("needs.process.result == 'success'");
    expect(step.if).toContain("steps.verify-name.outputs.valid == 'true'");
    expect(step.uses).toMatch(/^actions\/github-script@/u);
    // The package name reaches the script through env only.
    expect(step.env).toStrictEqual({
      PACKAGE_NAME: '${{ needs.process.outputs.package_name }}',
    });
    expect(step.with.script).not.toContain('${{');
    expect(step.with.script).toContain(MARKER);
  });

  it('the comment names the cause, the queue, and that no action is needed', () => {
    const { script } = stepNamed(
      jobs.commit,
      'Label and Comment Queued Request',
    ).with;

    expect(script).toContain('retiring token publishing');
    expect(script).toContain('brand-new package names');
    expect(script).toContain('queued');
    expect(script).toContain('namespace-wide trusted publishing');
    expect(script).toContain('No action is needed');
  });
});

describe('label and Comment Queued Request script', () => {
  const { script } = stepNamed(
    jobs.commit,
    'Label and Comment Queued Request',
  ).with;

  const run = async (existingComments, failures = {}) => {
    const calls = { addLabels: [], createComment: [] };
    const warnings = [];
    const listComments = () => {};
    const sandbox = {
      console: { log: () => {} },
      context: {
        issue: { number: 7 },
        repo: { owner: 'depup', repo: 'npm' },
      },
      core: { warning: (message) => warnings.push(message) },
      github: {
        paginate: async (method) => {
          expect(method).toBe(listComments);

          return existingComments;
        },
        rest: {
          issues: {
            addLabels: async (parameters) => {
              calls.addLabels.push(parameters);
              if (failures.label) {
                throw new Error('label denied');
              }
            },
            createComment: async (parameters) => {
              calls.createComment.push(parameters);
            },
            listComments,
          },
        },
      },
      process: { env: { PACKAGE_NAME: '@scope/some-pkg' } },
    };
    await vm.runInNewContext(`(async () => {\n${script}\n})()`, sandbox);
    return { calls, warnings };
  };

  it('labels the issue and posts one marked comment the first time', async () => {
    const { calls } = await run([]);

    expect(calls.addLabels).toStrictEqual([
      { issue_number: 7, labels: ['queued'], owner: 'depup', repo: 'npm' },
    ]);
    expect(calls.createComment).toHaveLength(1);
    expect(calls.createComment[0].issue_number).toBe(7);
    expect(calls.createComment[0].body).toContain(MARKER);
    expect(calls.createComment[0].body).toContain('`@scope/some-pkg`');
  });

  it('does not comment again when the workflow already left the marker', async () => {
    const { calls } = await run([
      { body: 'unrelated', user: { type: 'User' } },
      { body: `queued ${MARKER}`, user: { type: 'Bot' } },
    ]);

    expect(calls.createComment).toHaveLength(0);
    expect(calls.addLabels).toHaveLength(1);
  });

  it('ignores the marker when a person (not the bot) wrote it', async () => {
    const { calls } = await run([{ body: MARKER, user: { type: 'User' } }]);

    expect(calls.createComment).toHaveLength(1);
  });

  it('still comments when adding the label fails, with a warning', async () => {
    const { calls, warnings } = await run([], { label: true });

    expect(calls.createComment).toHaveLength(1);
    expect(warnings.join('\n')).toContain('label');
  });
});

describe('every workflow: a dead NPM_TOKEN is a warning, not a blocker', () => {
  const whoamiSteps = readdirSync(workflowsDirectory)
    .filter((name) => name.endsWith('.yml'))
    .toSorted()
    .flatMap((name) => {
      const parsed = yaml.load(
        readFileSync(path.join(workflowsDirectory, name), 'utf8'),
      );
      return Object.entries(parsed.jobs).flatMap(([jobName, job]) =>
        (job.steps ?? [])
          .filter((step) => (step.run ?? '').includes('npm whoami'))
          .map((step) => ({ job: `${name}:${jobName}`, step })),
      );
    });

  it('covers the three whoami steps', () => {
    expect(whoamiSteps.map(({ job }) => job)).toStrictEqual([
      'bump.yml:preflight',
      'cron.yml:preflight',
      'process-package-request.yml:publish',
    ]);
  });

  it.each(whoamiSteps.map(({ job, step }) => [job, step]))(
    '%s warns and never exits non-zero',
    (_job, step) => {
      expect(step.name).toContain('Verify npm auth');
      expect(step.run).toContain('::warning::');
      expect(step.run).toContain('expired');
      expect(step.run).toContain('trusted publishing');
      expect(step.run).toContain('new package names cannot be first-published');
      expect(step.run).not.toContain('::error::');
      expect(step.run).not.toMatch(/\bexit\b/u);
    },
  );
});
