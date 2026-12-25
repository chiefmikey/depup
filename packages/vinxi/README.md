# @depup/vinxi

> [vinxi](https://www.npmjs.com/package/vinxi) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/vinxi
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 0.5.11 | **DepUp version**: 0.5.11-depup.10 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @types/micromatch | `^4.0.2` | `^4.0.10` |
| defu | `^6.1.4` | `^6.1.7` |
| get-port-please | `^3.1.2` | `^3.2.0` |
| nitropack | `^2.11.10` | `^2.14.0` |
| node-fetch-native | `^1.6.6` | `^1.6.7` |
| resolve | `^1.22.10` | `^1.22.14` |
| serve-placeholder | `^2.0.1` | `^2.0.2` |
| tinyglobby | `^0.2.14` | `^0.2.17` |
| ufo | `^1.6.1` | `^1.6.4` |
| zod | `^4.0.0` | `^4.6.7` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @babel/core | ^7.22.11 | ^8.1.9 |
| @babel/plugin-syntax-jsx | ^7.22.5 | ^8.1.5 |
| @babel/plugin-syntax-typescript | ^7.22.5 | ^8.1.5 |
| boxen | ^8.0.1 | ^9.0.0 |
| chokidar | ^4.0.3 | ^6.0.1 |
| citty | ^0.1.6 | ^0.2.2 |
| crossws | ^0.3.4 | ^0.4.17 |
| dax-sh | ^0.43.0 | ^0.44.1 |
| es-module-lexer | ^1.7.0 | ^3.0.6 |
| esbuild | ^0.25.3 | ^0.28.2 |
| h3 | 1.15.3 | ^2.1.2 |
| hookable | ^5.5.3 | ^6.1.2 |
| path-to-regexp | ^6.2.1 | ^9.0.1 |
| pathe | ^1.1.1 | ^2.0.3 |
| serve-static | ^1.15.0 | ^2.2.1 |
| unctx | ^2.4.1 | ^3.0.1 |
| unstorage | ^1.16.0 | ^2.0.0-beta.0 |
| vite | ^6.4.1 | ^8.4.6 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/vinxi&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [vinxi](https://www.npmjs.com/package/vinxi).