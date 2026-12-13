# Not built

- 2026-12-13: bulk pre-registration of trusted-publisher configs for all packages. Reason: a
  config expires 2 days after creation unless it completes a publish. Reopen if npm lifts the
  expiry. See docs/decisions/2026-12-13-npm-trusted-publishing-oidc.md.
- 2026-12-13: per-package staged-publish approvals for new names after the token cutoff.
  Reason: a 2FA approval per new package. Reopen if npm ships batch approval.
- 2026-12-13: trusted publishers for bump.yml, depup.yml, depup-secure.yml and
  process-package-request.yml. Reason: unused configs expire; cron.yml publishes every update.
  Reopen if bump.yml should publish directly without the token.
