# npm trusted publishing (OIDC) for updates; new names queued after the cutoff

Date: 2026-12-13. Status: accepted, shipped in PR 1363, proven in CI the same day.

## Context

npm is retiring direct `npm publish` by bypass-2FA tokens (Phase 2, announced for
January 2027, undated). Until then the token can still first-publish brand-new `@depup/*`
names; after it, only `npm stage publish` (maintainer 2FA) works for tokens.
Trusted publishing (GitHub OIDC) needs the package to exist first and one 2FA-gated
`npm trust` config per package and per calling workflow file.

## Decision

- Publish jobs try OIDC first (`id-token: write`, no token in the env or npmrc) and fall
  back to NPM_TOKEN only while `tokenPublishAllowed()` (`scripts/publish-policy.mjs`,
  cutoff 2026-12-31, env override `DEPUP_TOKEN_PUBLISH_UNTIL`). Results record
  `auth: oidc|token`; the summary line carries `oidc=N token=N`.
- Provenance is off on the OIDC attempt (`DEPUP_PROVENANCE=auto` turns it on): published
  manifests keep the original package's `repository.url`, which provenance would reject.
  Proven: the 2026-12-13 sync published 10 packages, `oidc=10 token=0`.
  Since 2026-12-30 `bugs` points at this repo's issues (issue 1243: reports about our bumps
  went to the original authors); `author`, `license` and `repository` stay the original's.
- Trust configs are created just in time by `scripts/trust-arm.mjs`, run on mikmac
  (npm session in `~/.depup-npm`) before each cron tick, for the
  packages that tick will publish (at most 400 per run). A config must complete its first publish
  within 2 days or it expires, so bulk pre-registration of all ~2,374 packages is not
  viable. One TOTP covers many `npm trust` calls; an armed entry validates only when
  the registry shows a version uploaded by a trusted publisher since arming
  (`_npmUser.trustedPublisher`); unvalidated arms past 44 h are revoked and re-armed.
- Only `cron.yml` is armed. `bump.yml`, `depup.yml`, `depup-secure.yml` and
  `process-package-request.yml` stay token-only after January (known limitation; npm
  validates the calling workflow file name, one config per file). `bump.yml` runs on
  every push, so past the cutoff its `route` job skips the sync and `cron.yml` takes the
  packages at its next tick.
- After the cutoff, brand-new names are queued, not published: discovery skips
  never-published names (`queued=N`), package requests get a `queued` label and one
  marker comment and stay open. The queue is the existing lists plus open issues.
  A model-free watch (hey timer, `depup-npm-namespace-oidc.py`) wakes the project when
  npm ships namespace-wide `@scope/*` OIDC, then intake is re-enabled.
- Token preflight (`npm whoami`) warns instead of aborting: OIDC covers existing packages.
- Armer login (2026-12-24): npm login sessions expire after about 12 hours, and the manual
  browser re-login depended on a thread wake that never ran, so arming stopped with E401.
  `scripts/npm-session.mjs` now checks the session before arming and, when npm rejects it,
  logs in through the registry API with the vault password and TOTP. No browser, no person.
- Operating lessons (2026-12-17): The armer skips packages whose latest
  version already failed 3 revisions with none published (arming them only burns a
  registration), and the watch is red only when nothing validated in 72 h while arms
  expired unused. A package shipping its own `Readme.md` used to fail staging with a
  case-insensitive duplicate of the generated `README.md` (fixed: the generated file
  replaces any case variant).

- Armer records (2026-12-25): validating from integrity.json counted token publishes
  (`bump.yml`, the fallback) as proof, so 43 of 175 "validated" packages had never used
  their registration and would never have been re-armed. The same run had written off 17
  packages as missing that had since had their first publish. Both are now read from the
  registry: old ledgers are re-checked once, `missing` is re-checked every run.
- Rate limits (2026-12-25): npm refuses bursts of `npm trust` calls. A refused package is
  `deferred` to the next run (doubling back-off; 3 in a row ends the run) and the run is
  red only on a real failure or when nothing at all was armed.
- Cap and timing (2026-12-25): the first large tick after arming resumed published 38
  through OIDC and 199 with the token. Arming began 30 minutes ahead and was still
  running when publishing started (38), and a cap of 150 that also counted waiting
  registrations cut off the end of the alphabet (the rest). The cap now bounds only one
  run's new registrations, and each tick gets two arm runs: the bulk 3 hours ahead and a
  top-up 30 minutes ahead for versions released in between. A version released after the
  top-up cannot be armed in time: past the cutoff it fails once and publishes next tick.

## Revisit when

GitHub dates Phase 2 (move the cutoff), npm ships namespace-wide OIDC (enable it and
drop the queue), or batch approval of staged publishes ships (alternative for new names).

## Rejected

- Bulk pre-registering every package: configs expire after 2 days unused.
- Staged publish with per-package 2FA approval for new names: a human on every new package.
- Arming bump.yml/depup.yml too: configs would expire unused; revisit if bump.yml dispatches cron.yml.
