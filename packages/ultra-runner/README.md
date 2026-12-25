# @depup/ultra-runner

> [ultra-runner](https://www.npmjs.com/package/ultra-runner) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/ultra-runner
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 3.10.5 | **DepUp version**: 3.10.5-depup.9 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| fast-glob | `^3.2.5` | `^3.3.3` |
| json5 | `^2.2.0` | `^2.2.3` |
| shellwords-ts | `^3.0.0` | `^3.0.1` |
| tslib | `2.1.0` | `^2.9.1` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| chalk | ^4.1.0 | ^6.0.1 |
| cross-spawn | ^7.0.3 | ^8.0.0 |
| ignore | ^5.1.8 | ^7.0.18 |
| micro-memoize | ^4.0.9 | ^5.2.4 |
| npm-run-path | 4.0.1 | ^6.0.0 |
| ps-list | ^7.2.0 | ^9.0.0 |
| string-width | ^4.2.0 | ^9.0.0 |
| type-fest | ^0.21.2 | ^6.0.3 |
| wrap-ansi | ^7.0.0 | ^11.0.0 |
| yargs | ^16.2.0 | ^18.2.1 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/ultra-runner&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [ultra-runner](https://www.npmjs.com/package/ultra-runner).