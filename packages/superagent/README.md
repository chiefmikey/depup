# @depup/superagent

> [superagent](https://www.npmjs.com/package/superagent) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/superagent
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 10.4.2 | **DepUp version**: 10.4.2-depup.5 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| debug | `^4.3.7` | `^4.4.3` |
| form-data | `^4.0.6` | `^4.0.7` |
| qs | `^6.17.1` | `^6.17.2` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| component-emitter | ^1.3.1 | ^2.0.0 |
| methods | ^1.1.2 | ^2.0.0 |
| mime | 2.6.0 | ^4.1.2 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/superagent&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [superagent](https://www.npmjs.com/package/superagent).