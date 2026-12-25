# Not built

- 2026-12-13: bulk pre-registration of trusted-publisher configs for all packages. Reason: a
  config expires 2 days after creation unless it completes a publish. Reopen if npm lifts the
  expiry. See docs/decisions/2026-12-13-npm-trusted-publishing-oidc.md.
- 2026-12-13: per-package staged-publish approvals for new names after the token cutoff.
  Reason: a 2FA approval per new package. Reopen if npm ships batch approval.
- 2026-12-13: trusted publishers for bump.yml, depup.yml, depup-secure.yml and
  process-package-request.yml. Reason: unused configs expire; cron.yml publishes every update.
  Reopen if bump.yml should publish directly without the token.
- 2026-12-24: holding a dependency at its previous major when the newest one breaks the import
  (about 100 packages in the 2026-12-24 probe). Reason: outside the stuck-package fix; needs a
  per-package search for the offending dependency. Reopen when the factory health check is green
  and those packages matter. See docs/decisions/2026-12-24-smoke-test-blames-only-the-bump.md.
