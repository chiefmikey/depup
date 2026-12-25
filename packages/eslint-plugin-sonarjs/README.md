# @depup/eslint-plugin-sonarjs

> [eslint-plugin-sonarjs](https://www.npmjs.com/package/eslint-plugin-sonarjs) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/eslint-plugin-sonarjs
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 4.2.3 | **DepUp version**: 4.2.3-depup.6 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @sonarsource/analyzer-commons-configurations | `^2.31.0-5284` | `^2.39.0-15870` |
| @eslint-community/regexpp | `^4.12.3` | `^4.12.4` |
| minimatch | `^11.0.9` | `^11.0.23` |
| globals | `^17.14.0` | `^17.15.1` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| builtin-modules | ^3.3.0 | ^5.5.0 |
| typescript | >=5 <6.1.0 | ^7.1.2 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/eslint-plugin-sonarjs&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [eslint-plugin-sonarjs](https://www.npmjs.com/package/eslint-plugin-sonarjs).