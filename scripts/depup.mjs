#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import chalk from 'chalk';
import { Command } from 'commander';
import ora from 'ora';
import pacote from 'pacote';
import semver from 'semver';

import { IMPORT_TEST_LIMIT, testImport } from './import-test.mjs';
import { enforcePublishGate, exitCodeFor } from './publish-gate.mjs';
import { publishReadme } from './publish-readme.mjs';
import { addSelfAlias } from './self-import.mjs';
import {
  judgeCandidate,
  ROOT_ONLY_FIELDS,
  withConsumerManifest,
  writeTestFiles,
} from './smoke-test.mjs';
import { resolveStageDirectory, stagePackage } from './staged-artifact.mjs';
import {
  buildSanitizedEnvironment,
  hasUnpublishedFailedRevision,
  isEntryPoint,
  isNonSemverSpecifier,
  isRegistryName,
  listPublishedFiles,
  pruneIntegrityEntries,
  removeReadmeCaseVariants,
  SMOKE_HARNESS,
  toScopedName,
} from './utilities.mjs';

const PACKAGE_JSON = 'package.json';
// Untrusted packages (and their transitive deps) must never run lifecycle
// scripts, so every install variant below is required to pass this flag.
const IGNORE_SCRIPTS = '--ignore-scripts';
// Keys that must never be used as property names on plain objects built from
// untrusted manifest data (prototype pollution).
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// Version / dist-tag / range suffix of a spec (no ':' or '/' so URLs, git
// and path forms cannot hide in it).
const SPEC_VERSION_PATTERN = /^[\w.+~-]+$/u;
// Cap for child-process output excerpts surfaced in warnings.
const OUTPUT_EXCERPT_LIMIT = 500;
const INSTALL_ERROR_LIMIT = 200;
// Process exit code when --test was requested and the package failed
// verification (nothing is published). Callers (workflow, cron) key off this
// to tell "package is broken" apart from infrastructure failures (exit 1).
// Mirrored in cron-sync.mjs / cron-discover.mjs, which deliberately do not
// import this module.
const EXIT_VERIFICATION_FAILED = 3;

// Where `npm bugs @depup/<name>` and the npm page send bug reports (issue 1243).
const BUG_REPORTS_URL = 'https://github.com/depup/npm/issues';

// Error raised after a failed --test run has been recorded in integrity.json.
// Identified by `exitCode` (the CLI entry point maps it to the process exit).
function createVerificationFailedError(message) {
  return Object.assign(new Error(message), {
    exitCode: EXIT_VERIFICATION_FAILED,
    name: 'VerificationFailedError',
  });
}

// Plain registry spec: `name` with an optional `@version|tag|range` suffix.
// Being a whitelist it rejects every form npm would resolve elsewhere (URLs,
// git+, file:, github:, npm:, link:, workspace:, user/repo shorthand, paths),
// whitespace/control characters and a leading '-'.
function isRegistrySpec(spec) {
  const versionIndex = spec.indexOf('@', 1);
  if (versionIndex === -1) {
    return isRegistryName(spec);
  }
  return (
    isRegistryName(spec.slice(0, versionIndex)) &&
    SPEC_VERSION_PATTERN.test(spec.slice(versionIndex + 1))
  );
}

class DepUp {
  async main() {
    const program = new Command();

    program
      .name('depup')
      .description('DepUp - Automated Package Factory')
      .version('1.0.0')
      .argument(
        '<package>',
        'npm package to process (e.g., lodash, express@5.0.0)',
      )
      .option('-b, --bump-deps', 'update all dependencies to latest versions')
      .option('-t, --test', 'test package functionality after processing')
      .option('-p, --publish', 'publish package to npm (requires NPM_TOKEN)')
      .option('--stage-only <dir>', 'stage for a publish-only job (no token)')
      .option('-d, --debug', 'enable debug mode')
      .option('--dry-run', 'show what would be done without making changes')
      .option(
        '--timeout <ms>',
        'timeout for operations in milliseconds',
        '300000',
      )
      .action(async (packageSpec, options) => {
        try {
          await this.processPackage(packageSpec, options);
        } catch (error) {
          console.error(chalk.red('Error:'), error.message);
          if (options.debug) {
            console.error(chalk.gray('Stack trace:'), error.stack);
          }
          process.exit(exitCodeFor(error));
        }
      });

    await program.parseAsync();
  }

  async processPackage(packageSpec, options) {
    const {
      bumpDeps: shouldBumpDeps,
      debug,
      dryRun,
      publish,
      stageOnly,
      test: shouldTest,
      timeout: rawTimeout,
    } = options;
    // --stage-only implies the publish step, deferred to a publish-only job.
    // Stage mode refuses to start while a publish credential is in the env.
    const shouldPublish = Boolean(publish || stageOnly);
    this.stageDirectory = resolveStageDirectory(stageOnly, process.env);
    this.publishPending = false;

    const timeout = Math.max(Number.parseInt(rawTimeout, 10) || 300_000, 1000);

    if (debug) {
      console.log(chalk.blue('Debug mode enabled'));
      console.log('Package spec:', packageSpec);
      console.log('Options:', options);
    }

    if (dryRun) {
      console.log(chalk.yellow('Dry run mode - no changes will be made'));
    }

    try {
      return await this.processPackageCore({
        debug,
        dryRun,
        packageSpec,
        shouldBumpDeps,
        shouldPublish,
        shouldTest,
        startedAt: Date.now(),
        timeout,
      });
    } catch (error) {
      console.error(chalk.red('Error processing package:'), error.message);
      if (debug) {
        console.error(chalk.gray('Stack trace:'), error.stack);
      }
      throw error;
    }
  }

