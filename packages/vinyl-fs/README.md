# @depup/vinyl-fs

> [vinyl-fs](https://www.npmjs.com/package/vinyl-fs) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/vinyl-fs
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 4.0.2 | **DepUp version**: 4.0.2-depup.6 | **Updated**: 12/29/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| glob-stream | `^8.0.3` | `^8.0.4` |
| graceful-fs | `^4.2.11` | `^4.2.12` |
| streamx | `^2.14.0` | `^2.28.1` |

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| iconv-lite | ^0.6.3 | ^1.1.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/vinyl-fs&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [vinyl-fs](https://www.npmjs.com/package/vinyl-fs).