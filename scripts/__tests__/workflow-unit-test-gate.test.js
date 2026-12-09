/**
 * The push-to-main sync must not publish unless the unit tests pass for that
 * commit, and the unit-test workflow must be safe to require on every PR.
 */
import { readFileSync } from 'node:fs';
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
const load = (name) =>
  yaml.load(readFileSync(path.join(workflowsDirectory, name), 'utf8'));
// A status function in an `if:` lets a job run after a failed or skipped need.
const STATUS_FUNCTION = /\b(?:always|failure|cancelled|success)\s*\(/u;

describe('bump.yml unit-test gate', () => {
  const { jobs } = load('bump.yml');

  it('calls the Unit Tests workflow with a read-only token', () => {
    expect(jobs['unit-tests'].uses).toBe('./.github/workflows/test.yml');
    expect(jobs['unit-tests'].permissions).toStrictEqual({ contents: 'read' });
    expect(jobs['unit-tests'].secrets).toBeUndefined();
  });

  it('skips bot pushes with the same condition as preflight', () => {
    expect(jobs['unit-tests'].if).toBe(jobs.preflight.if);
  });

  it('makes preflight wait for a successful run, with no status function', () => {
    expect([jobs.preflight.needs].flat()).toContain('unit-tests');
    expect(jobs.preflight.if).not.toMatch(STATUS_FUNCTION);
  });

  it('keeps sync behind preflight and publish behind sync', () => {
    expect([jobs.sync.needs].flat()).toContain('preflight');
    expect(jobs.sync.if).not.toMatch(STATUS_FUNCTION);
    expect([jobs.publish.needs].flat()).toContain('sync');
    expect(jobs.publish.if).toContain("needs.sync.result == 'success'");
  });
});

describe('test.yml as a required check', () => {
  const document = load('test.yml');

  it('runs on every pull request and is callable', () => {
    expect(document.on.pull_request).not.toHaveProperty('paths');
    expect(document.on).toHaveProperty('workflow_call');
  });

  it('keeps the push trigger path-filtered so bot data commits skip it', () => {
    expect(document.on.push.paths).toContain('scripts/**');
  });

  it('keeps the job id and display names the required contexts rely on', () => {
    expect(document.jobs.test.name).toBe(
      'Unit Tests (Node ${{ matrix.node-version }})',
    );
    expect(document.jobs.test.strategy.matrix['node-version']).toEqual([
      '24',
      '26',
    ]);
  });

  it('keys concurrency on the calling workflow and cancels only PR runs', () => {
    expect(document.concurrency.group).toContain('${{ github.workflow }}');
    expect(document.concurrency.group).toContain('${{ github.ref }}');
    expect(document.concurrency['cancel-in-progress']).toBe(
      "${{ github.event_name == 'pull_request' }}",
    );
  });
});
