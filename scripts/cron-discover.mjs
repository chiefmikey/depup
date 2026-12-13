#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import chalk from 'chalk';
import ora from 'ora';

import { isDeprecated } from './deprecation.mjs';
import { tokenPublishAllowed } from './publish-policy.mjs';
import {
  excludeNeverPublished,
  getShardConfig,
  logFailureBreakdown,
  sleep,
} from './utilities.mjs';

const require = createRequire(import.meta.url);
const npmregfetch = require('npm-registry-fetch');

// depup.mjs exits with this code when --test was requested and the package
// failed verification (it was recorded in integrity.json, not published).
const EXIT_VERIFICATION_FAILED = 3;
// depup.mjs exits with this code when the publish gate (publish-gate.mjs)
// blocked the package (nothing was published).
const EXIT_SECURITY_BLOCKED = 4;
// Stop retrying a version once this many revisions failed verification: retries
// absorb flaky installs, but a genuinely broken package must not be re-run
// (download, install, test) on every cron cycle forever.
const MAX_VERIFICATION_ATTEMPTS = 3;

// Number of verification-failed, never-published revisions in one
// integrity.json version entry ({ [revision]: { smokeTest, status } }).
function countVerificationFailures(versionEntry) {
  if (
    versionEntry === null ||
    typeof versionEntry !== 'object' ||
    Array.isArray(versionEntry)
  ) {
    return 0;
  }
  return Object.values(versionEntry).filter(
    (rev) =>
      rev !== null &&
      typeof rev === 'object' &&
      rev.smokeTest === 'failed' &&
      rev.status !== 'published',
  ).length;
}

// True when a config/optional file is simply absent. Real filesystem errors
// always carry a code (EACCES, EISDIR, EIO, ...) and are NOT "missing"; a
// code-less non-syntax error is not a filesystem error either, so it keeps the
// historical lenient treatment. A SyntaxError is a corrupt file, never missing.
function isMissingFile(error) {
  if (error instanceof SyntaxError) {
    return false;
  }
  return error.code === undefined || error.code === 'ENOENT';
}

class PackageDiscoverer {
  async processBatches(packagesToProcess) {
    const processedPackages = [];
    const failedPackages = [];

    for (
      let index = 0;
      index < packagesToProcess.length;
      index += this.concurrentPackages
    ) {
      const batch = packagesToProcess.slice(
        index,
        index + this.concurrentPackages,
      );
      console.log(
        chalk.cyan(
          `Processing batch ${Math.floor(index / this.concurrentPackages) + 1} (${batch.length} packages)...`,
        ),
      );

      const batchResults = await Promise.allSettled(
        batch.map(async (package_) => {
          const packageSpinner = ora(`Processing ${package_.name}...`).start();

          try {
            await this.processPackage(package_);
            packageSpinner.succeed(`Processed ${package_.name}`);
            return { name: package_.name, success: true };
          } catch (error) {
            packageSpinner.fail(
              `Failed to process ${package_.name}: ${error.message}`,
            );
            return {
              error: error.message,
              name: package_.name,
              success: false,
            };
          }
        }),
      );

      for (const result of batchResults) {
        if (result.status === 'fulfilled' && result.value.success) {
          processedPackages.push(result.value.name);
        } else if (result.status === 'fulfilled' && !result.value.success) {
          failedPackages.push({
            error: result.value.error,
            name: result.value.name,
          });
        } else if (result.status === 'rejected') {
          failedPackages.push({
            error: result.reason?.message || 'Unknown error',
            name: 'unknown',
          });
        }
      }

      // Rate limiting between batches
      if (index + this.concurrentPackages < packagesToProcess.length) {
        await sleep(this.rateLimitDelay);
      }
    }

    return { failedPackages, processedPackages };
  }

