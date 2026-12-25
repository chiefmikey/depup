# @depup/downshift

> [downshift](https://www.npmjs.com/package/downshift) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/downshift
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 9.6.0 | **DepUp version**: 9.6.0-depup.4 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| tslib | `^2.8.1` | `^2.9.1` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @babel/runtime | ^7.28.6 | ^8.1.8 |
| compute-scroll-into-view | ^3.1.1 | ^4.0.0 |
| react-is | ^18.2.0 | ^19.3.1 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/downshift&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [downshift](https://www.npmjs.com/package/downshift).