  async processPackageCore(context) {
    const { dryRun, packageSpec, timeout } = context;

    if (!packageSpec || typeof packageSpec !== 'string') {
      throw new Error('Package spec is required');
    }

    // Validate package spec before any filesystem or network operations
    this.validatePackageSpec(packageSpec);

    const manifest = await this.fetchManifest(packageSpec, timeout);
    const { baseVersion, packageDirectory, packageName, scopedName } =
      this.validateManifest(manifest, packageSpec);

    console.log(
      chalk.cyan(`Processing ${packageName}@${baseVersion} -> ${scopedName}`),
    );

    const versionDirectory = path.join(packageDirectory, baseVersion);

    if (dryRun) {
      console.log(chalk.yellow(`Would create directory: ${versionDirectory}`));
      return;
    }

    await fs.mkdir(versionDirectory, { recursive: true });
    const revision = await this.determineRevision(versionDirectory);
    const targetDirectory = path.join(versionDirectory, `rev-${revision}`);

    await this.downloadPackage(packageSpec, targetDirectory, timeout);

    await this.removeNpmrc(targetDirectory);

    const packageJson = await this.preparePackageJson(
      targetDirectory,
      scopedName,
      baseVersion,
      revision,
      packageName,
    );

    const bumpResult = await this.maybeBumpDeps(
      context,
      targetDirectory,
      packageJson,
    );
    await fs.writeFile(
      path.join(targetDirectory, PACKAGE_JSON),
      JSON.stringify(packageJson, undefined, 2),
    );

    const testResult = await this.maybeTest(
      {
        ...context,
        bumpResult,
        packageName,
        upstreamSpec: `${packageName}@${baseVersion}`,
      },
      targetDirectory,
      scopedName,
      packageJson,
    );

    // After the test: a package that only works with some bumps held leaves
    // bumpResult and packageJson describing what is really applied.
    const changesData = await this.writeChangesJson(
      bumpResult,
      targetDirectory,
    );

    await this.preparePublishArtifacts({
      baseVersion,
      changesData,
      packageJson,
      packageName,
      targetDirectory,
      testResult,
    });

    await this.publishAndFinalize({
      ...context,
      baseVersion,
      bumpResult,
      changesData,
      packageDirectory,
      packageJson,
      packageName,
      revision,
      scopedName,
      targetDirectory,
      testResult,
    });

    // Raised only after publishAndFinalize recorded the failed revision, so
    // integrity.json never loses the failure.
    if (testResult === 'failed') {
      throw createVerificationFailedError(
        `Verification failed for ${scopedName}@${packageJson.version}; not published`,
      );
    }
  }

