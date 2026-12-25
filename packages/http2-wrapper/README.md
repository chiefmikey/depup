# @depup/http2-wrapper

> [http2-wrapper](https://www.npmjs.com/package/http2-wrapper) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/http2-wrapper
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 2.2.4 | **DepUp version**: 2.2.4-depup.5 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| resolve-alpn | `^1.2.0` | `^1.2.1` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| quick-lru | ^5.1.1 | ^8.0.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/http2-wrapper&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [http2-wrapper](https://www.npmjs.com/package/http2-wrapper).