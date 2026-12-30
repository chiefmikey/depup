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

- When the import fails, the test runs again with the original name linked to the
  package. If the verdict is then publishable, the published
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

The 12 left were blocked for reasons no held bump can fix. The last four were
limits of the test, removed in the next section:

- 7 ship a `.jar`, which the security gate refuses.
- `electron` downloads a release named after its own version, which `-depup.N`
  changes.
- `nx`, `ghost` and `@expo/cli` start their program when imported.
- `gatsby` fails our test install (`ERESOLVE`) and then lacks `react`.

## 2026-12-25: judge a package by how it behaves for its users

Harness 4 changes what the import test accepts. No rule names a package.

- **A server left running passes.** A package that imports and then keeps Node
  alive is ended with exit code 0 five seconds before the time limit
  (`@expo/cli`, `ghost`). One that ends by itself is judged by how it ended, so a
  crash after the import still fails.
- **The original name is tried whatever the error says.** `nx` reports a missing
  platform binary when it cannot find itself.
- **Upstream is compared as its users have it**, with its own name resolving.
  Printing the same and exiting with the same code is the same behavior. When
  both copies fail but differently, breaking bumps are held as if upstream had
  passed. `nx` prints its help and exits 1 either way, so its verdict is
  `not-importable`, but the published copy is known to act like upstream.
- **A missing required peer is installed.** npm installs required peers for a
  consumer, but not under `--legacy-peer-deps`, which our install falls back to.
  If the error names one, the required peers are added once and the import runs
  again (`gatsby`). If it then fails, the package is judged as before.
- **Dependencies carried as files are published.** `ghost` lists 30 as
  `file:components/*.tgz`, which its `files` field leaves out, so our tarball
  could not be installed. They are now added to `files`.

`ghost` does not crash after importing, as first thought: it was serving when our
time limit killed it. With every bump it does crash, because of `otplib`, and is
published with the breaking bumps held. `npm install ghost` fails for upstream
too (`ENOENT` on those files), and so it does for ours. Ghost-CLI unpacks the
tarball and installs inside it, and our staged copy boots that way.

Rejected: running the test with `--version` so that programs answer and exit. `nx`
answers before it loads its commands, so the fully bumped copy passes although
every real command crashes (`yargs.terminalWidth is not a function`).

Every step short of publishing ran in GitHub Actions (run 51784038040) for 326
packages: the 190 from the earlier probe and all 136 others whose verdict was
`not-importable`. The four packages now stage, so 8 of the 64 stay blocked: the 7
with a `.jar`, and `electron`. `next` and `react-spring` changed from
`not-importable` to `passed`. No package that passed before is blocked.

Limits:

- A package that imports and then hangs forever passes, as a server does.
- A crash later than about 25 seconds after the start is not seen.
- Peers of the added peers are not installed, so a package that names `react-dom`
  but not `react` can still lack `react`.

## 2026-12-30: a package that uses its own version keeps the original one

Harness 5. `electron` downloads the release named after the version in its
package.json, and `45.8.3-depup.0` was never released. The copies published
before the import test blocked them (up to 44.7.0) have the same fault, so they
cannot install Electron.

- When the import fails and the error names the version we gave the package, its
  own `require('./package')` calls (any relative path that leads to its
  package.json) get the original version put back, and the test runs again. Every
  other field stays ours. The retry that holds bumps starts from a fresh copy and
  does the same there.
- Nothing is changed in a package that passes, or whose error does not name our
  version. If the changed copy fails too, the package is judged as before.
- `changes.json` lists the changed files in `originalVersionIn`, and the
  published README names them.
- This does change upstream's code, which was rejected for self-imports. There a
  dependency on itself solved it without that. A version number has no such way
  out: npm needs each of our revisions to have its own.
- Rejected: publishing as `45.8.3`, which leaves no number for a second
  revision; `45.8.3+depup.0`, because npm ignores what follows the `+`.
- Only `require` is covered. A package that reads its version with an ESM import
  or `readFileSync` stays blocked, as before.

Every step short of publishing ran locally for `electron@45.8.3`. One line of
`install.js` changed, and a project that installs the resulting tarball downloads
Electron and prints `v45.8.3`.
