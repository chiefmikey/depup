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

## 2026-12-25: a renamed package that imports itself depends on itself

Seventeen of the blocked packages were not broken by a bump at all. Their code
imports their own original name (`import 'vite'` inside vite). Node resolves
that through the package's `exports`, but only while package.json carries that
name, so publishing as `@depup/vite` breaks it for everyone who installs it.

- When the import error names the package itself, the test runs again with that
  name linked to the package. If the verdict is then publishable, the published
  manifest gets `"vite": "npm:@depup/vite@<this version>"`.
- Under npm the consumer gets a second copy, which the self-imports load.
- pnpm drops a dependency that resolves to the package itself, so these packages
  still do not import under pnpm. That is no worse than without the alias. Yarn
  is untested.
- Rejected: depending on the upstream package, because it runs the code we meant
  to update; rewriting the imports, because it changes upstream's code.
- Only a self-import the import test reaches is found. One in a subpath that the
  test does not load is not.

## 2026-12-25: what a probe of the real pipeline showed

Every step short of publishing ran in GitHub Actions (run 51774545106) for the
64 blocked packages. 52 are now publishable: 31 with the breaking bumps held, 17
with the self-dependency, 4 without `devEngines`. Holding every bump rescued
none beyond those; it stays as the last step because it only costs time when the
first fails. All 126 other packages in the probe still stage.

Eleven of the 64 had not failed the import test. The security gate (7) or
`npm pack` (4) had stopped them.

The 12 left are blocked for reasons no held bump can fix:

- 7 ship a `.jar`, which the security gate refuses.
- `electron` downloads a release named after its own version, which `-depup.N`
  changes.
- `nx`, `ghost` and `@expo/cli` start their program when imported. Upstream
  fails our test too, but with a different error.
- `gatsby` fails our test install (`ERESOLVE`) and then lacks `react`. A consumer
  who installs it with `react` can import it, so this is a limit of the test.
