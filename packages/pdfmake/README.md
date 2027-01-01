# @depup/pdfmake

> [pdfmake](https://www.npmjs.com/package/pdfmake) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/pdfmake
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 0.3.16 | **DepUp version**: 0.3.16-depup.1 | **Updated**: 1/1/2027 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @noble/hashes | `^2.4.0` | `^2.5.1` |
| linebreak | `^2.1.0` | `^2.2.0` |

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @pdfmake/svg-to-pdfkit | ~0.2.0 | ^0.3.0 |
| xmldoc | ^2.0.3 | ^3.0.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/pdfmake&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [pdfmake](https://www.npmjs.com/package/pdfmake).