# @depup/elastic-apm-node

> [elastic-apm-node](https://www.npmjs.com/package/elastic-apm-node) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/elastic-apm-node
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 4.20.0 | **DepUp version**: 4.20.0-depup.5 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @opentelemetry/api | `^1.4.1` | `^1.10.0` |
| agentkeepalive | `^4.2.1` | `^4.6.0` |
| core-util-is | `^1.0.2` | `^1.0.3` |
| end-of-stream | `^1.4.4` | `^1.4.5` |
| error-stack-parser | `^2.0.6` | `^2.1.4` |
| fast-safe-stringify | `^2.0.7` | `^2.1.1` |
| module-details-from-path | `^1.0.3` | `^1.0.4` |
| require-in-the-middle | `^8.0.0` | `^8.0.1` |
| semver | `^7.5.4` | `^7.8.6` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @opentelemetry/core | ^2.8.0 | ^3.2.0 |
| @opentelemetry/sdk-metrics | ^2.8.0 | ^3.2.0 |
| basic-auth | ^2.0.1 | ^3.1.0 |
| cookie | ^0.7.1 | ^2.0.2 |
| escape-string-regexp | ^4.0.0 | ^5.0.0 |
| import-in-the-middle | ^2.0.6 | ^3.7.2 |
| lru-cache | 10.2.0 | ^11.6.6 |
| measured-reporting | ^1.51.1 | ^2.0.0 |
| pino | ^8.15.0 | ^10.4.0 |
| readable-stream | ^3.6.2 | ^4.8.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/elastic-apm-node&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [elastic-apm-node](https://www.npmjs.com/package/elastic-apm-node).