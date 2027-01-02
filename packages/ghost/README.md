# @depup/ghost

> [ghost](https://www.npmjs.com/package/ghost) with all dependencies updated to latest versions.

Drop-in replacement. Same API. Fresher dependencies.

```bash
npm install @depup/ghost
```

## Why?

Outdated transitive dependencies are the #1 source of npm security vulnerabilities. Most package maintainers don't bump their deps on every patch. DepUp does it automatically -- every 4 hours.

**Original version**: 6.85.2 | **DepUp version**: 6.85.2-depup.8 | **Updated**: 1/2/2027 | **Import test**: passed

## What changed

| Dependency | Original | Updated |
|------------|----------|--------|
| @aws-sdk/client-s3 | `3.1197.0` | `^3.1200.0` |
| @tryghost/mg-clean-html | `0.13.14` | `^0.13.15` |
| @x402/core | `2.34.0` | `^2.35.0` |
| @x402/evm | `2.34.0` | `^2.35.0` |
| @x402/hono | `2.34.0` | `^2.35.0` |
| chrono-node | `2.10.3` | `^2.10.4` |
| dompurify | `3.5.2` | `^3.5.3` |
| fastq | `^1.20.1` | `^1.20.5` |
| glob | `15.0.10` | `^15.0.21` |
| lru-cache | `11.6.6` | `^11.6.9` |
| probe-image-size | `7.5.0` | `^7.6.0` |
| rate-limiter-flexible | `11.9.0` | `^11.10.0` |
| tldts | `^7.4.4` | `^7.6.10` |

These stay at the range the original declares, because the package stopped
working when they were updated:

| Dependency | Kept | Not applied |
|------------|------|-------------|
| @sentry/node | 7.120.4 | ^11.30.0 |
| cache-manager | 4.1.0 | ^7.2.12 |
| entities | 4.5.0 | ^9.0.1 |
| express | 4.22.3 | ^5.3.0 |
| file-type | 21.3.4 | ^22.4.0 |
| hono | 4.13.26 | ^5.0.8 |
| html5parser | 2.0.2 | ^3.0.1 |
| iconv-lite | 0.7.3 | ^1.1.0 |
| intl-messageformat | 5.4.3 | ^13.1.0 |
| js-yaml | 4.3.3 | ^5.7.0 |
| jsdom | 30.1.3 | ^31.3.0 |
| juice | 11.1.1 | ^12.4.0 |
| mailgun.js | 10.4.0 | ^14.1.2 |
| mime-types | 2.1.35 | ^3.0.2 |
| mingo | 2.5.3 | ^7.2.8 |
| mppx | 0.22.10 | ^0.26.0 |
| nodemailer | 10.6.11 | ^11.4.1 |
| otplib | 12.0.1 | ^13.6.0 |
| stripe | 8.222.0 | ^23.4.0 |
| temporal-polyfill | 0.3.2 | ^1.0.9 |
| type-fest | 5.10.0 | ^6.0.3 |
| ua-parser-js | 1.0.42 | ^2.0.11 |


Something broken? [Report it](https://github.com/depup/npm/issues/new?title=Issue+with+@depup/ghost&labels=bug).

## About DepUp

[DepUp](https://github.com/depup/npm) is an automated package factory that publishes dependency-bumped versions of 1000+ popular npm packages. [Request a package](https://github.com/depup/npm/issues/new?labels=package-request&title=Add+package:+PACKAGE_NAME&body=%23%23%23+Package+Name%0A%60PACKAGE_NAME%60) to be added.

This package inherits the license from [ghost](https://www.npmjs.com/package/ghost).