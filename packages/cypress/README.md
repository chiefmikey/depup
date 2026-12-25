# @depup/cypress

> [cypress](https://www.npmjs.com/package/cypress) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/cypress
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 16.7.0 | **DepUp version**: 16.7.0-depup.4 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @cypress/request | `^4.0.0` | `^4.0.1` |
| @types/sizzle | `^2.3.2` | `^2.3.10` |
| @types/tmp | `^0.2.3` | `^0.2.6` |
| ci-info | `^4.1.0` | `^4.5.0` |
| cli-table3 | `0.6.1` | `^0.6.5` |
| common-tags | `^1.8.0` | `^1.8.2` |
| debug | `^4.3.4` | `^4.4.3` |
| eventemitter2 | `6.4.7` | `^6.4.9` |
| lodash | `^4.17.23` | `^4.18.1` |
| tmp | `~0.2.4` | `^0.2.7` |
| yauzl | `^3.3.1` | `^3.4.0` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @types/sinonjs__fake-timers | 8.1.1 | ^15.0.1 |
| buffer | ^5.7.1 | ^6.0.3 |
| chalk | ^4.1.0 | ^6.0.1 |
| chrome-remote-interface | 0.33.3 | ^0.34.0 |
| commander | ^6.2.1 | ^15.1.0 |
| execa | 4.1.0 | ^10.2.1 |
| fs-extra | ^9.1.0 | ^11.4.1 |
| is-installed-globally | ~0.4.0 | ^1.0.1 |
| listr2 | ^9.0.5 | ^12.1.0 |
| log-symbols | ^4.0.0 | ^7.0.1 |
| pretty-bytes | ^5.6.0 | ^7.2.0 |
| proxy-from-env | 1.0.0 | ^2.1.0 |
| supports-color | ^8.1.1 | ^11.0.0 |
| systeminformation | ^5.33.16 | ^6.4.0 |
| untildify | ^4.0.0 | ^6.0.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/cypress&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [cypress](https://www.npmjs.com/package/cypress).