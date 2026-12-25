# The smoke test blames a package only for what the bump broke

Date: 2026-12-24. Status: accepted.

## What went wrong

Since failed verification began blocking publishing (2026-10-09), 641 of 2,381
packages failed the import test on their latest version and stopped being
published. Cron runs stayed green, so nothing reported it.

One cause is confirmed (`@ai-sdk/google`): npm resolves devDependencies even
under `--omit=dev`, so a private workspace devDependency fails every install
attempt and the real dependencies never arrive.

A second class cannot pass at all: type declarations, platform binaries,
bin-only and browser-only packages are not importable by plain Node, upstream
or bumped.

## Decision

- The smoke-test install runs with devDependencies removed from the manifest,
  which is then restored byte for byte.
- When the bumped package fails to import, the untouched upstream tarball is
  tested the same way. If it installs and fails with the same error, the result
  is `not-importable` and the package publishes. Any other outcome is `failed`.
- Revisions record `harness`. Only verdicts from the current harness count
  toward the three-attempt cap, so changing the test retries what the old one
  rejected. Raise `SMOKE_HARNESS` whenever the verdict logic changes.

## Consequence

`not-importable` means "we did not break it", not "it works": such a package
gets no runtime verification beyond installing.
