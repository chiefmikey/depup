# Not built

- 2026-12-13: bulk pre-registration of trusted-publisher configs for all packages. Reason: a
  config expires 2 days after creation unless it completes a publish. Reopen if npm lifts the
  expiry. See docs/decisions/2026-12-13-npm-trusted-publishing-oidc.md.
- 2026-12-13: per-package staged-publish approvals for new names after the token cutoff.
  Reason: a 2FA approval per new package. Reopen if npm ships batch approval.
- 2026-12-13: trusted publishers for bump.yml, depup.yml, depup-secure.yml and
  process-package-request.yml. Reason: unused configs expire; cron.yml publishes every update.
  Reopen if bump.yml should publish directly without the token.
- 2026-12-24: searching for the one dependency whose bump breaks a package, to hold only that
  one. Reason: an install per dependency, inside a run that is killed at 300 seconds. Built
  instead on 2026-12-25: hold every breaking bump, then every bump. Reopen if packages end up
  with many bumps held for the sake of one. See
  docs/decisions/2026-12-24-smoke-test-blames-only-the-bump.md.