  async main() {
    // Fail fast if NPM_TOKEN is missing (prevents wasting CI minutes on
    // packages that would all fail at the publish step). A staged run
    // (DEPUP_STAGE_DIR) deliberately has no token: a publish-only job holds it.
    // After the token cutoff existing packages publish through trusted
    // publishing (OIDC), so a missing token no longer blocks discovery.
    if (
      !process.env.NPM_TOKEN &&
      !process.env.DEPUP_STAGE_DIR &&
      this.tokenPublishAllowedNow()
    ) {
      console.error(
        chalk.red('NPM_TOKEN is required for publishing. Aborting discovery.'),
      );
      process.exit(1);
    }

    const spinner = ora('Starting package discovery...').start();

    try {
      // Get top packages from npm
      spinner.text = 'Fetching top packages from npm...';
      const topPackages = await this.getTopPackages();
      spinner.succeed(`Found ${topPackages.length} top packages`);
      this.assertPackageListUsable(topPackages);

      // After the token cutoff a brand-new name cannot be first-published
      // (only existing names publish through OIDC): skip it instead of
      // staging it. The queue is the package lists; nothing is stored.
      const runnable = this.tokenPublishAllowedNow()
        ? topPackages
        : await excludeNeverPublished(topPackages, process.cwd());
      this.queuedCount = topPackages.length - runnable.length;
      const packagesToProcess = runnable.slice(0, this.maxPackages);
      const { failedPackages, processedPackages } =
        await this.processBatches(packagesToProcess);

      this.reportResults(
        failedPackages,
        processedPackages,
        packagesToProcess.length,
      );
    } catch (error) {
      spinner.fail('Discovery failed');
      console.error(chalk.red('Error:'), error.message);
      process.exit(1);
    }
  }

  tokenPublishAllowedNow() {
    return tokenPublishAllowed(this.now(), process.env);
  }

  // An empty list is never a successful discovery: it means every list was
  // empty, every registry lookup failed, or a shard was mis-sized.
  assertPackageListUsable(topPackages) {
    const { versionFetchAttempts: tried, versionFetchFailures: failed } = this;
    if (topPackages.length === 0 || (tried >= 10 && failed / tried > 0.5)) {
      throw new Error(
        `No usable package list: ${failed}/${tried} registry lookups failed, ${topPackages.length} packages resolved`,
      );
    }
  }

  reportResults(failedPackages, processedPackages, total) {
    const attempted = processedPackages.length + failedPackages.length;
    const skipped = total - attempted;

    console.log(chalk.green(`\n✅ Discovery completed`));
    console.log(chalk.cyan(`Processed: ${processedPackages.length} packages`));
    console.log(chalk.red(`Failed: ${failedPackages.length} packages`));

    if (processedPackages.length > 0) {
      console.log(
        chalk.gray(`Successful packages: ${processedPackages.join(', ')}`),
      );
    }

    if (failedPackages.length > 0) {
      console.log(chalk.gray(`Failed packages:`));
      for (const package_ of failedPackages) {
        console.log(chalk.gray(`  - ${package_.name}: ${package_.error}`));
      }
      // Group by reason, not by package: drop the per-package prefix
      logFailureBreakdown(
        failedPackages.map(({ error }) =>
          (error || 'Unknown error').replace(/^Failed to process \S+: /u, ''),
        ),
      );
    }

    // Machine-readable summary for GitHub step summary. Keys processed/failed/
    // skipped keep their order; extra keys are only appended when non-zero.
    // Queued names are neither failed nor skipped, and are outside the
    // systemic-failure rate below.
    if (this.queuedCount > 0) {
      console.log(
        `${this.queuedCount} new package(s) queued: awaiting npm namespace-wide trusted publishing`,
      );
    }
    const fetchExtra = this.versionFetchFailures
      ? ` fetchfailed=${this.versionFetchFailures}`
      : '';
    const queuedExtra = this.queuedCount ? ` queued=${this.queuedCount}` : '';
    const extra = `${fetchExtra}${queuedExtra}`;
    console.log(
      `DEPUP_SUMMARY processed=${processedPackages.length} failed=${failedPackages.length} skipped=${skipped}${extra}`,
    );

    // Systemic failure detection: >50% failure rate on 10+ attempts signals
    // a dead NPM_TOKEN or registry outage rather than individual package bugs
    if (attempted >= 10 && failedPackages.length / attempted > 0.5) {
      console.error(
        `SYSTEMIC FAILURE: ${failedPackages.length}/${attempted} packages failed (>${Math.round((failedPackages.length / attempted) * 100)}%). Possible dead NPM_TOKEN or registry outage.`,
      );
      process.exit(1);
    }
  }

