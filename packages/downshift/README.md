# @depup/downshift

> [downshift](https://www.npmjs.com/package/downshift) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/downshift
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 9.7.7 | **DepUp version**: 9.7.7-depup.0 | **Updated**: 12/29/2026 | **Import test**: passed

## What changed

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @babel/runtime | ^7.29.20 | ^8.1.8 |
| compute-scroll-into-view | ^3.2.2 | ^4.0.0 |

Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/downshift&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [downshift](https://www.npmjs.com/package/downshift).