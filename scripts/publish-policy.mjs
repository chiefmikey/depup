/**
 * When the long-lived npm token may still publish.
 *
 * Existing packages publish through npm Trusted Publishing (GitHub OIDC, no
 * token). The NPM_TOKEN path stays for the first publish of a brand-new package
 * name, and as a temporary fallback for an existing package whose trust config
 * is not set up yet -- the fallback only until this cutoff.
 *
 * No imports: it is loaded by the dependency-free publish jobs.
 */
export const TOKEN_PUBLISH_UNTIL = '2026-12-31T23:59:59Z';

const OVERRIDE_VARIABLE = 'DEPUP_TOKEN_PUBLISH_UNTIL';

// The cutoff in force: the environment override when it is a valid ISO date,
// otherwise the built-in default (a typo must not silently remove the cutoff).
function cutoffTime(environment) {
  const override = environment?.[OVERRIDE_VARIABLE];
  if (typeof override === 'string' && override.trim() !== '') {
    const parsed = Date.parse(override.trim());
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return Date.parse(TOKEN_PUBLISH_UNTIL);
}

/**
 * True while the token may still publish (inclusive of the cutoff instant).
 *
 * @param {Date} [now] defaults to the current time
 * @param {object} [environment] defaults to process.env; may set
 *   DEPUP_TOKEN_PUBLISH_UNTIL (ISO string)
 */
export function tokenPublishAllowed(
  now = new Date(),
  environment = process.env,
) {
  return now.getTime() <= cutoffTime(environment);
}
