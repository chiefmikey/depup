# @depup/ts-node

> [ts-node](https://www.npmjs.com/package/ts-node) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/ts-node
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 10.9.2 | **DepUp version**: 10.9.2-depup.41 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @cspotcode/source-map-support | `^0.8.0` | `^0.8.1` |
| @tsconfig/node10 | `^1.0.7` | `^1.0.14` |
| acorn | `^8.4.1` | `^8.19.2` |
| acorn-walk | `^8.1.1` | `^8.3.5` |
| create-require | `^1.1.0` | `^1.1.1` |
| make-error | `^1.1.1` | `^1.3.6` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @tsconfig/node12 | ^1.0.7 | ^12.1.9 |
| @tsconfig/node14 | ^1.0.0 | ^14.1.10 |
| @tsconfig/node16 | ^1.0.2 | ^16.1.10 |
| arg | ^4.1.0 | ^5.0.2 |
| diff | ^4.0.1 | ^10.0.1 |
| yn | 3.1.1 | ^5.1.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/ts-node&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [ts-node](https://www.npmjs.com/package/ts-node).