# @depup/eslint__eslintrc

> [@eslint/eslintrc](https://www.npmjs.com/package/@eslint/eslintrc) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/eslint__eslintrc
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 3.3.7 | **DepUp version**: 3.3.7-depup.4 | **Updated**: 12/27/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| debug | `^4.3.2` | `^4.4.3` |

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| ajv | ^6.14.0 | ^8.21.0 |
| espree | ^10.0.1 | ^11.2.0 |
| globals | ^14.0.0 | ^17.15.1 |
| ignore | ^5.2.0 | ^7.0.18 |
| import-fresh | ^3.2.1 | ^4.0.1 |
| js-yaml | ^4.3.2 | ^5.6.1 |
| minimatch | ^3.1.5 | ^11.0.27 |
| strip-json-comments | ^3.1.1 | ^5.1.0 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/eslint__eslintrc&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [@eslint/eslintrc](https://www.npmjs.com/package/@eslint/eslintrc).