  // Reject path traversal, characters not valid in npm package specs and any
  // spec that is not a plain registry `name[@version|tag]` reference.
  validatePackageSpec(packageSpec) {
    // @depup is our own publish scope; re-processing it double-prefixes the name.
    if (
      packageSpec.includes('..') ||
      /^@depup\//iu.test(packageSpec) ||
      /[;`$|><\\{}[\]!#%^&*()='"]/u.test(packageSpec) ||
      !isRegistrySpec(packageSpec)
    ) {
      throw new Error(`Invalid package spec format: ${packageSpec}`);
    }
  }

  validateManifest(manifest, packageSpec) {
    const packageName = manifest.name;
    const baseVersion = manifest.version;

    if (!packageName || !baseVersion) {
      throw new Error(
        `Incomplete manifest for ${packageSpec}: name=${packageName}, version=${baseVersion}`,
      );
    }

    if (!semver.valid(baseVersion)) {
      throw new Error(
        `Invalid version in manifest for ${packageSpec}: ${baseVersion} is not valid semver`,
      );
    }

    if (RESERVED_KEYS.has(baseVersion) || RESERVED_KEYS.has(packageName)) {
      throw new Error(`Invalid manifest data: reserved key detected`);
    }

    const packagesRoot = path.resolve(process.cwd(), 'packages');
    const packageDirectory = path.join(packagesRoot, packageName);
    if (!packageDirectory.startsWith(packagesRoot + path.sep)) {
      throw new Error(
        `Path traversal detected in manifest name: ${packageName}`,
      );
    }

    // Validate version for path traversal (comes from registry, could be tampered)
    const versionDirectory = path.join(packageDirectory, baseVersion);
    if (!versionDirectory.startsWith(packageDirectory + path.sep)) {
      throw new Error(
        `Path traversal detected in manifest version: ${baseVersion}`,
      );
    }

    return {
      baseVersion,
      packageDirectory,
      packageName,
      scopedName: toScopedName(packageName),
    };
  }

  async publishAndFinalize(parameters) {
    const {
      baseVersion,
      bumpResult,
      changesData,
      debug,
      packageDirectory,
      packageJson,
      packageName,
      revision,
      scopedName,
      shouldPublish,
      targetDirectory,
      testResult,
    } = parameters;

    let published = false;
    let publishError;
    try {
      published = await this.handlePublishStep({
        ...parameters,
        dependenciesUpdated: bumpResult.updatedCount,
      });
    } catch (error) {
      publishError = error;
    }

    try {
      await this.finalizePackage({
        baseVersion,
        changesData,
        debug,
        packageDirectory,
        packageJson,
        packageName,
        // A staged package is not published yet: record it as failed
        // (unconfirmed) until the publish-only job confirms it.
        publishDidFail: Boolean(publishError || this.publishPending),
        published,
        revision,
        scopedName,
        shouldPublish,
        targetDirectory,
        testResult,
      });
    } catch (finalizeError) {
      if (publishError) {
        // Keep both failures inspectable via `errors` (publish first).
        throw new AggregateError(
          [publishError, finalizeError],
          `Publish failed (${publishError.message}) and finalization also failed`,
          { cause: finalizeError },
        );
      }
      throw finalizeError;
    }

    if (publishError) {
      throw publishError;
    }
  }

  // Remove .npmrc from extracted package -- a malicious .npmrc could
  // redirect `npm publish` to an attacker-controlled registry and leak
  // NPM_TOKEN. `force` already ignores a missing file, so any error here is
  // real (EPERM, EBUSY, ...) and must abort rather than publish with it.
  async removeNpmrc(targetDirectory) {
    await fs.rm(path.join(targetDirectory, '.npmrc'), { force: true });
  }

  async preparePackageJson(
    targetDirectory,
    scopedName,
    baseVersion,
    revision,
    originalName,
  ) {
    const packageJsonPath = path.join(targetDirectory, PACKAGE_JSON);
    let packageJson;
    try {
      packageJson = JSON.parse(await fs.readFile(packageJsonPath));
    } catch (error) {
      throw new Error(`Failed to parse ${packageJsonPath}: ${error.message}`, {
        cause: error,
      });
    }
    packageJson.name = scopedName;
    packageJson.version = `${baseVersion}-depup.${revision}`;

    // Remove fields that would cause publish to fail or go to wrong registry
    delete packageJson.publishConfig;
    delete packageJson.private;
    for (const field of ROOT_ONLY_FIELDS) {
      delete packageJson[field];
    }

    // Remove dangerous lifecycle scripts from original package
    if (packageJson.scripts) {
      const dangerousScripts = [
        'preinstall',
        'install',
        'postinstall',
        'preuninstall',
        'postuninstall',
        'prepublish',
        'prepublishOnly',
        'publish',
        'postpublish',
        'prepack',
        'postpack',
        'prepare',
      ];
      for (const script of dangerousScripts) {
        delete packageJson.scripts[script];
      }
    }

    if (Array.isArray(packageJson.files)) {
      packageJson.files = listPublishedFiles(packageJson);
    }

    // Bugs in a bumped copy are ours: the original project must not get the
    // reports. Author, license and repository stay, as credit and source.
    packageJson.bugs = { url: BUG_REPORTS_URL };

    // Description: append context instead of prepending a tag nobody recognizes
    packageJson.description = packageJson.description
      ? `${packageJson.description} (with updated dependencies)`
      : `${originalName} with all dependencies updated to latest`;

    // Keywords: include terms people actually search for
    const existingKeywords = Array.isArray(packageJson.keywords)
      ? packageJson.keywords
      : [];
    const depupKeywords = [
      originalName,
      'depup',
      'updated-dependencies',
      'security',
      'latest',
      'patched',
    ];
    packageJson.keywords = [
      ...new Set([...depupKeywords, ...existingKeywords]),
    ];

    return packageJson;
  }

  async maybeBumpDeps(context, targetDirectory, packageJson) {
    if (!context.shouldBumpDeps) {
      return { changes: [], updatedCount: 0 };
    }
    return this.bumpDependencies(
      targetDirectory,
      packageJson,
      context.debug,
      context.timeout,
    );
  }

  async writeChangesJson(bumpResult, targetDirectory) {
    const changesData = {
      bumped: {},
      timestamp: new Date().toISOString(),
      totalUpdated: 0,
    };
    for (const change of bumpResult.changes || []) {
      if (!RESERVED_KEYS.has(change.depName)) {
        changesData.bumped[change.depName] = {
          from: change.from,
          to: change.to,
        };
      }
    }
    changesData.totalUpdated = Object.keys(changesData.bumped).length;
    if (Object.keys(bumpResult.held ?? {}).length > 0) {
      changesData.held = bumpResult.held;
    }
    if (bumpResult.originalVersionIn) {
      changesData.originalVersionIn = bumpResult.originalVersionIn;
    }
    await fs.writeFile(
      path.join(targetDirectory, 'changes.json'),
      JSON.stringify(changesData, undefined, 2),
    );
    return changesData;
  }

  async maybeTest(context, targetDirectory, scopedName, packageJson) {
    if (!context.shouldTest) {
      return 'skipped';
    }
    this.originalName = context.packageName;
    const { needsSelf, verdict } = await judgeCandidate(this, context, {
      bumpResult: context.bumpResult,
      packageJson,
      scopedName,
      targetDirectory,
    });
    if (needsSelf) {
      addSelfAlias(packageJson, context.packageName);
    }
    return verdict;
  }

  async fetchManifest(packageSpec, timeout) {
    const spinner = ora('Fetching package manifest...').start();
    try {
      const manifest = await this.retryWithBackoff(
        (remaining) =>
          Promise.race([
            pacote.manifest(packageSpec),
            this.rejectAfterTimeout(
              'Timeout fetching package manifest',
              remaining > 0 ? Math.max(remaining, 5000) : timeout,
            ),
          ]),
        { attempts: 3, baseDelay: 1000, totalTimeout: timeout },
      );
      spinner.succeed('Package manifest fetched');
      return manifest;
    } catch (error) {
      spinner.fail('Failed to fetch package manifest');
      if (error.message.includes('Timeout')) {
        throw new Error(`Operation timed out after ${timeout}ms`, {
          cause: error,
        });
      }
      throw error;
    }
  }

  async determineRevision(versionDirectory) {
    try {
      const entries = await fs.readdir(versionDirectory, {
        withFileTypes: true,
      });
      const revs = entries
        .filter((entry) => entry.isDirectory() && /^rev-\d+$/u.test(entry.name))
        .map((entry) => Number.parseInt(entry.name.replace('rev-', ''), 10));
      if (revs.length > 0) {
        let maxRev = 0;
        for (const rev of revs) {
          maxRev = Math.max(maxRev, rev);
        }
        return maxRev + 1;
      }
    } catch {
      // ignore - directory may not have revisions yet
    }
    return 0;
  }

  async downloadPackage(packageSpec, targetDirectory, timeout) {
    const spinner = ora('Downloading and extracting package...').start();
    try {
      await this.retryWithBackoff(
        (remaining) =>
          Promise.race([
            pacote.extract(packageSpec, targetDirectory),
            this.rejectAfterTimeout(
              'Timeout downloading package',
              remaining > 0 ? Math.max(remaining, 10_000) : timeout,
            ),
          ]),
        { attempts: 3, baseDelay: 2000, totalTimeout: timeout },
      );
      spinner.succeed('Package downloaded and extracted');
    } catch (error) {
      spinner.fail('Failed to download package');
      throw error;
    }
  }

  async handlePublishStep(context) {
    const {
      baseVersion,
      debug,
      dependenciesUpdated,
      packageDirectory,
      packageJson,
      revision,
      scopedName,
      shouldPublish,
      targetDirectory,
      testResult,
    } = context;

    if (!shouldPublish) {
      return false;
    }

    // A package that failed the requested smoke/import test is never published.
    if (testResult === 'failed') {
      console.error(
        chalk.red(
          `Not publishing ${scopedName}@${packageJson.version}: verification failed`,
        ),
      );
      return false;
    }

    const shouldPublishThis =
      revision === 0 ||
      dependenciesUpdated > 0 ||
      (await hasUnpublishedFailedRevision(packageDirectory, baseVersion));
    if (shouldPublishThis) {
      await this.runPublishGate(targetDirectory);
      await this.publishPackage(
        targetDirectory,
        scopedName,
        packageJson.version,
        debug,
      );
      return true;
    }

    console.log(
      chalk.yellow(
        `Skipping publish: No dependencies were updated for ${scopedName}@${packageJson.version}`,
      ),
    );
    return false;
  }

  // Fail-closed security gate: throws PublishGateError (exit code 4) unless
  // the package passes, so nothing below it is reached for a blocked package.
  runPublishGate(targetDirectory) {
    return enforcePublishGate(targetDirectory);
  }

  async safeGenerateReadme(packageName, debug) {
    try {
      await this.generateReadme(packageName);
    } catch (error) {
      if (debug) {
        console.warn(
          chalk.yellow(`Could not generate README: ${error.message}`),
        );
      }
    }
  }

  rejectAfterTimeout(message, timeout) {
    return new Promise((_resolve, reject) => {
      const timerId = setTimeout(() => reject(new Error(message)), timeout);
      timerId.unref();
    });
  }

  async retryWithBackoff(
    operation,
    { attempts = 3, baseDelay = 1000, totalTimeout = 0 } = {},
  ) {
    let lastError;
    const startTime = Date.now();
    for (let attempt = 0; attempt < attempts; attempt++) {
      const elapsed = Date.now() - startTime;
      const remaining = totalTimeout > 0 ? totalTimeout - elapsed : 0;
      // An exhausted budget must not grant later attempts a fresh full
      // timeout (callers treat remaining <= 0 as "no budget configured").
      if (totalTimeout > 0 && remaining <= 0 && lastError) {
        break;
      }
      try {
        return await operation(remaining);
      } catch (error) {
        lastError = error;
        if (attempt < attempts - 1) {
          const delay = baseDelay * 2 ** attempt * (0.5 + Math.random());
          await new Promise((resolve) => {
            setTimeout(resolve, delay);
          });
        }
      }
    }
    throw lastError;
  }

  async bumpDependencies(
    packageDirectory,
    packageJson,
    debug = false,
    timeout = 300_000,
  ) {
    const spinner = ora('Bumping dependencies...').start();

    if (!packageJson.dependencies) {
      spinner.succeed('No dependencies to update');
      return { changes: [], updatedCount: 0 };
    }

    const changes = [];
    let errorCount = 0;
    const depBatchSize = 10;
    const entries = Object.entries(packageJson.dependencies);

    for (let index = 0; index < entries.length; index += depBatchSize) {
      const batch = entries.slice(index, index + depBatchSize);
      const results = await Promise.allSettled(
        batch.map(([depName, currentVersion]) =>
          this.updateSingleDependency(
            depName,
            currentVersion,
            packageJson,
            debug,
            timeout,
          ),
        ),
      );

      for (const result of results) {
        if (
          result.status === 'fulfilled' &&
          result.value.result === 'updated'
        ) {
          changes.push({
            depName: result.value.depName,
            from: result.value.from,
            to: result.value.to,
          });
        } else if (
          result.status === 'rejected' ||
          (result.status === 'fulfilled' && result.value.result === 'error')
        ) {
          errorCount++;
        }
      }
    }

    const updatedCount = changes.length;
    if (updatedCount > 0) {
      spinner.succeed(`Updated ${updatedCount} dependencies`);
    } else {
      spinner.succeed('No dependencies to update');
    }
    if (errorCount > 0) {
      console.warn(chalk.yellow(`Failed to update ${errorCount} dependencies`));
    }
    return { changes, updatedCount };
  }

  isValidDependencyName(depName) {
    return isRegistryName(depName) && !RESERVED_KEYS.has(depName);
  }

  async updateSingleDependency(
    depName,
    currentVersion,
    packageJson,
    debug,
    timeout,
  ) {
    try {
      // depName comes from the untrusted package.json: a key such as
      // `foo@http://host/x.tgz#` would make pacote fetch an arbitrary URL.
      if (!this.isValidDependencyName(depName)) {
        if (debug) {
          console.log(
            chalk.gray(`  Skipping dependency with invalid name: ${depName}`),
          );
        }
        return { result: 'skipped' };
      }

      if (isNonSemverSpecifier(currentVersion)) {
        return { result: 'skipped' };
      }

      const cleanCurrentVersion = semver.coerce(currentVersion)?.version;
      if (!cleanCurrentVersion) {
        return { result: 'skipped' };
      }

      const latestManifest = await this.retryWithBackoff(
        () =>
          Promise.race([
            pacote.manifest(`${depName}@latest`),
            this.rejectAfterTimeout(
              'Timeout fetching dependency',
              Math.min(timeout / 30, 3000),
            ),
          ]),
        { attempts: 2, baseDelay: 500 },
      );
      const latestVersion = latestManifest.version;
      if (!latestVersion) {
        return { result: 'skipped' };
      }

      if (!semver.gt(latestVersion, cleanCurrentVersion)) {
        return { result: 'unchanged' };
      }

      if (debug) {
        console.log(
          chalk.gray(`  ${depName}: ${currentVersion} -> ${latestVersion}`),
        );
      }

      if (packageJson.dependencies && packageJson.dependencies[depName]) {
        packageJson.dependencies[depName] = `^${latestVersion}`;
      }

      return {
        depName,
        from: currentVersion,
        result: 'updated',
        to: `^${latestVersion}`,
      };
    } catch (error) {
      const errorMessage = error.message || error.toString() || 'Unknown error';
      if (debug) {
        console.warn(
          chalk.yellow(`  Could not update ${depName}: ${errorMessage}`),
        );
      }
      return { result: 'error' };
    }
  }

  async testPackage(
    packageDirectory,
    packageName,
    debug = false,
    timeout = 300_000,
  ) {
    const spinner = ora('Testing package...').start();
    this.lastRuns = undefined;
    let installed = false;

    try {
      installed = await this.installProductionDeps(
        packageDirectory,
        debug,
        timeout,
      );
      const result = await this.runTestInTempDir(
        packageDirectory,
        packageName,
        debug,
        timeout,
      );
      spinner.succeed('Package test passed');
      this.lastTest = { ...this.lastRuns, installed };
      return result;
    } catch (error) {
      spinner.fail('Package test failed');
      // A test project that never installed says nothing about the package.
      installed &&= this.testDepsInstalled !== false;
      this.lastTest = { ...this.lastRuns, installed };
      if (debug) {
        console.error(chalk.red('Test error:'), error.message);
        if (error.stack) {
          console.error(chalk.gray('Stack trace:'), error.stack);
        }
      }
      return false;
    }
  }

  async installProductionDeps(packageDirectory, debug, timeout) {
    const installSpinner = ora('Installing package dependencies...').start();
    if (debug) {
      installSpinner.stop();
    }

    const success = await withConsumerManifest(packageDirectory, () =>
      this.tryInstallMethods(
        this.getProductionInstallMethods(),
        packageDirectory,
        debug,
        timeout,
      ),
    );

    if (success) {
      installSpinner.succeed('Dependencies installed');
    } else {
      installSpinner.warn('Dependency installation failed, but continuing...');
      if (debug) {
        console.log(
          chalk.yellow(
            '  Note: Some dependencies may not be fully installed due to conflicts',
          ),
        );
      }
    }
    return success;
  }

  // Add the peers a consumer would get to what is installed already. Resolving
  // everything again with --force would do it too, but takes a minute for gatsby.
  installPeers(packageDirectory, peers, debug, timeout) {
    const [, legacyPeerDeps] = this.getProductionInstallMethods();
    return withConsumerManifest(
      packageDirectory,
      () =>
        this.tryInstallMethods(
          [legacyPeerDeps],
          packageDirectory,
          debug,
          timeout,
        ),
      peers,
    );
  }

  // Every variant below MUST include --ignore-scripts: these installs run
  // against untrusted third-party packages while NPM_TOKEN is present in
  // the environment, so lifecycle scripts must never execute here.
  getProductionInstallMethods() {
    return [
      ['npm', ['install', '--omit=dev', IGNORE_SCRIPTS]],
      ['npm', ['install', '--omit=dev', '--legacy-peer-deps', IGNORE_SCRIPTS]],
      ['npm', ['install', '--omit=dev', '--force', IGNORE_SCRIPTS]],
    ];
  }

  // Copy of process.env for subprocesses: credential variables and the GitHub
  // Actions workflow-command files are removed (see utilities.mjs), so
  // untrusted package code can neither read a token nor poison later
  // workflow steps. Returns a fresh object -- never mutates process.env.
  buildSanitizedInstallEnvironment() {
    return buildSanitizedEnvironment(process.env);
  }

  tryInstallMethods(methods, directory, debug, timeout) {
    const sanitizedEnvironment = this.buildSanitizedInstallEnvironment();
    let lastError;

    for (const [command, commandArguments] of methods) {
      try {
        execFileSync(command, commandArguments, {
          cwd: directory,
          env: sanitizedEnvironment,
          stdio: debug ? 'inherit' : 'pipe',
          timeout: Math.min(timeout / 4, 60_000),
        });
        return true;
      } catch (error) {
        lastError = error;
        if (debug) {
          console.log(
            chalk.yellow(
              `  Install method failed: ${command} ${commandArguments.join(' ')}`,
            ),
          );
        }
      }
    }
    if (lastError) {
      console.warn(
        chalk.yellow(
          `  All ${methods.length} install methods failed in ${path.basename(directory)}: ${this.truncate(lastError.message, INSTALL_ERROR_LIMIT)}`,
        ),
      );
    }
    return false;
  }

  // Collapse whitespace so multi-line child-process errors stay one line.
  truncate(value, limit) {
    const text = String(value ?? '')
      .replaceAll(/\s+/gu, ' ')
      .trim();
    return text.length > limit ? `${text.slice(0, limit)}...` : text;
  }

  async runTestInTempDir(packageDirectory, packageName, debug, timeout) {
    const testDirectory = path.join(packageDirectory, '.test-temp');
    await fs.mkdir(testDirectory, { recursive: true });

    try {
      await this.writeTestFiles(testDirectory, packageDirectory, packageName);
      await this.installTestDeps(testDirectory, debug, timeout);
      this.lastRuns = await testImport({
        directory: packageDirectory,
        installPeers: (peers) =>
          this.installPeers(packageDirectory, peers, debug, timeout),
        originalName: this.originalName,
        run: () => this.executeImportTest(testDirectory, debug, timeout),
      });
      const { alone, linked } = this.lastRuns;
      if (!alone.passed && !linked?.passed) {
        throw alone.error;
      }
      return true;
    } finally {
      await this.cleanupDirectory(testDirectory, debug);
    }
  }

  writeTestFiles(testDirectory, packageDirectory, packageName) {
    return writeTestFiles(testDirectory, packageDirectory, packageName);
  }

  async installTestDeps(testDirectory, debug, timeout) {
    const testInstallSpinner = ora('Installing test dependencies...').start();
    if (debug) {
      testInstallSpinner.stop();
    }

    const success = this.tryInstallMethods(
      this.getTestInstallMethods(),
      testDirectory,
      debug,
      timeout,
    );

    this.testDepsInstalled = success;
    if (success) {
      testInstallSpinner.succeed('Test dependencies installed');
    } else {
      testInstallSpinner.warn(
        'Test dependency installation failed, but continuing...',
      );
      if (debug) {
        console.log(
          chalk.yellow('  Note: Test may fail due to dependency conflicts'),
        );
      }
    }
  }

  // Every variant below MUST include --ignore-scripts: these installs run
  // against untrusted third-party packages while NPM_TOKEN is present in
  // the environment, so lifecycle scripts must never execute here.
  getTestInstallMethods() {
    return [
      ['npm', ['install', IGNORE_SCRIPTS]],
      ['npm', ['install', '--legacy-peer-deps', IGNORE_SCRIPTS]],
      ['npm', ['install', '--force', IGNORE_SCRIPTS]],
    ];
  }

  async executeImportTest(testDirectory, debug, timeout) {
    const testRunSpinner = ora('Running import test...').start();
    if (debug) {
      testRunSpinner.stop();
    }
    try {
      // test.mjs imports untrusted package code: run it without the tokens.
      execFileSync('node', ['test.mjs'], {
        cwd: testDirectory,
        env: this.buildSanitizedInstallEnvironment(),
        stdio: debug ? 'inherit' : 'pipe',
        timeout: Math.min(timeout / 4, IMPORT_TEST_LIMIT),
      });
      testRunSpinner.succeed('Import test passed');
    } catch (error) {
      testRunSpinner.fail('Import test failed');
      // With stdio 'pipe' the child's output is otherwise lost; surface an
      // excerpt (inherit mode already streamed it to the terminal).
      const excerpt = this.truncate(
        error.stderr?.toString() || error.stdout?.toString(),
        OUTPUT_EXCERPT_LIMIT,
      );
      if (excerpt) {
        console.warn(chalk.yellow(`  Import test output: ${excerpt}`));
      }
      throw error;
    }
  }

  async cleanupAfterPublish(targetDirectory, debug) {
    try {
      const entries = await fs.readdir(targetDirectory, {
        withFileTypes: true,
      });
      const keepFiles = new Set(['changes.json', PACKAGE_JSON]);
      for (const entry of entries) {
        if (!keepFiles.has(entry.name)) {
          await fs.rm(path.join(targetDirectory, entry.name), {
            force: true,
            recursive: true,
          });
        }
      }
      if (debug) {
        console.log(chalk.gray('  Cleaned up rev directory'));
      }
    } catch (error) {
      if (debug) {
        console.warn(chalk.yellow(`  Cleanup warning: ${error.message}`));
      }
    }
  }

  async cleanupDirectory(directory, debug) {
    try {
      await fs.rm(directory, { force: true, recursive: true });
    } catch (error) {
      if (debug) {
        console.warn(chalk.yellow(`Cleanup failed: ${error.message}`));
      }
    }
  }

  async publishPackage(packageDirectory, packageName, version, debug = false) {
    if (this.stageDirectory) {
      await this.removeNpmrc(packageDirectory);
      await stagePackage({
        packageDirectory,
        stageDirectory: this.stageDirectory,
      });
      this.publishPending = true;
      return;
    }
    const spinner = ora(`Publishing ${packageName}@${version}...`).start();
    if (debug) {
      spinner.stop();
    }

    try {
      this.validateNpmToken();
      // The import test ran untrusted package code after the first removal
      // (processPackageCore); it can have re-planted a .npmrc that redirects
      // `npm publish`, and with it NPM_TOKEN, to another registry.
      await this.removeNpmrc(packageDirectory);
      this.installBuildDeps(packageDirectory, debug);
      this.executePublish(packageDirectory, version, debug);
      spinner.succeed(`Published ${packageName}@${version}`);
    } catch (error) {
      spinner.fail(`Failed to publish ${packageName}@${version}`);
      // handlePublishError returns for EPUBLISHCONFLICT, throws for real errors
      this.handlePublishError(error, packageName, version, debug);
    }
  }

  validateNpmToken() {
    if (!process.env.NPM_TOKEN) {
      throw new Error(
        'NPM_TOKEN environment variable is required for publishing',
      );
    }
  }

  installBuildDeps(packageDirectory, debug) {
    if (debug) {
      console.log('Installing devDependencies for build tools...');
    }
    try {
      execFileSync('npm', ['install', IGNORE_SCRIPTS], {
        cwd: packageDirectory,
        env: this.buildSanitizedInstallEnvironment(),
        stdio: debug ? 'inherit' : 'pipe',
        timeout: 60_000,
      });
    } catch (error) {
      console.warn(`Build dependency install failed: ${error.message}`);
    }
  }

  executePublish(packageDirectory, version, debug) {
    const prereleaseIds = semver.prerelease(version);
    const isPrerelease = prereleaseIds !== null;
    const isDepupVersion = this.isDepupPrereleaseVersion(prereleaseIds);

    // --ignore-scripts: publish/postpublish hooks would otherwise run with
    // NODE_AUTH_TOKEN in the environment.
    const publishArguments = ['publish', '--access', 'public', IGNORE_SCRIPTS];
    if (isDepupVersion) {
      publishArguments.push('--tag', 'latest');
    } else if (isPrerelease) {
      publishArguments.push('--tag', 'beta');
    }

    if (debug && isDepupVersion) {
      console.log(chalk.gray(`  Publishing depup version with 'latest' tag`));
    } else if (debug && isPrerelease) {
      console.log(chalk.gray(`  Publishing as prerelease with 'beta' tag`));
    }

    execFileSync('npm', publishArguments, {
      cwd: packageDirectory,
      // The publish token is the only credential npm receives.
      env: {
        ...this.buildSanitizedInstallEnvironment(),
        NODE_AUTH_TOKEN: process.env.NPM_TOKEN,
      },
      // npm's verbose output for a large package can exceed the 1 MiB
      // default and make a successful publish fail with ENOBUFS.
      maxBuffer: 64 * 1024 * 1024,
      stdio: debug ? 'inherit' : 'pipe',
      timeout: 120_000,
    });
  }

  handlePublishError(error, packageName, version, debug) {
    const errorMessage = error.message || error.toString() || 'Unknown error';
    if (debug) {
      console.error(chalk.red('Publish error:'), errorMessage);
      if (error.stack) {
        console.error(chalk.gray('Stack trace:'), error.stack);
      }
    }

    // EPUBLISHCONFLICT or "already exists" means another shard published
    // this version -- treat as success, not failure.
    if (this.isAlreadyPublishedError(error)) {
      console.log(
        chalk.yellow(
          `Version ${packageName}@${version} already published (concurrent shard)`,
        ),
      );
      return;
    }

    const scopeError =
      errorMessage.includes('Scope not found') ||
      errorMessage.includes('is not in this registry');

    if (scopeError) {
      const scopeMatch = packageName.match(/^@([^/]+)/u);
      if (scopeMatch) {
        const scopeName = scopeMatch[1];
        throw new Error(
          `Failed to publish ${packageName}@${version}: The npm scope '@${scopeName}' does not exist. Please create the organization at https://www.npmjs.com/org/create and add the NPM_TOKEN with proper permissions.`,
          { cause: error },
        );
      }
    }

    throw new Error(
      `Failed to publish ${packageName}@${version}: ${errorMessage}`,
      { cause: error },
    );
  }

  isDepupPrereleaseVersion(prereleaseIds) {
    if (!Array.isArray(prereleaseIds)) {
      return false;
    }
    return prereleaseIds.some(
      (id) =>
        id === 'depup' || (typeof id === 'string' && id.endsWith('-depup')),
    );
  }

  isAlreadyPublishedError(error) {
    // Walk the cause chain to find the actual npm error (depth-limited)
    let current = error;
    let depth = 0;
    while (current && depth < 10) {
      const message = current.message || '';
      const stderr = current.stderr?.toString?.() || '';
      const code = current.code || '';
      const combined = `${message} ${stderr} ${code}`;
      if (
        combined.includes('EPUBLISHCONFLICT') ||
        combined.includes('cannot publish over the previously published') ||
        combined.includes('You cannot publish over the previously published')
      ) {
        return true;
      }
      current = current.cause;
      depth++;
    }
    return false;
  }

  async updateIntegrityData(
    packageDirectory,
    baseVersion,
    revision,
    version,
    { changes, depsUpdated, held, smokeTest, status = 'published' } = {},
  ) {
    const integrityFile = path.join(packageDirectory, 'integrity.json');

    let integrityData = {};
    try {
      const data = await fs.readFile(integrityFile);
      const parsed = JSON.parse(data);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed)
      ) {
        integrityData = parsed;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        // Corrupt JSON -- backup before overwriting
        console.warn(`Warning: corrupt integrity.json: ${error.message}`);
        try {
          await fs.copyFile(integrityFile, `${integrityFile}.bak`);
        } catch {
          // Best effort backup
        }
      }
    }

