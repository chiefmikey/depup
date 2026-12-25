# @depup/cacache

> [cacache](https://www.npmjs.com/package/cacache) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/cacache
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 21.0.2 | **DepUp version**: 21.0.2-depup.4 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| fs-minipass | `^3.0.0` | `^3.0.3` |
| lru-cache | `^11.1.0` | `^11.6.6` |
| minipass | `^7.0.3` | `^7.1.3` |
| p-map | `^7.0.2` | `^7.1.2` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| glob | ^14.0.3 | ^15.0.12 |
| minipass-flush | ^1.0.5 | ^2.0.1 |
| minipass-pipeline | ^1.2.4 | ^3.0.1 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/cacache&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [cacache](https://www.npmjs.com/package/cacache).