# @depup/axios

> [axios](https://www.npmjs.com/package/axios) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/axios
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 1.23.0 | **DepUp version**: 1.23.0-depup.5 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| follow-redirects | `^1.16.2` | `^1.16.3` |
| form-data | `^4.0.6` | `^4.0.7` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| https-proxy-agent | ^5.0.1 | ^9.1.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/axios&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [axios](https://www.npmjs.com/package/axios).