# @depup/lost-pixel

> [lost-pixel](https://www.npmjs.com/package/lost-pixel) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/lost-pixel
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 3.22.0 | **DepUp version**: 3.22.0-depup.107 | **Updated**: 1/2/2027 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| axios | `1.7.7` | `^1.23.0` |
| form-data | `4.0.0` | `^4.0.7` |
| fs-extra | `11.2.0` | `^11.4.1` |
| get-port-please | `3.1.2` | `^3.2.0` |
| playwright-core | `1.47.2` | `^1.66.1` |
| serve-handler | `6.1.6` | `^6.1.8` |

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| bundle-require | 4.0.2 | ^5.1.0 |
| esbuild | 0.24.0 | ^0.28.2 |
| execa | 5.1.1 | ^10.2.1 |
| odiff-bin | 2.6.1 | ^4.5.1 |
| pixelmatch | 5.3.0 | ^8.0.0 |
| pngjs | 7.0.0 | ^8.0.0 |
| posthog-node | 3.5.0 | ^6.15.0 |
| shelljs | 0.8.5 | ^0.10.0 |
| yargs | 17.7.2 | ^18.2.1 |
| zod | 3.23.8 | ^4.6.7 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/lost-pixel&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [lost-pixel](https://www.npmjs.com/package/lost-pixel).