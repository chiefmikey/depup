# @depup/proxy-agent

> [proxy-agent](https://www.npmjs.com/package/proxy-agent) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/proxy-agent
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 8.0.3 | **DepUp version**: 8.0.3-depup.6 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| debug | `^4.3.4` | `^4.4.3` |
| proxy-from-env | `^2.0.0` | `^2.1.0` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| lru-cache | ^7.14.1 | ^11.6.6 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/proxy-agent&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [proxy-agent](https://www.npmjs.com/package/proxy-agent).