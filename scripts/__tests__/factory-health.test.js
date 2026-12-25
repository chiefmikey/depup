import { describe, expect, it } from '@jest/globals';

import { blockedPackages, judge } from '../factory-health.mjs';
import { SMOKE_HARNESS } from '../utilities.mjs';

const revision = (status, extra = {}) => ({
  harness: SMOKE_HARNESS,
  smokeTest: status === 'failed' ? 'failed' : 'passed',
  status,
  ...extra,
});
const entry = (name, versions) => ({ integrityData: versions, name });

const catalogue = [
  entry('fine', { '1.0.0': { 0: revision('published') } }),
  entry('broken', {
    '1.0.0': { 0: revision('published') },
    '2.0.0': { 0: revision('failed') },
  }),
  entry('recovered', {
    '2.0.0': { 0: revision('failed'), 1: revision('published') },
  }),
  entry('old-verdict', {
    '2.0.0': { 0: revision('failed', { harness: undefined }) },
  }),
  entry('no-data'),
];

describe('factory health', () => {
  it('counts only packages whose latest version failed and never published', () => {
    expect(blockedPackages(catalogue)).toStrictEqual(['broken']);
  });

  it('is red above the limit and names what is blocked', () => {
    const red = judge(catalogue, 0.1);

    expect(red.healthy).toBe(false);
    expect(red.line).toContain('1 of 5');
    expect(red.line).toContain('broken');
    expect(judge(catalogue, 0.2).healthy).toBe(true);
  });

  it('is red when the catalogue reads as empty', () => {
    expect(judge([]).healthy).toBe(false);
  });
});