    if (
      typeof integrityData[baseVersion] !== 'object' ||
      integrityData[baseVersion] === null
    ) {
      integrityData[baseVersion] = {};
    }

    integrityData[baseVersion][revision] = {
      changes: changes || {},
      depsUpdated: depsUpdated || 0,
      harness: SMOKE_HARNESS,
      ...(held && { held }),
      smokeTest: smokeTest || 'skipped',
      status,
      timestamp: new Date().toISOString(),
      version,
    };

    await fs.writeFile(
      integrityFile,
      JSON.stringify(integrityData, undefined, 2),
    );
  }

  async generateReadme(packageName) {
    try {
      execFileSync('node', ['scripts/generate-readme.mjs', packageName], {
        cwd: process.cwd(),
        stdio: 'pipe',
        timeout: 30_000,
      });
    } catch (error) {
      throw new Error(`Failed to generate README: ${error.message}`, {
        cause: error,
      });
    }
  }

  async finalizePackage(context) {
    const {
      baseVersion,
      changesData,
      debug,
      packageDirectory,
      packageJson,
      packageName,
      publishDidFail,
      published,
      revision,
      scopedName,
      shouldPublish,
      targetDirectory,
      testResult,
    } = context;

    // Clean up rev directory when this invocation owns publish responsibility.
    // When shouldPublish is false, the caller may need the files (e.g., the
    // security pipeline publishes externally after scanning the rev directory).
    if (shouldPublish) {
      await this.cleanupAfterPublish(targetDirectory, debug);
    }

    await this.updateIntegrityData(
      packageDirectory,
      baseVersion,
      revision,
      packageJson.version,
      {
        changes: changesData.bumped,
        depsUpdated: changesData.totalUpdated || 0,
        held: changesData.held,
        smokeTest: testResult || 'skipped',
        status: this.getPublishStatus(
          shouldPublish,
          published,
          publishDidFail,
          testResult === 'failed',
        ),
      },
    );

    // Prune old revisions to prevent unbounded git growth
    const versionDirectory = path.dirname(targetDirectory);
    await this.pruneOldRevisions(versionDirectory, debug);

    await this.safeGenerateReadme(packageName, debug);
    console.log(
      chalk.green(
        `Prepared ${scopedName}@${packageJson.version} in ${targetDirectory}`,
      ),
    );
  }

  async pruneOldRevisions(versionDirectory, debug, keepCount = 5) {
    try {
      const entries = await fs.readdir(versionDirectory, {
        withFileTypes: true,
      });
      const revDirectories = entries
        .filter((entry) => entry.isDirectory() && /^rev-\d+$/u.test(entry.name))
        .map((entry) => ({
          name: entry.name,
          number: Number.parseInt(entry.name.split('-')[1], 10),
        }))
        .toSorted((a, b) => a.number - b.number);

      if (revDirectories.length <= keepCount) {
        return;
      }

      const toRemove = revDirectories.slice(0, -keepCount);
      const removed = [];
      try {
        for (const directory of toRemove) {
          await fs.rm(path.join(versionDirectory, directory.name), {
            force: true,
            recursive: true,
          });
          removed.push(String(directory.number));
          if (debug) {
            console.log(chalk.gray(`  Pruned old revision: ${directory.name}`));
          }
        }
      } finally {
        // Also prune corresponding integrity.json entries so they don't
        // accumulate stale data for revisions that no longer exist on disk.
        // Runs even when a later rm threw, for the revisions actually removed.
        await this.pruneIntegrityEntries(
          path.dirname(versionDirectory),
          path.basename(versionDirectory),
          removed,
        );
      }
    } catch (error) {
      // Non-fatal -- pruning failure shouldn't block processing
      console.warn(
        chalk.yellow(
          `Warning: could not fully prune old revisions in ${versionDirectory}: ${error.message}`,
        ),
      );
    }
  }

  pruneIntegrityEntries(packageDirectory, versionKey, revisionKeys) {
    return pruneIntegrityEntries(packageDirectory, versionKey, revisionKeys);
  }

  async preparePublishArtifacts(context) {
    const {
      baseVersion,
      changesData,
      packageJson,
      packageName,
      targetDirectory,
      testResult,
    } = context;

    packageJson.depup = {
      changes: changesData.bumped || {},
      depsUpdated: changesData.totalUpdated || 0,
      ...(changesData.held && { held: changesData.held }),
      originalPackage: packageName,
      originalVersion: baseVersion,
      processedAt: new Date().toISOString(),
      smokeTest: testResult,
    };

    await fs.writeFile(
      path.join(targetDirectory, PACKAGE_JSON),
      JSON.stringify(packageJson, undefined, 2),
    );

    await this.generatePublishReadme(context);
  }

  async generatePublishReadme({ targetDirectory, ...context }) {
    await removeReadmeCaseVariants(targetDirectory);
    await fs.writeFile(
      path.join(targetDirectory, 'README.md'),
      publishReadme(context),
    );
  }

  getPublishStatus(
    shouldPublish,
    published,
    publishDidFail = false,
    verificationFailed = false,
  ) {
    if (verificationFailed) {
      return 'failed';
    }
    if (!shouldPublish) {
      return 'prepared';
    }
    if (publishDidFail) {
      return 'failed';
    }
    return published ? 'published' : 'skipped';
  }

  npmRegistry = 'https://registry.npmjs.org';
}

export { DepUp, EXIT_VERIFICATION_FAILED };

// Run if called directly (also through a symlinked path)
if (isEntryPoint(import.meta.filename)) {
  try {
    const depup = new DepUp();
    await depup.main();
  } catch (error) {
    console.error('Fatal error:', error);
    process.exit(1);
  }
}
