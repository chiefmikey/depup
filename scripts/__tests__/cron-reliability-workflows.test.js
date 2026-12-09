/**
 * Static checks for the cron / package-request reliability fixes: commit steps
 * survive script failure, retries are 10 attempts with jitter, shard summaries
 * annotate chronic failures, and the alert path costs nothing on green runs.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from '@jest/globals';
import yaml from 'js-yaml';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const readWorkflow = (name) =>
  readFileSync(path.join(repoRoot, '.github', 'workflows', name), 'utf8');

const cronText = readWorkflow('cron.yml');
const requestText = readWorkflow('process-package-request.yml');
const cron = yaml.load(cronText);
const request = yaml.load(requestText);

const stepNamed = (job, namePart) => {
  const step = job.steps.find((s) => s.name?.includes(namePart));
  if (!step) {
    throw new Error(`No step matching "${namePart}"`);
  }
  return step;
};

const commitStepOf = (job) =>
  job.steps.find((s) => (s.name ?? '').startsWith('Commit and Push'));

describe('cron.yml build, publish and commit steps', () => {
  const cases = [
    ['discover', 'Discover Packages'],
    ['sync', 'Sync Packages'],
  ];

  for (const [jobName, scriptStepName] of cases) {
    it(`${jobName}: script step has an id and the hand-over steps run on its failure`, () => {
      const job = cron.jobs[jobName];
      const script = stepNamed(job, scriptStepName);

      expect(script.id).toBeTruthy();

      for (const name of [
        'Collect Package Data',
        'Upload Staged Packages',
        'Upload Package Data',
      ]) {
        const step = stepNamed(job, name);

        expect(step.if).toContain('!cancelled()');
        expect(step.if).toContain(`steps.${script.id}.outcome == 'success'`);
        expect(step.if).toContain(`steps.${script.id}.outcome == 'failure'`);
      }
    });

    it(`${jobName}: script step has a step timeout below the job timeout`, () => {
      const job = cron.jobs[jobName];
      const script = stepNamed(job, scriptStepName);

      expect(script['timeout-minutes']).toBe(jobName === 'discover' ? 75 : 105);
      expect(script['timeout-minutes']).toBeLessThan(job['timeout-minutes']);
    });

    it(`${jobName}: cleans orphan revisions only when the script step failed, before collecting`, () => {
      const job = cron.jobs[jobName];
      const script = stepNamed(job, scriptStepName);
      const { run } = stepNamed(job, 'Collect Package Data');

      expect(run).toContain('node scripts/heal.mjs clean-orphan-revisions');
      expect(run).toContain(
        `if [ "\${{ steps.${script.id}.outcome }}" = "failure" ]; then`,
      );
      expect(run).toMatch(/clean-orphan-revisions \|\| echo "::warning::/u);
      expect(run.indexOf('clean-orphan-revisions')).toBeLessThan(
        run.indexOf('collect-data'),
      );
    });

    it(`${jobName}: publish and commit still run after a failed build step`, () => {
      for (const suffix of ['publish', 'commit']) {
        const job = cron.jobs[`${jobName}-${suffix}`];

        expect(job.if).toContain('!cancelled()');
        expect(job.if).toContain(`needs.${jobName}.result != 'skipped'`);
        expect(job.needs).toContain(jobName);
      }
    });

    it(`${jobName}: the commit job uploads a recovery patch only when the commit step failed`, () => {
      const job = cron.jobs[`${jobName}-commit`];
      const commit = commitStepOf(job);
      const upload = stepNamed(job, 'Upload Unpushed');

      expect(upload.uses).toMatch(/^actions\/upload-artifact@[\da-f]{40}/u);
      expect(upload.if).toContain('failure()');
      expect(upload.if).toContain(`steps.${commit.id}.outcome == 'failure'`);
      expect(commit.run).toContain('git format-patch origin/main --stdout');
    });
  }

  for (const jobName of ['discover-commit', 'sync-commit', 'heal']) {
    it(`${jobName}: 10 attempts with jitter, error on exhaustion, no sleep after the last attempt`, () => {
      const { run } = commitStepOf(cron.jobs[jobName]);

      expect(run).toContain('for attempt in 1 2 3 4 5 6 7 8 9 10; do');
      expect(run).not.toMatch(/\{1\.\.5\}|1 2 3 4 5; do|1 2 3; do/u);
      expect(run).toContain('sleep $((RANDOM % 10 + attempt * 3))');
      expect(run).not.toContain('sleep $((attempt * 2))');
      expect(run).toMatch(/::error::.*NOT committed to git/u);

      if (jobName !== 'heal') {
        expect(run).toContain('published to npm');
      }

      // A transient fetch failure counts as a failed attempt instead of killing the step.
      expect(run).toContain('if ! git fetch origin main; then');
      expect(run).toContain('give_up "Fetch"');
      expect(run).not.toMatch(/^\s*git fetch origin main$/mu);

      if (jobName !== 'heal') {
        // An emptied-then-skipped commit means the data is already upstream: succeed.
        expect(run).toContain('if git rebase --skip 2>/dev/null; then');
        expect(run).toContain('Data already upstream');
      }

      // The final-attempt exit precedes the sleep, so no sleep after the last failure.
      expect(run.indexOf('give_up "Push"')).toBeLessThan(
        run.lastIndexOf('sleep $((RANDOM'),
      );
    });
  }
});

describe('cron.yml shard summary', () => {
  for (const jobName of ['discover', 'sync']) {
    it(`${jobName}: emits warning, error and a failed highlight`, () => {
      const step = stepNamed(cron.jobs[jobName], 'Shard Summary');

      expect(step.if).toBe('always()');
      expect(step.run).toContain('::warning::');
      expect(step.run).toContain('::error::');
      expect(step.run).toContain('**FAILED**');
      expect(step.run).toContain('DEPUP_SUMMARY');
    });
  }

  const runSummary = (jobName, logContent) => {
    const step = stepNamed(cron.jobs[jobName], 'Shard Summary');
    const dir = mkdtempSync(path.join(tmpdir(), 'cron-summary-'));
    try {
      const log = path.join(dir, 'run.log');
      const summaryFile = path.join(dir, 'summary.md');
      writeFileSync(summaryFile, '');
      if (logContent !== null) {
        writeFileSync(log, logContent);
      }
      const result = spawnSync('bash', ['-e', '-c', step.run], {
        encoding: 'utf8',
        env: {
          ...process.env,
          ...step.env,
          GITHUB_STEP_SUMMARY: summaryFile,
          LOG_FILE: log,
          SHARD: '2',
        },
      });
      return {
        status: result.status,
        stdout: result.stdout,
        summary: readFileSync(summaryFile, 'utf8'),
      };
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  };

  for (const jobName of ['discover', 'sync']) {
    it(`${jobName}: warns with counts when failed>0`, () => {
      const out = runSummary(
        jobName,
        'noise\nDEPUP_SUMMARY processed=4 failed=5 skipped=0\n',
      );

      expect(out.status).toBe(0);
      expect(out.stdout).toMatch(
        /::warning::.*shard 2: 5 package\(s\) failed/u,
      );
      expect(out.stdout).toContain('processed=4 failed=5 skipped=0');
      expect(out.stdout).not.toContain('::error::');
      expect(out.summary).toContain('**FAILED**');
    });

    it(`${jobName}: silent on failed=0 and tolerates extra keys`, () => {
      const out = runSummary(
        jobName,
        'DEPUP_SUMMARY processed=9 failed=0 skipped=1 checkfailed=3\n',
      );

      expect(out.status).toBe(0);
      expect(out.stdout).not.toMatch(/package\(s\) failed/u);
      expect(out.stdout).not.toContain('::error::');
      expect(out.summary).toContain('checkfailed=3');
    });

    it(`${jobName}: warns on checkfailed>0 and fetchfailed>0`, () => {
      const out = runSummary(
        jobName,
        'DEPUP_SUMMARY processed=9 failed=0 checkfailed=3 fetchfailed=2\n',
      );

      expect(out.status).toBe(0);
      expect(out.stdout).toMatch(/::warning::.*shard 2: checkfailed=3/u);
      expect(out.stdout).toMatch(/::warning::.*shard 2: fetchfailed=2/u);
      expect(out.stdout).not.toMatch(/package\(s\) failed/u);
      expect(out.summary).toContain('checkfailed**: 3');
      expect(out.summary).toContain('fetchfailed**: 2');
    });

    it(`${jobName}: silent when checkfailed=0 and fetchfailed=0`, () => {
      const out = runSummary(
        jobName,
        'DEPUP_SUMMARY processed=9 failed=0 checkfailed=0 fetchfailed=0\n',
      );

      expect(out.status).toBe(0);
      expect(out.stdout).not.toContain('::warning::');
      expect(out.stdout).not.toContain('::error::');
    });

    it(`${jobName}: extra keys do not confuse failed parsing`, () => {
      const out = runSummary(
        jobName,
        'DEPUP_SUMMARY processed=1 checkfailed=7 failed=2 skipped=0\n',
      );

      expect(out.stdout).toMatch(/::warning::.*2 package\(s\) failed/u);
    });

    it(`${jobName}: errors when there is no summary line (or no log)`, () => {
      const noLine = runSummary(jobName, 'script crashed\n');

      expect(noLine.status).toBe(0);
      expect(noLine.stdout).toContain('::error::');
      expect(noLine.stdout).toContain('no DEPUP_SUMMARY line found');

      const noLog = runSummary(jobName, null);

      expect(noLog.stdout).toContain('::error::');
    });
  }
});

describe('cron.yml alert and recovery', () => {
  const { alert, heal } = cron.jobs;

  it('alert runs only when a prior job failed, with minimal permissions and no checkout', () => {
    expect(alert.if).toContain('always()');

    for (const job of ['discover', 'sync', 'heal']) {
      expect(alert.if).toContain(`needs.${job}.result == 'failure'`);
    }

    expect(alert.needs).toEqual(
      expect.arrayContaining(['discover', 'sync', 'heal']),
    );
    expect(alert.permissions).toEqual({ actions: 'read', issues: 'write' });
    expect(alert.steps.some((s) => s.uses?.includes('actions/checkout'))).toBe(
      false,
    );

    const run = alert.steps.map((s) => s.run ?? '').join('\n');

    expect(run).toContain(
      'gh run list --workflow cron.yml --status completed --limit 5',
    );
    expect(run).toContain('select(.conclusion != "cancelled")');
    expect(run).toContain('Cron: repeated shard failures');
    expect(run).toContain('cron-failure');
    expect(alert.steps[0].env.GH_TOKEN).toBe('${{ github.token }}');
  });

  it('alert opens a discover-specific issue immediately, outside the previous-run gate', () => {
    const run = alert.steps.map((s) => s.run ?? '').join('\n');
    const discoverBlock = run.indexOf('if [ "$DISCOVER_RESULT" = "failure" ]');
    const gate = run.indexOf('previous=$(gh run list');

    expect(discoverBlock).toBeGreaterThan(-1);
    expect(discoverBlock).toBeLessThan(gate);
    expect(run).toContain('Cron: discover failures');
    expect(run).toContain('--label cron-failure --label cron-discover-failure');
    expect(run).toContain('ensure_label cron-failure');
    expect(run).toContain('ensure_label cron-discover-failure');
    // Generic issue lookup must exclude the discover-labeled issue.
    expect(run).toContain('index("cron-discover-failure") | not');
  });

  it('alert comments at most once per UTC day using a stable marker', () => {
    const run = alert.steps.map((s) => s.run ?? '').join('\n');

    expect(run).toContain('marker="<!-- depup-cron-alert -->"');
    expect(run).toContain('date -u +%F');
    expect(run).toContain('gh issue view "$1" --json comments');
    expect(run).toContain(String.raw`startswith(\"$today\")`);
    expect(run).not.toMatch(/gh issue comment "\$existing"/u);
  });

  it('heal closes the discover issue only when discover succeeded', () => {
    const close = stepNamed(heal, 'Close Resolved');

    // The discover chain's verdict: success only when build, publish and
    // commit all succeeded, skipped when discover did not run.
    for (const job of ['discover', 'discover-publish', 'discover-commit']) {
      expect(close.env.DISCOVER_RESULT).toContain(`needs.${job}.result`);
    }

    expect(close.env.DISCOVER_RESULT).toContain("'success'");
    expect(close.env.DISCOVER_RESULT).toContain("'skipped'");
    expect(close.run).toContain('if [ "$DISCOVER_RESULT" = "success" ]; then');
    expect(close.run).toContain('cron-discover-failure');
    expect(
      close.run.indexOf('index("cron-discover-failure") | not'),
    ).toBeLessThan(close.run.indexOf('if [ "$DISCOVER_RESULT" = "success" ]'));
  });

  it('heal needs sync and discover, keeps the !cancelled() semantic, and can close issues', () => {
    expect(heal.needs).toEqual(expect.arrayContaining(['discover', 'sync']));
    expect(heal.if).toContain('!cancelled()');
    // Heal pushes with the deploy key, so the token needs no contents write.
    expect(heal.permissions).toEqual({ contents: 'read', issues: 'write' });

    const close = stepNamed(heal, 'Close Resolved');

    expect(close.if).toContain("needs.sync.result == 'success'");
    expect(close.run).toContain('gh issue close');
    expect(close.run).toContain('::notice::');
    expect(heal.steps.at(-1)).toBe(close);
  });

  it('alert and resolve steps never reference the package-request label', () => {
    const text = JSON.stringify([alert, stepNamed(heal, 'Close Resolved')]);

    expect(text).not.toContain('package-request');
    expect(text).not.toContain('automated');
  });

  it('the cron-failure label cannot trigger process-package-request', () => {
    expect(request.on.issues.types).toEqual(['labeled']);
    expect(request.jobs.gate.if).toContain(
      "github.event.label.name == 'package-request'",
    );
    expect(request.jobs.process.if).toContain(
      "needs.gate.outputs.allowed == 'true'",
    );
    expect(request.jobs.commit.if).toContain(
      "needs.gate.outputs.allowed == 'true'",
    );
  });

  it('green runs pay no extra cost: alert is failure-gated, the rest is the build/publish/commit chain', () => {
    expect(Object.keys(cron.jobs).toSorted()).toEqual([
      'alert',
      'discover',
      'discover-commit',
      'discover-publish',
      'heal',
      'preflight',
      'sync',
      'sync-commit',
      'sync-publish',
    ]);
    expect(cron.jobs.alert.if).toContain('always()');
  });

  it('alert counts a failure anywhere in a chain, and a failed preflight, against it', () => {
    const { env } = alert.steps[0];

    for (const job of ['discover-publish', 'discover-commit']) {
      expect(alert.if).toContain(`needs.${job}.result == 'failure'`);
      expect(env.DISCOVER_RESULT).toContain(`needs.${job}.result`);
    }

    for (const job of ['sync-publish', 'sync-commit', 'preflight']) {
      expect(alert.if).toContain(`needs.${job}.result == 'failure'`);
      expect(env.SYNC_RESULT).toContain(`needs.${job}.result`);
    }
  });
});

describe('process-package-request.yml retries', () => {
  const commitJob = request.jobs.commit;

  it('commit step: 10 attempts, jitter, error on exhaustion, no sleep after the last attempt', () => {
    const { run } = stepNamed(commitJob, 'Commit and Push');

    expect(run).toContain('for attempt in 1 2 3 4 5 6 7 8 9 10; do');
    expect(run).toMatch(
      /::error::Push failed after 10 attempts.*IS published to npm but is NOT committed/u,
    );
    expect(run).not.toContain('next cron cycle');
    expect(run).toContain('up to a week');
    expect(run.indexOf('"$attempt" -eq 10')).toBeLessThan(
      run.indexOf('sleep $((RANDOM % 10 + attempt * 3))'),
    );
  });

  it('queue step: runs after a commit failure and errors on exhaustion', () => {
    const queue = stepNamed(commitJob, 'Queue for Retry');

    expect(queue.if).toContain('always()');
    expect(queue.if).toContain('failure()');
    expect(queue.run).toMatch(/::error::Queue push failed after 10 attempts/u);
    expect(queue.run.indexOf('"$attempt" -eq 10')).toBeLessThan(
      queue.run.indexOf('sleep $((RANDOM % 10 + attempt * 3))'),
    );
  });
});

describe('workflow syntax', () => {
  it('actionlint passes when installed', () => {
    const probe = spawnSync('actionlint', ['-version'], { encoding: 'utf8' });
    if (probe.error) {
      // CI installs a pinned actionlint (test.yml); a missing binary there
      // must fail loudly instead of silently skipping the guard.
      if (process.env.CI === 'true') {
        throw new Error('actionlint is not installed but CI=true');
      }
      console.warn('actionlint not installed; skipping');
      return;
    }
    // cron.yml is fully clean including shellcheck. process-package-request.yml has
    // pre-existing info-level shellcheck notes (unquoted vars) outside this change,
    // so shellcheck is disabled for it; structure and expressions are still linted.
    const cronResult = spawnSync('actionlint', ['.github/workflows/cron.yml'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    expect(cronResult.stdout + cronResult.stderr).toBe('');
    expect(cronResult.status).toBe(0);

    const requestResult = spawnSync(
      'actionlint',
      ['-shellcheck=', '.github/workflows/process-package-request.yml'],
      { cwd: repoRoot, encoding: 'utf8' },
    );

    expect(requestResult.stdout + requestResult.stderr).toBe('');
    expect(requestResult.status).toBe(0);
  });
});
