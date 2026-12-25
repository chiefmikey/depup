# @depup/snowpack

> [snowpack](https://www.npmjs.com/package/snowpack) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/snowpack
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 3.8.8 | **DepUp version**: 3.8.8-depup.74 | **Updated**: 12/25/2026 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| bufferutil | `^4.0.2` | `^4.3.0` |
| cachedir | `^2.3.0` | `^2.4.0` |
| cheerio | `1.0.0-rc.10` | `^1.2.0` |
| deepmerge | `^4.2.2` | `^4.3.1` |
| is-plain-object | `^5.0.0` | `^5.1.0` |
| jsonschema | `~1.2.5` | `^1.5.0` |
| kleur | `^4.1.1` | `^4.1.5` |
| postcss | `^8.3.5` | `^8.5.35` |
| resolve | `^1.20.0` | `^1.22.14` |

These stay at the range the original declares, because the package stopped
importing when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @npmcli/arborist | ^2.6.4 | ^10.0.5 |
| chokidar | ^3.4.0 | ^6.0.1 |
| cli-spinners | ^2.5.0 | ^3.4.0 |
| compressible | ^2.0.18 | ^3.0.0 |
| cosmiconfig | ^7.0.0 | ^10.0.1 |
| default-browser-id | ^2.0.0 | ^5.0.1 |
| detect-port | ^1.3.0 | ^2.1.0 |
| es-module-lexer | ^0.3.24 | ^3.0.6 |
| esbuild | ~0.9.0 | ^0.28.2 |
| estree-walker | ^2.0.2 | ^3.0.3 |
| etag | ^1.8.1 | ^2.0.0 |
| execa | ^5.1.1 | ^10.2.1 |
| fdir | ^5.0.0 | ^6.5.0 |
| find-cache-dir | ^3.3.1 | ^6.0.0 |
| find-up | ^5.0.0 | ^8.0.0 |
| glob | ^7.1.7 | ^15.0.12 |
| is-reference | ^1.2.1 | ^3.0.3 |
| isbinaryfile | ^4.0.6 | ^6.0.0 |
| magic-string | ^0.25.7 | ^1.5.3 |
| meriyah | ^3.1.6 | ^7.4.7 |
| mime-types | ^2.1.26 | ^3.0.2 |
| mkdirp | ^1.0.3 | ^3.0.1 |
| npm-run-path | ^4.0.1 | ^6.0.0 |
| open | ^8.2.1 | ^11.0.4 |
| pacote | ^11.3.4 | ^22.0.2 |
| periscopic | ^2.0.3 | ^4.0.3 |
| picomatch | ^2.3.0 | ^4.0.7 |
| postcss-modules | ^4.0.0 | ^9.1.4 |
| rimraf | ^3.0.0 | ^6.1.6 |
| rollup | ~2.37.1 | ^5.2.1 |
| signal-exit | ^3.0.3 | ^4.1.0 |
| slash | ~3.0.0 | ^5.1.0 |
| source-map | ^0.7.3 | ^0.8.0 |
| strip-ansi | ^6.0.0 | ^8.0.0 |
| utf-8-validate | ^5.0.3 | ^6.2.0 |
| ws | ^7.3.0 | ^8.23.4 |
| yargs-parser | ^20.0.0 | ^22.0.1 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/snowpack&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [snowpack](https://www.npmjs.com/package/snowpack).