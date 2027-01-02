# @depup/nightwatch

> [nightwatch](https://www.npmjs.com/package/nightwatch) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/nightwatch
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 3.16.0 | **DepUp version**: 3.16.0-depup.71 | **Updated**: 1/2/2027 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @types/selenium-webdriver | `^4.1.14` | `^4.35.7` |
| aria-query | `5.1.3` | `^5.3.2` |
| cli-table3 | `^0.6.3` | `^0.6.5` |
| envinfo | `7.11.0` | `^7.21.0` |
| lodash | `^4.17.21` | `^4.18.1` |
| minimist | `1.2.6` | `^1.2.8` |
| nightwatch-axe-verbose | `^2.3.0` | `^2.5.1` |
| selenium-webdriver | `4.27.0` | `^4.55.0` |
| semver | `7.5.4` | `^7.8.6` |
| stacktrace-parser | `0.1.10` | `^0.1.11` |

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @nightwatch/nightwatch-inspector | ^1.0.1 | ^3.1.0 |
| @types/chai | ^4.3.5 | ^5.2.3 |
| assertion-error | 1.1.0 | ^2.0.1 |
| boxen | 5.1.2 | ^9.0.0 |
| chalk | ^4.1.2 | ^6.0.1 |
| ci-info | 3.3.0 | ^4.6.0 |
| devtools-protocol | ^0.0.1140464 | ^0.0.1783413 |
| dotenv | 16.3.1 | ^18.0.10 |
| ejs | ^3.1.10 | ^7.0.2 |
| glob | 7.2.3 | ^15.0.21 |
| jsdom | ^24.1.0 | ^31.3.0 |
| minimatch | 3.1.5 | ^11.0.33 |
| mocha | 10.8.2 | ^12.0.3 |
| open | 8.4.2 | ^11.0.4 |
| ora | 5.4.1 | ^10.0.0 |
| piscina | ^4.3.1 | ^5.4.0 |
| strip-ansi | 6.0.1 | ^8.0.0 |
| untildify | 4.0.0 | ^6.0.0 |
| uuid | 8.3.2 | ^14.0.3 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/nightwatch&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [nightwatch](https://www.npmjs.com/package/nightwatch).