/**
 * The cutoff after which the long-lived npm token may no longer publish.
 */
import { describe, expect, it } from '@jest/globals';

import {
  TOKEN_PUBLISH_UNTIL,
  tokenPublishAllowed,
} from '../publish-policy.mjs';

describe('tokenPublishAllowed', () => {
  it('defaults the cutoff to the end of 2026', () => {
    expect(TOKEN_PUBLISH_UNTIL).toBe('2026-12-31T23:59:59Z');
  });

  it('allows the token before the cutoff and at the cutoff instant', () => {
    expect(tokenPublishAllowed(new Date('2026-06-01T00:00:00Z'), {})).toBe(
      true,
    );
    expect(tokenPublishAllowed(new Date('2026-12-31T23:59:59Z'), {})).toBe(
      true,
    );
  });

  it('refuses the token after the cutoff', () => {
    expect(tokenPublishAllowed(new Date('2027-01-01T00:00:00Z'), {})).toBe(
      false,
    );
    expect(tokenPublishAllowed(new Date('2030-01-01T00:00:00Z'), {})).toBe(
      false,
    );
  });

  it('takes an ISO override from the environment argument', () => {
    const environment = { DEPUP_TOKEN_PUBLISH_UNTIL: '2026-03-01T00:00:00Z' };

    expect(
      tokenPublishAllowed(new Date('2026-02-28T00:00:00Z'), environment),
    ).toBe(true);
    expect(
      tokenPublishAllowed(new Date('2026-03-02T00:00:00Z'), environment),
    ).toBe(false);
    // A later override extends the window past the default.
    expect(
      tokenPublishAllowed(new Date('2027-02-01T00:00:00Z'), {
        DEPUP_TOKEN_PUBLISH_UNTIL: '2027-06-01T00:00:00Z',
      }),
    ).toBe(true);
  });

  it('ignores an empty or unparseable override instead of dropping the cutoff', () => {
    for (const value of ['', '   ', 'not a date', undefined]) {
      const environment = { DEPUP_TOKEN_PUBLISH_UNTIL: value };

      expect(
        tokenPublishAllowed(new Date('2026-06-01T00:00:00Z'), environment),
      ).toBe(true);
      expect(
        tokenPublishAllowed(new Date('2027-06-01T00:00:00Z'), environment),
      ).toBe(false);
    }
  });

  it('reads process.env and the current time by default', () => {
    expect(typeof tokenPublishAllowed()).toBe('boolean');
  });
});
