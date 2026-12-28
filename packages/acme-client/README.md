# @depup/acme-client

> [acme-client](https://www.npmjs.com/package/acme-client) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/acme-client
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 5.4.0 | **DepUp version**: 5.4.0-depup.15 | **Updated**: 12/28/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| axios | `^1.7.2` | `^1.23.0` |
| debug | `^4.3.5` | `^4.4.3` |
| node-forge | `^1.3.1` | `^1.5.0` |

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @peculiar/x509 | ^1.11.0 | ^3.1.0 |
| asn1js | ^3.0.5 | ^4.1.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/acme-client&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [acme-client](https://www.npmjs.com/package/acme-client).