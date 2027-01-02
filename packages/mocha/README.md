# @depup/mocha

> [mocha](https://www.npmjs.com/package/mocha) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/mocha
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 12.0.3 | **DepUp version**: 12.0.3-depup.4 | **Updated**: 1/2/2027 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| debug | `^4.3.5` | `^4.4.3` |
| js-yaml | `^5.0.0` | `^5.7.0` |
| serialize-javascript | `^7.1.1` | `^7.1.7` |
| strip-json-comments | `^5.0.3` | `^5.1.0` |
| workerpool | `^10.0.0` | `^10.0.3` |

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| chokidar | ^5.0.0 | ^6.0.1 |
| diff | ^9.0.0 | ^10.0.1 |
| glob | ^13.0.0 | ^15.0.21 |
| is-unicode-supported | ^0.1.0 | ^2.1.0 |
| minimatch | ^10.2.2 | ^11.0.33 |
| supports-color | ^8.1.1 | ^11.0.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/mocha&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [mocha](https://www.npmjs.com/package/mocha).