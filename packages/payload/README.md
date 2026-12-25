# @depup/payload

> [payload](https://www.npmjs.com/package/payload) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/payload
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 3.97.0 | **DepUp version**: 3.97.0-depup.7 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @types/busboy | `1.5.4` | `^1.5.5` |
| ajv | `8.18.0` | `^8.20.0` |
| ci-info | `^4.1.0` | `^4.5.0` |
| console-table-printer | `2.12.1` | `^2.16.4` |
| get-tsconfig | `4.8.1` | `^4.14.8` |
| image-dimensions | `2.5.1` | `^2.6.0` |
| ipaddr.js | `2.2.0` | `^2.5.0` |
| pino-pretty | `13.1.2` | `^13.2.0` |
| qs-esm | `8.0.1` | `^8.0.2` |
| sanitize-filename | `1.6.3` | `^1.6.5` |
| ts-essentials | `10.0.3` | `^10.2.1` |
| tsx | `4.23.15` | `^4.23.16` |
| ws | `^8.16.0` | `^8.23.4` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @next/env | ^15.1.5 | ^16.5.3 |
| croner | 10.0.1 | ^11.2.1 |
| file-type | 21.3.4 | ^22.4.0 |
| jose | 5.10.0 | ^6.3.1 |
| json-schema-to-typescript | 15.0.3 | ^16.0.0 |
| path-to-regexp | 6.3.0 | ^9.0.1 |
| pino | 9.14.0 | ^10.4.0 |
| range-parser | 1.2.1 | ^2.0.0 |
| sax | 1.6.1 | ^2.0.0 |
| undici | 7.30.1 | ^8.14.1 |
| uuid | 13.0.2 | ^14.0.3 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/payload&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [payload](https://www.npmjs.com/package/payload).