  async getTopPackages() {
    return this.getCuratedPackages();
  }

  // Reads and parses config/<fileName>. Returns undefined when the file does
  // not exist (callers decide whether that is benign); throws for any read or
  // parse failure so a broken list can never masquerade as an empty one.
  async readPackageList(fileName) {
    const filePath = path.resolve(process.cwd(), 'config', fileName);
    try {
      return JSON.parse(await fs.readFile(filePath));
    } catch (error) {
      if (isMissingFile(error)) {
        return null;
      }
      throw new Error(`Could not load config/${fileName}: ${error.message}`, {
        cause: error,
      });
    }
  }

  // Auto-curated list (weekly refresh) or the hardcoded fallback when it is
  // absent/malformed, plus user-submitted packages (optional).
  async loadPackageNames() {
    const curated = await this.readPackageList('curated-packages.json');
    const hasCurated = Array.isArray(curated?.packages);
    const names = new Set(
      hasCurated ? curated.packages : this.curatedPackageNames,
    );
    if (hasCurated) {
      console.log(
        chalk.gray(
          `Loaded ${curated.packages.length} auto-curated packages (refreshed: ${curated.refreshedAt || 'unknown'})`,
        ),
      );
    } else {
      console.warn('curated-packages.json missing/malformed; using fallback');
    }

    const user = await this.readPackageList('user-packages.json');
    const userNames = Array.isArray(user?.packages) ? user.packages : [];
    if (user && userNames !== user.packages) {
      console.warn('user-packages.json has no "packages" array; ignored');
    }
    const merged = new Set([...names, ...userNames]);
    if (merged.size > names.size) {
      console.log(
        chalk.gray(`Added ${merged.size - names.size} user-submitted packages`),
      );
    }
    return merged;
  }

  async getCuratedPackages() {
    this.versionFetchAttempts = 0;
    this.versionFetchFailures = 0;
    let packageNames = [...(await this.loadPackageNames())];

    // Sort before sharding for deterministic shard assignment matching cron-sync
    packageNames = packageNames.toSorted((a, b) => a.localeCompare(b));
    const { shardIndex, shardTotal } = getShardConfig();

    if (shardTotal > 1) {
      packageNames = packageNames.filter(
        (_name, index) => index % shardTotal === shardIndex,
      );
      console.log(
        `Shard ${shardIndex + 1}/${shardTotal}: processing ${packageNames.length} packages`,
      );
    }

    // Fetch latest versions from npm registry in parallel batches
    const packages = [];
    for (
      let index = 0;
      index < packageNames.length;
      index += this.versionFetchConcurrency
    ) {
      const batch = packageNames.slice(
        index,
        index + this.versionFetchConcurrency,
      );
      const batchResults = await Promise.allSettled(
        batch.map(async (name) => this.fetchPackageVersion(name)),
      );

      this.versionFetchAttempts += batch.length;
      for (const result of batchResults) {
        if (result.status === 'fulfilled' && result.value !== null) {
          packages.push(result.value);
        } else if (result.status === 'rejected') {
          this.versionFetchFailures++;
          console.warn(
            `Could not fetch version for package: ${result.reason?.message}`,
          );
        }
      }
    }

    return packages.toSorted((a, b) => (b.downloads || 0) - (a.downloads || 0));
  }

  async fetchPackageVersion(name) {
    try {
      const manifest = await npmregfetch.json(`/${name}`, {
        registry: this.registry,
        timeout: 5000,
      });
      // Skip deprecated packages -- no point bumping deps on abandoned software
      if (isDeprecated(manifest)) {
        console.warn(`  Skipping deprecated package: ${name}`);
        return null;
      }
      const version =
        manifest['dist-tags']?.latest || manifest.version || '0.0.0';
      return { downloads: 0, name, version };
    } catch (error) {
      throw new Error(`Failed to fetch ${name}: ${error.message}`, {
        cause: error,
      });
    }
  }

