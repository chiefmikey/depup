# @depup/sentry-react

> [sentry-react](https://www.npmjs.com/package/sentry-react) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/sentry-react
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 2.1.3 | **DepUp version**: 2.1.3-depup.84 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| use-shallow-memo | `^1.1.0` | `^1.1.1` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @sentry/browser | ^8.51.0 | ^11.29.0 |
| @sentry/core | ^8.51.0 | ^11.29.0 |
| @sentry/react | ^8.51.0 | ^11.29.0 |
| @sentry/types | ^8.51.0 | ^10.75.2 |
| fmrs | ^2.0.3 | ^3.0.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/sentry-react&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [sentry-react](https://www.npmjs.com/package/sentry-react).