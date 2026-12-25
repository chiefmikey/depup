# @depup/viem

> [viem](https://www.npmjs.com/package/viem) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/viem
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 2.58.15 | **DepUp version**: 2.58.15-depup.5 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| abitype | `1.2.3` | `^1.3.0` |
| isows | `1.0.7` | `^1.0.8` |
| ws | `8.23.1` | `^8.23.4` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @noble/curves | 1.9.1 | ^2.5.2 |
| @noble/hashes | 1.8.0 | ^2.5.1 |
| @scure/bip32 | 1.7.0 | ^2.5.0 |
| @scure/bip39 | 1.6.0 | ^2.5.0 |
| ox | 0.16.9 | ^1.10.7 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/viem&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [viem](https://www.npmjs.com/package/viem).