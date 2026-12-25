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

## 2026-12-25: publish without the bump that broke it

The health check is green, and 64 of 2,381 packages were still blocked, although
52 of them pass the import test as upstream ships them. When the bumped copy
fails and upstream passes, the package is now tested again and the first
attempt that passes is published:

1. with every breaking bump held at the range upstream declares;
2. with every bump held.

- A bump is breaking when the new version satisfies neither upstream's range nor
  `^` its version, so a 0.x minor counts and a range that already admits the new
  version does not. On the 64 packages the outcome was the same as counting
  majors only.
- There is no search for the one offending dependency. It would cost an install
  per dependency, and the callers kill a run at 300 seconds.
- A killed run is never recorded, so no new attempt starts once 40% of that time
  is used. The failure is recorded and a later run retries.
- What is published describes itself: `changes`, `depsUpdated` and the README
  table list only what was applied, and `held` lists each kept range with the
  bump that was tried. When nothing passes, the failed revision records the full
  bump.
- The sync check reads a held dependency as the version that was tried.
  Otherwise it would be outdated on every run and republish forever. When
  something newer than the tried version appears, the full bump is tried again.

## 2026-12-25: drop manifest fields that only stop our own npm commands

npm reads `devEngines` and `overrides` only in the project being worked on,
never in an installed package. In the published manifest they do nothing for a
consumer, but `npm pack` refused four packages that ask for pnpm
(`EBADDEVENGINES`) and one whose override contradicts its bumped dependency
(`EOVERRIDE`). Both fields are removed from the published manifest and hidden
from the test install, so the bumped and the upstream copy are tested as a
consumer gets them.