  async processPackage(package_) {
    // Validate package data
    if (!package_ || !package_.name) {
      throw new Error('Invalid package data: missing name');
    }

    // Sanitize package name (reject path traversal sequences)
    if (package_.name.includes('..')) {
      throw new Error(
        `Invalid package name: ${package_.name} (contains path traversal)`,
      );
    }
    const sanitizedName = package_.name.replaceAll(/[^\w.@/-]/gu, '');
    if (!sanitizedName || sanitizedName !== package_.name) {
      throw new Error(
        `Invalid package name: ${package_.name} (contains invalid characters)`,
      );
    }

    const packageDirectory = path.join(
      process.cwd(),
      'packages',
      sanitizedName,
    );
    const integrityFile = path.join(packageDirectory, 'integrity.json');

    // Check if package already exists
    await ((await this.packageExists(packageDirectory))
      ? this.checkForUpdates(package_, packageDirectory, integrityFile)
      : this.createNewPackage(package_, packageDirectory));

    // checkForUpdates warns instead of throwing; surface its failure so the
    // package is counted as failed rather than silently processed.
    const updateFailure = this.updateFailures.get(package_.name);
    if (updateFailure) {
      this.updateFailures.delete(package_.name);
      throw updateFailure;
    }

    // Auto-generate README after processing
    try {
      await this.generateReadme(sanitizedName);
    } catch (error) {
      console.warn(
        `⚠️  Could not generate README for ${sanitizedName}: ${error.message}`,
      );
    }
  }

  async packageExists(packageDirectory) {
    try {
      await fs.access(packageDirectory);
      return true;
    } catch (error) {
      // Only "not there" means new package; EACCES/EIO must not trigger a
      // re-create over an existing package directory.
      if (isMissingFile(error) || error.code === 'ENOTDIR') {
        return false;
      }
      throw error;
    }
  }

  async checkForUpdates(package_, packageDirectory, integrityFile) {
    try {
      // Get current version from integrity file
      let integrityData = {};
      try {
        const data = await fs.readFile(integrityFile);
        const parsed = JSON.parse(data);
        if (
          typeof parsed !== 'object' ||
          parsed === null ||
          Array.isArray(parsed)
        ) {
          throw new Error('Invalid integrity data format');
        }
        integrityData = parsed;
      } catch {
        // No integrity data or corrupt -- directory exists but needs reprocessing
        console.log(
          `  🔄 ${package_.name}: missing/corrupt integrity data, reprocessing`,
        );
        await this.createNewPackage(package_, packageDirectory);
        return;
      }

      // Use the version already fetched by getCuratedPackages (avoids redundant
      // registry request -- the version was fetched moments ago in the same run)
      const latestVersion = package_.version;

      if (!latestVersion || latestVersion === '0.0.0') {
        console.warn(`  ⚠️  No version found for ${package_.name}`);
        return;
      }

      // Check if we have this version (use `in` to handle null/falsy entries)
      if (latestVersion in integrityData) {
        // Version key exists -- but only treat as up-to-date if at least one
        // revision has status === 'published'. If every revision failed, the
        // publish never actually landed, so we must retry.
        const versionEntry = integrityData[latestVersion];
        const hasPublished =
          versionEntry !== null &&
          typeof versionEntry === 'object' &&
          !Array.isArray(versionEntry) &&
          Object.values(versionEntry).some(
            (rev) =>
              rev !== null &&
              typeof rev === 'object' &&
              rev.status === 'published',
          );
        const verificationFailures = countVerificationFailures(versionEntry);
        if (hasPublished) {
          console.log(`  ✅ ${package_.name} is up to date`);
        } else if (verificationFailures >= MAX_VERIFICATION_ATTEMPTS) {
          console.log(
            `  ⛔ ${package_.name}@${latestVersion} failed verification ${verificationFailures} times — not retrying`,
          );
        } else {
          console.log(
            `  🔄 ${package_.name}@${latestVersion} has only failed revisions — retrying`,
          );
          await this.createNewPackage(
            package_,
            packageDirectory,
            latestVersion,
          );
        }
      } else {
        console.log(`  🔄 New version available: ${latestVersion}`);
        await this.createNewPackage(package_, packageDirectory, latestVersion);
      }
    } catch (error) {
      console.warn(
        `  ⚠️  Could not check updates for ${package_.name}:`,
        error.message,
      );
      this.updateFailures.set(package_.name, error);
    }
  }

  async createNewPackage(package_, packageDirectory, version) {
    const targetVersion = version || package_.version;
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);

