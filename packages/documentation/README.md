# @depup/documentation

> [documentation](https://www.npmjs.com/package/documentation) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/documentation
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 14.0.3 | **DepUp version**: 14.0.3-depup.17 | **Updated**: 1/2/2027 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| highlight.js | `^11.6.0` | `^11.13.0` |
| lodash | `^4.17.21` | `^4.18.1` |
| pify | `^6.0.0` | `^6.1.0` |
| resolve | `^1.22.1` | `^1.22.14` |
| strip-json-comments | `^5.0.0` | `^5.1.0` |

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @babel/core | ^7.18.10 | ^8.1.9 |
| @babel/generator | ^7.18.10 | ^8.1.9 |
| @babel/parser | ^7.18.11 | ^8.1.9 |
| @babel/traverse | ^7.18.11 | ^8.1.8 |
| @babel/types | ^7.18.10 | ^8.1.8 |
| chalk | ^5.0.1 | ^6.0.1 |
| chokidar | ^3.5.3 | ^6.0.1 |
| diff | ^5.1.0 | ^10.0.1 |
| git-url-parse | ^13.1.0 | ^17.0.1 |
| github-slugger | 1.4.0 | ^2.0.0 |
| glob | ^8.0.3 | ^15.0.21 |
| ini | ^3.0.0 | ^7.0.0 |
| js-yaml | ^4.1.0 | ^5.7.0 |
| mdast-util-find-and-replace | ^2.2.1 | ^3.0.5 |
| micromark-util-character | ^1.1.0 | ^2.1.1 |
| read-pkg-up | ^9.1.0 | ^11.0.0 |
| remark | ^14.0.2 | ^15.0.1 |
| remark-gfm | ^3.0.1 | ^4.0.1 |
| remark-html | ^15.0.1 | ^16.0.1 |
| remark-reference-links | ^6.0.1 | ^7.0.0 |
| remark-toc | ^8.0.1 | ^9.0.0 |
| unist-builder | ^3.0.0 | ^4.0.0 |
| unist-util-visit | ^4.1.0 | ^5.2.0 |
| vfile | ^5.3.4 | ^6.0.4 |
| vfile-reporter | ^7.0.4 | ^8.1.1 |
| vfile-sort | ^3.0.0 | ^4.0.0 |
| yargs | ^17.5.1 | ^18.2.1 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/documentation&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [documentation](https://www.npmjs.com/package/documentation).