# @depup/chai-http

> [chai-http](https://www.npmjs.com/package/chai-http) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/chai-http
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 5.2.1 | **DepUp version**: 5.2.1-depup.4 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @types/superagent | `^8.1.7` | `^8.1.11` |
| superagent | `^10.0.0` | `^10.4.2` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| methods | ^1.1.2 | ^2.0.0 |
| picoquery | ^2.0.0 | ^3.0.2 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/chai-http&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [chai-http](https://www.npmjs.com/package/chai-http).