    // Validate version
    if (!targetVersion || typeof targetVersion !== 'string') {
      throw new Error(`Invalid version: ${targetVersion}`);
    }

    // Sanitize version (reject path traversal sequences)
    if (targetVersion.includes('..')) {
      throw new Error(`Invalid version format: ${targetVersion}`);
    }
    const sanitizedVersion = targetVersion.replaceAll(/[^\w.+-]/gu, '');
    if (!sanitizedVersion || sanitizedVersion !== targetVersion) {
      throw new Error(`Invalid version format: ${targetVersion}`);
    }

    try {
      // Run depup script with timeout (async -- enables true batch concurrency)
      const commandArguments = [
        'scripts/depup.mjs',
        `${package_.name}@${sanitizedVersion}`,
        '--bump-deps',
        '--test',
        '--publish',
      ];

      await execFileAsync('node', commandArguments, {
        cwd: process.cwd(),
        env: { ...process.env, NODE_ENV: 'production' },
        timeout: 300_000, // 5 minute timeout
      });
    } catch (error) {
      // Provide more detailed error information
      let errorMessage = `Failed to process ${package_.name}@${sanitizedVersion}`;

      if (error.signal === 'SIGTERM') {
        errorMessage += ': Process timed out';
      } else if (error.killed) {
        errorMessage += ': Process killed';
      } else if (error.code === EXIT_VERIFICATION_FAILED) {
        errorMessage += ': Verification failed (smoke test); not published';
      } else if (error.code === EXIT_SECURITY_BLOCKED) {
        errorMessage += ': Blocked by the security gate; not published';
      } else if (error.code) {
        errorMessage += `: Exit code ${error.code}`;
      } else {
        errorMessage += `: ${error.message}`;
      }

      throw new Error(errorMessage, { cause: error });
    }
  }

  async generateReadme(packageName) {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);

    try {
      await execFileAsync(
        'node',
        ['scripts/generate-readme.mjs', packageName],
        {
          cwd: process.cwd(),
          timeout: 30_000, // 30 second timeout for README generation
        },
      );
    } catch (error) {
      throw new Error(`Failed to generate README: ${error.message}`, {
        cause: error,
      });
    }
  }

  // Limit to 5 concurrent package processing (each spawns depup.mjs which
  // runs npm install -- 20 concurrent installs would OOM a 7GB CI runner)
  concurrentPackages = 5;
  curatedPackageNames = [
    '@angular/cli',
    '@angular/core',
    '@angular/material',
    '@apollo/server',
    '@aws-sdk/client-dynamodb',
    '@aws-sdk/client-s3',
    '@aws-sdk/client-ses',
    '@aws-sdk/client-sqs',
    '@aws-sdk/core',
    '@aws-sdk/lib-dynamodb',
    '@aws-sdk/middleware-user-agent',
    '@aws-sdk/types',
    '@aws-sdk/util-user-agent-node',
    '@babel/core',
    '@babel/plugin-syntax-typescript',
    '@babel/preset-env',
    '@babel/preset-react',
    '@babel/preset-typescript',
    '@emotion/react',
    '@emotion/styled',
    '@esbuild/linux-x64',
    '@eslint/core',
    '@eslint/eslintrc',
    '@eslint/plugin-kit',
    '@google-cloud/storage',
    '@hapi/hapi',
    '@headlessui/react',
    '@hookform/resolvers',
    '@mdx-js/mdx',
    '@mdx-js/react',
    '@nestjs/common',
    '@nestjs/core',
    '@nestjs/platform-express',
    '@nestjs/swagger',
    '@nestjs/testing',
    '@opentelemetry/api-logs',
    '@playwright/test',
    '@prisma/client',
    '@radix-ui/react-dialog',
    '@radix-ui/react-dropdown-menu',
    '@radix-ui/react-popover',
    '@radix-ui/react-select',
    '@radix-ui/react-slot',
    '@radix-ui/react-tooltip',
    '@reduxjs/toolkit',
    '@rollup/plugin-commonjs',
    '@rollup/plugin-node-resolve',
    '@rollup/plugin-typescript',
    '@rollup/rollup-linux-x64-gnu',
    '@rollup/rollup-linux-x64-musl',
    '@sendgrid/mail',
    '@sinclair/typebox',
    '@sindresorhus/slugify',
    '@smithy/protocol-http',
    '@sveltejs/kit',
    '@swc/core',
    '@tanstack/react-query',
    '@tanstack/react-router',
    '@tanstack/react-table',
    '@testing-library/jest-dom',
    '@testing-library/react',
    '@testing-library/user-event',
    '@trpc/client',
    '@trpc/server',
    '@typescript-eslint/parser',
    '@typescript-eslint/project-service',
    '@typescript-eslint/scope-manager',
    '@typescript-eslint/type-utils',
    '@vitest/utils',
    '@vue/compiler-sfc',
    '@vueuse/core',
    '7zip-bin',
    'ajv',
    'ajv-keywords',
    'animejs',
    'arg',
    'argparse',
    'async',
    'autoprefixer',
    'axios',
    'bcrypt',
    'bcryptjs',
    'better-sqlite3',
    'body-parser',
    'bootstrap',
    'boxen',
    'buffer',
    'bunyan',
    'c8',
    'callsites',
    'camelcase',
    'canvas',
    'chai',
    'chalk',
    'change-case',
    'chart.js',
    'cheerio',
    'class-transformer',
    'class-validator',
    'class-variance-authority',
    'cli-cursor',
    'cli-progress',
    'clsx',
    'color',
    'combined-stream',
    'commander',
    'compression',
    'concurrently',
    'config',
    'connect-redis',
    'content-type',
    'cookie',
    'cookie-parser',
    'copy-webpack-plugin',
    'cors',
    'cross-env',
    'cross-spawn',
    'css-loader',
    'css-tree',
    'csstype',
    'csv-parse',
    'csv-parser',
    'cypress',
    'd3',
    'date-fns',
    'date-fns-tz',
    'dayjs',
    'debug',
    'decimal.js',
    'deepmerge',
    'del',
    'delayed-stream',
    'destr',
    'destroy',
    'dotenv',
    'dotenv-expand',
    'drizzle-orm',
    'electron',
    'electron-builder',
    'encoding',
    'end-of-stream',
    'env-cmd',
    'esbuild',
    'eslint',
    'eslint-config-prettier',
    'eslint-plugin-import',
    'eslint-plugin-react',
    'eslint-plugin-react-hooks',
    'eslint-scope',
    'etag',
    'eventemitter3',
    'execa',
    'expo',
    'express',
    'express-rate-limit',
    'express-session',
    'express-validator',
    'fast-csv',
    'fast-glob',
    'fastify',
    'fastq',
    'figlet',
    'file-entry-cache',
    'file-type',
    'finalhandler',
    'firebase',
    'firebase-admin',
    'flat',
    'follow-redirects',
    'form-data',
    'formidable',
    'forwarded',
    'framer-motion',
    'fresh',
    'fs-extra',
    'get-stream',
    'glob',
    'globby',
    'got',
    'graphql',
    'graphql-request',
    'gray-matter',
    'gsap',
    'handlebars',
    'helmet',
    'html-encoding-sniffer',
    'html-webpack-plugin',
    'http-errors',
    'http-proxy-agent',
    'http-proxy-middleware',
    'https-proxy-agent',
    'humanize-duration',
    'husky',
    'i18n',
    'i18next',
    'iconv-lite',
    'immer',
    'import-fresh',
    'inquirer',
    'io-ts',
    'ioredis',
    'ip',
    'is-docker',
    'is-odd',
    'is-stream',
    'istanbul-lib-instrument',
    'jest',
    'jest-mock',
    'jimp',
    'jiti',
    'joi',
    'jose',
    'jotai',
    'jquery',
    'js-yaml',
    'jsdom',
    'json-schema-traverse',
    'json5',
    'jsonwebtoken',
    'keyv',
    'kleur',
    'knex',
    'koa',
    'koa-router',
    'ky',
    'kysely',
    'leaflet',
    'lerna',
    'level',
    'lint-staged',
    'listr2',
    'loader-utils',
    'lodash',
    'lodash-es',
    'log4js',
    'lottie-web',
    'lru-cache',
    'luxon',
    'mapbox-gl',
    'markdown-it',
    'marked',
    'meow',
    'merge-stream',
    'micromatch',
    'mime',
    'mimic-response',
    'mini-css-extract-plugin',
    'minimist',
    'minipass',
    'mitt',
    'mkdirp',
    'mocha',
    'moment',
    'mongodb',
    'mongoose',
    'mongoose-paginate-v2',
    'morgan',
    'ms',
    'mssql',
    'multer',
    'mysql2',
    'nanocolors',
    'nanoid',
    'nconf',
    'negotiator',
    'next',
    'next-auth',
    'nock',
    'node-addon-api',
    'node-cron',
    'node-fetch',
    'node-schedule',
    'nodemailer',
    'nodemon',
    'np',
    'nunjucks',
    'nuxt',
    'nx',
    'nyc',
    'object-hash',
    'objection',
    'on-finished',
    'open',
    'open-cli',
    'ora',
    'p-limit',
    'p-locate',
    'p-map',
    'p-queue',
    'p-retry',
    'parcel',
    'passport',
    'passport-jwt',
    'passport-local',
    'path-to-regexp',
    'pg',
    'pg-promise',
    'picocolors',
    'pinia',
    'pino',
    'pino-pretty',
    'playwright',
    'pluralize',
    'pm2',
    'portfinder',
    'postcss',
    'prettier',
    'pretty-bytes',
    'prisma',
    'prompts',
    'proxy-agent',
    'puppeteer',
    'qs',
    'queue-microtask',
    'ramda',
    'rate-limiter-flexible',
    'raw-body',
    'react',
    'react-dom',
    'react-hook-form',
    'react-i18next',
    'react-icons',
    'react-is',
    'react-markdown',
    'react-native',
    'react-query',
    'react-router',
    'react-router-dom',
    'react-select',
    'react-spring',
    'react-toastify',
    'readable-stream',
    'recoil',
    'redis',
    'redux',
    'redux-saga',
    'redux-thunk',
    'reflect-metadata',
    'rehype',
    'remark',
    'response-time',
    'restore-cursor',
    'retry',
    'rimraf',
    'rollup',
    'rotating-file-stream',
    'rxjs',
    'safe-buffer',
    'safer-buffer',
    'sass',
    'schema-utils',
    'semver',
    'send',
    'sequelize',
    'serve-favicon',
    'serve-static',
    'sharp',
    'shelljs',
    'shiki',
    'simple-git',
    'sinon',
    'slugify',
    'socket.io',
    'socket.io-client',
    'source-map-support',
    'sqlite3',
    'statuses',
    'storybook',
    'strip-json-comments',
    'style-loader',
    'styled-components',
    'superjson',
    'superstruct',
    'supertest',
    'svelte',
    'swagger-jsdoc',
    'swagger-ui-express',
    'swr',
    'tailwindcss',
    'tar-stream',
    'tedious',
    'terser',
    'three',
    'tiny-invariant',
    'ts-api-utils',
    'ts-node',
    'tsconfig-paths',
    'tslib',
    'tsup',
    'tsx',
    'turbo',
    'type-fest',
    'typeorm',
    'typescript',
    'underscore',
    'undici',
    'unified',
    'unpipe',
    'uuid',
    'validator',
    'vary',
    'vite',
    'vitest',
    'vue',
    'vue-router',
    'vuetify',
    'vuex',
    'web-vitals',
    'webpack',
    'webpack-cli',
    'webpack-dev-server',
    'webpack-merge',
    'whatwg-url',
    'winston',
    'winston-daily-rotate-file',
    'ws',
    'xss',
    'yaml',
    'yargs',
    'yocto-queue',
    'yup',
    'zod',
    'zone.js',
    'zustand',
  ];
  maxPackages = 600;
  // Injectable clock: tests pin the token cutoff without touching the date.
  now = () => new Date();
  queuedCount = 0;
  rateLimitDelay = 100;
  registry = 'https://registry.npmjs.org';
  versionFetchAttempts = 0;
  versionFetchConcurrency = 40;
  versionFetchFailures = 0;
  updateFailures = new Map();
}

export { PackageDiscoverer };

// Run if called directly
if (process.argv[1] === import.meta.filename) {
  try {
    const discoverer = new PackageDiscoverer();
    await discoverer.main();
  } catch (error) {
    console.error('Fatal error:', error);
    process.exit(1);
  }
}
