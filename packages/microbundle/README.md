# @depup/microbundle

> [microbundle](https://www.npmjs.com/package/microbundle) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/microbundle
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 0.15.1 | **DepUp version**: 0.15.1-depup.83 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @babel/plugin-proposal-class-properties | `7.12.1` | `^7.18.6` |
| @surma/rollup-plugin-off-main-thread | `^2.2.2` | `^2.2.3` |
| autoprefixer | `^10.1.0` | `^10.7.1` |
| babel-plugin-macros | `^3.0.1` | `^3.1.0` |
| kleur | `^4.1.3` | `^4.1.5` |
| postcss | `^8.2.1` | `^8.5.35` |
| rollup-plugin-postcss | `^4.0.0` | `^4.0.2` |
| sade | `^1.7.4` | `^1.8.1` |
| terser | `^5.7.0` | `^5.51.4` |
| tiny-glob | `^0.2.8` | `^0.2.9` |
| tslib | `^2.0.3` | `^2.9.1` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @babel/core | ^7.12.10 | ^8.1.9 |
| @babel/plugin-syntax-jsx | ^7.12.1 | ^8.1.5 |
| @babel/plugin-transform-flow-strip-types | ^7.12.10 | ^8.1.5 |
| @babel/plugin-transform-react-jsx | ^7.12.11 | ^8.1.5 |
| @babel/plugin-transform-regenerator | ^7.12.1 | ^8.1.8 |
| @babel/preset-env | ^7.12.11 | ^8.1.5 |
| @babel/preset-flow | ^7.12.1 | ^8.1.7 |
| @babel/preset-react | ^7.12.10 | ^8.1.5 |
| @rollup/plugin-alias | ^3.1.1 | ^6.1.0 |
| @rollup/plugin-babel | ^5.2.2 | ^7.2.1 |
| @rollup/plugin-commonjs | ^17.0.0 | ^29.1.2 |
| @rollup/plugin-json | ^4.1.0 | ^6.2.0 |
| @rollup/plugin-node-resolve | ^11.0.1 | ^16.1.0 |
| builtin-modules | ^3.1.0 | ^5.5.0 |
| camelcase | ^6.2.0 | ^10.0.1 |
| escape-string-regexp | ^4.0.0 | ^5.0.0 |
| filesize | ^6.1.0 | ^11.0.40 |
| gzip-size | ^6.0.0 | ^7.0.0 |
| pretty-bytes | ^5.4.1 | ^7.2.0 |
| rollup | ^2.35.1 | ^5.2.1 |
| rollup-plugin-typescript2 | ^0.32.0 | ^0.37.0 |
| rollup-plugin-visualizer | ^5.6.0 | ^7.3.0 |
| typescript | ^4.1.3 | ^7.1.2 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/microbundle&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [microbundle](https://www.npmjs.com/package/microbundle).