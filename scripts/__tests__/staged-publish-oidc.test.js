/**
 * npm Trusted Publishing (GitHub OIDC) in the publish-only job: OIDC is tried
 * first, the token is only a fallback while the policy allows it, and neither
 * the token line nor the token itself ever reaches an OIDC attempt.
 */
import { readFileSync, rmSync } from 'node:fs';

import { afterAll, describe, expect, it, jest } from '@jest/globals';

import { TOKEN_PUBLISH_UNTIL } from '../publish-policy.mjs';
import {
  buildOidcPublishEnvironment,
  buildPublishArguments,
  oidcAvailable,
  publishStagedPackages,
  summarizeResults,
  writeNpmConfig,
} from '../staged-publish.mjs';

import {
  packageJsonFor,
  temporaryDirectory,
  writeStagedPackage,
} from './helpers/staged-fixtures.js';

const created = [];
const scratch = () => {
  const directory = temporaryDirectory('staged-publish-oidc-');
  created.push(directory);
  return directory;
};

afterAll(() => {
  for (const directory of created) {
    rmSync(directory, { force: true, recursive: true });
  }
});

const TOKEN = 'npm_FAKE_TOKEN_for_oidc_tests_0123456789';
const ID_TOKEN = 'eyJFAKE.id-token.request-value';
const ID_URL = 'https://pipelines.actions.example/idtoken?api-version=2.0';
const OIDC = {
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: ID_TOKEN,
  ACTIONS_ID_TOKEN_REQUEST_URL: ID_URL,
};
// These tests cover the token-publishing era, so they state their own cutoff
// instead of depending on today's date (the cutoff itself is tested in
// publish-policy.test.js).
const BASE = {
  DEPUP_TOKEN_PUBLISH_UNTIL: '2099-01-01T00:00:00Z',
  GH_TOKEN: 'gh-token-value',
  HOME: '/home/runner',
  PATH: '/usr/bin:/bin',
};
const oidcEnvironment = { ...BASE, ...OIDC, NODE_AUTH_TOKEN: TOKEN };

// Records every `npm` invocation; `behaviour(call, number)` may throw.
const fakeNpm = (behaviour = () => {}) => {
  const calls = [];
  const run = async (invocation) => {
    const userconfigPath =
      invocation.args[invocation.args.indexOf('--userconfig') + 1];
    const call = {
      ...invocation,
      mode: userconfigPath.endsWith('npmrc-oidc') ? 'oidc' : 'token',
      userconfig: readFileSync(userconfigPath, 'utf8'),
    };
    calls.push(call);
    await behaviour(call, calls.length);
  };
  return { calls, run };
};

const stagedRoot = (...packages) => {
  const root = scratch();
  for (const name of packages) {
    writeStagedPackage(root, {
      packageJson: packageJsonFor({ originalName: name }),
    });
  }
  return root;
};

// The clock stands at the token cutoff unless a test sets its own, so no result
// depends on the real date.
const publish = (options) =>
  publishStagedPackages({
    log: () => {},
    now: () => new Date(TOKEN_PUBLISH_UNTIL),
    ...options,
  });

const failOnOidc =
  (message = 'npm error 404 trust config missing') =>
  (call) => {
    if (call.mode === 'oidc') {
      throw new Error(message);
    }
  };

describe('oIDC availability', () => {
  it('needs both Actions variables to be non-empty', () => {
    expect(oidcAvailable(OIDC)).toBe(true);
    expect(oidcAvailable({ ACTIONS_ID_TOKEN_REQUEST_URL: ID_URL })).toBe(false);
    expect(oidcAvailable({ ACTIONS_ID_TOKEN_REQUEST_TOKEN: ID_TOKEN })).toBe(
      false,
    );
    expect(oidcAvailable({ ...OIDC, ACTIONS_ID_TOKEN_REQUEST_URL: '' })).toBe(
      false,
    );
    expect(oidcAvailable({})).toBe(false);
  });
});

describe('oIDC npm config, arguments and environment', () => {
  it('writes an OIDC user config with the registry and no _authToken line at all', async () => {
    const config = await writeNpmConfig(
      scratch(),
      'https://registry.npmjs.org/',
    );
    const text = readFileSync(config.oidcUserconfig, 'utf8');

    expect(text).toContain('registry=https://registry.npmjs.org/');
    expect(text).toContain('ignore-scripts=true');
    expect(text).toContain('audit=false');
    expect(text).toContain('fund=false');
    expect(text).toContain('update-notifier=false');
    expect(text).not.toContain('_authToken');
    expect(text).not.toContain('NODE_AUTH_TOKEN');
    // The token config is unchanged.
    expect(readFileSync(config.userconfig, 'utf8')).toContain(
      '//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}',
    );
    expect(config.oidcUserconfig).not.toBe(config.userconfig);
  });

  it('uses the OIDC config and --provenance=false in oidc mode only', async () => {
    const config = await writeNpmConfig(
      scratch(),
      'https://registry.npmjs.org/',
    );
    const options = { config, tarballPath: 'x.tgz', version: '1.0.0-depup.0' };
    const oidc = buildPublishArguments({ ...options, mode: 'oidc' });
    const token = buildPublishArguments(options);

    expect(oidc[oidc.indexOf('--userconfig') + 1]).toBe(config.oidcUserconfig);
    expect(oidc).toContain('--provenance=false');
    expect(oidc).toStrictEqual(
      expect.arrayContaining([
        '--access',
        'public',
        '--tag',
        'latest',
        '--ignore-scripts',
        '--registry',
        '--globalconfig',
      ]),
    );
    expect(token[token.indexOf('--userconfig') + 1]).toBe(config.userconfig);
    expect(token).not.toContain('--provenance=false');
    // DEPUP_PROVENANCE=auto leaves provenance to npm.
    expect(
      buildPublishArguments({ ...options, mode: 'oidc', provenance: true }),
    ).not.toContain('--provenance=false');
  });

  it('adds exactly the two OIDC variables to the sanitized environment, never a token', () => {
    const result = buildOidcPublishEnvironment({
      ...oidcEnvironment,
      GITHUB_TOKEN: 'github-token-value',
      NPM_TOKEN: 'a-different-npm-token',
    });

    expect(result.ACTIONS_ID_TOKEN_REQUEST_TOKEN).toBe(ID_TOKEN);
    expect(result.ACTIONS_ID_TOKEN_REQUEST_URL).toBe(ID_URL);
    expect(result.PATH).toBe('/usr/bin:/bin');
    expect(result.npm_config_ignore_scripts).toBe('true');

    for (const name of [
      'GH_TOKEN',
      'GITHUB_TOKEN',
      'NODE_AUTH_TOKEN',
      'NPM_TOKEN',
    ]) {
      expect(result).not.toHaveProperty(name);
    }
  });
});

describe('publishing with OIDC first', () => {
  it('publishes through OIDC only: one attempt, no token line, no token in env, auth recorded', async () => {
    const root = stagedRoot('lodash');
    const npm = fakeNpm();
    const results = await publish({
      environment: oidcEnvironment,
      runNpm: npm.run,
      stageDirectory: root,
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      auth: 'oidc',
      originalName: 'lodash',
      outcome: 'published',
    });
    expect(npm.calls).toHaveLength(1);

    const [call] = npm.calls;

    expect(call.mode).toBe('oidc');
    expect(call.userconfig).not.toContain('_authToken');
    expect(call.args).toContain('--provenance=false');
    expect(call.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN).toBe(ID_TOKEN);
    expect(call.env.ACTIONS_ID_TOKEN_REQUEST_URL).toBe(ID_URL);
    expect(call.env).not.toHaveProperty('NODE_AUTH_TOKEN');
    expect(call.env).not.toHaveProperty('NPM_TOKEN');
    expect(call.env).not.toHaveProperty('GH_TOKEN');
    expect(JSON.stringify(call.args)).not.toContain(TOKEN);
  });

  it('drops --provenance=false when DEPUP_PROVENANCE=auto', async () => {
    const npm = fakeNpm();
    await publish({
      environment: { ...oidcEnvironment, DEPUP_PROVENANCE: 'auto' },
      runNpm: npm.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(npm.calls[0].args).not.toContain('--provenance=false');
  });

  it('falls back to the token once when OIDC fails and the policy allows it', async () => {
    const npm = fakeNpm(failOnOidc());
    const log = jest.fn();
    const results = await publish({
      environment: {
        ...oidcEnvironment,
        DEPUP_TOKEN_PUBLISH_UNTIL: '2999-01-01T00:00:00Z',
      },
      log,
      runNpm: npm.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(results[0]).toMatchObject({ auth: 'token', outcome: 'published' });
    expect(npm.calls.map((call) => call.mode)).toStrictEqual(['oidc', 'token']);

    const [oidc, token] = npm.calls;

    expect(oidc.env).not.toHaveProperty('NODE_AUTH_TOKEN');
    expect(token.env.NODE_AUTH_TOKEN).toBe(TOKEN);
    // The OIDC variables are for the OIDC attempt only.
    expect(token.env).not.toHaveProperty('ACTIONS_ID_TOKEN_REQUEST_TOKEN');
    expect(token.env).not.toHaveProperty('ACTIONS_ID_TOKEN_REQUEST_URL');
    expect(token.userconfig).toContain('_authToken=${NODE_AUTH_TOKEN}');
    expect(token.args).not.toContain('--provenance=false');
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toMatch(/^::warning::OIDC publish failed/u);
  });

  it('does not fall back to the token after the cutoff', async () => {
    const npm = fakeNpm(failOnOidc());
    const results = await publish({
      environment: {
        ...oidcEnvironment,
        DEPUP_TOKEN_PUBLISH_UNTIL: '2026-03-01T00:00:00Z',
      },
      now: () => new Date('2026-03-02T00:00:00Z'),
      runNpm: npm.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(npm.calls.map((call) => call.mode)).toStrictEqual(['oidc']);
    expect(results[0]).toMatchObject({ auth: 'oidc', outcome: 'failed' });
  });

  it('uses the token fallback before the cutoff according to the injected clock', async () => {
    const npm = fakeNpm(failOnOidc());
    const results = await publish({
      environment: {
        ...oidcEnvironment,
        DEPUP_TOKEN_PUBLISH_UNTIL: '2026-03-01T00:00:00Z',
      },
      now: () => new Date('2026-02-01T00:00:00Z'),
      runNpm: npm.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(npm.calls.map((call) => call.mode)).toStrictEqual(['oidc', 'token']);
    expect(results[0].auth).toBe('token');
  });

  it('is OIDC-only without a token: no "token is required" error, no token attempt', async () => {
    const npm = fakeNpm(failOnOidc());
    const { NODE_AUTH_TOKEN: _omitted, ...withoutToken } = oidcEnvironment;
    const results = await publish({
      environment: withoutToken,
      runNpm: npm.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(npm.calls.map((call) => call.mode)).toStrictEqual(['oidc']);
    expect(results[0]).toMatchObject({ auth: 'oidc', outcome: 'failed' });
  });

  it('falls back with NPM_TOKEN when only that is configured', async () => {
    const npm = fakeNpm(failOnOidc());
    const { NODE_AUTH_TOKEN: _omitted, ...withoutAuthToken } = oidcEnvironment;
    await publish({
      environment: { ...withoutAuthToken, NPM_TOKEN: 'only-npm-token' },
      runNpm: npm.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(npm.calls[1].env.NODE_AUTH_TOKEN).toBe('only-npm-token');
  });

  it('reports the final failure (token retry) with both secrets masked', async () => {
    const results = await publish({
      environment: oidcEnvironment,
      runNpm: async () => {
        throw new Error(
          `npm error 401 Bearer ${TOKEN} id ${ID_TOKEN} rejected`,
        );
      },
      stageDirectory: stagedRoot('lodash'),
    });
    const [failure] = results;

    expect(failure).toMatchObject({ auth: 'token', outcome: 'failed' });
    expect(failure.error).not.toContain(TOKEN);
    expect(failure.error).not.toContain(ID_TOKEN);
    expect(failure.error).toContain('Bearer *** id *** rejected');
  });

  it('masks the id token in an OIDC-only failure and in the fallback warning', async () => {
    const log = jest.fn();
    const results = await publish({
      environment: oidcEnvironment,
      log,
      runNpm: async (call) => {
        if (call.env.NODE_AUTH_TOKEN === undefined) {
          throw new Error(`oidc exchange failed for ${ID_TOKEN}`);
        }
      },
      stageDirectory: stagedRoot('lodash'),
    });

    expect(results[0].auth).toBe('token');
    expect(log.mock.calls[0][0]).not.toContain(ID_TOKEN);
    expect(log.mock.calls[0][0]).toContain('oidc exchange failed for ***');

    const only = await publish({
      environment: { ...BASE, ...OIDC },
      runNpm: async () => {
        throw new Error(`oidc exchange failed for ${ID_TOKEN}`);
      },
      stageDirectory: stagedRoot('lodash'),
    });

    expect(only[0].error).toBe('oidc exchange failed for ***');
  });

  it('treats "already published" as a success on either attempt, without a retry', async () => {
    const conflict = new Error('npm error code EPUBLISHCONFLICT');
    const first = fakeNpm(() => {
      throw conflict;
    });
    const results = await publish({
      environment: oidcEnvironment,
      runNpm: first.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(results[0]).toMatchObject({ outcome: 'already-published' });
    expect(results[0]).not.toHaveProperty('auth');
    expect(first.calls).toHaveLength(1);

    const second = fakeNpm((call) => {
      throw call.mode === 'oidc' ? new Error('E404') : conflict;
    });
    const retried = await publish({
      environment: oidcEnvironment,
      runNpm: second.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(retried[0].outcome).toBe('already-published');
    expect(second.calls.map((call) => call.mode)).toStrictEqual([
      'oidc',
      'token',
    ]);
  });

  it('retries each package independently', async () => {
    const npm = fakeNpm((call) => {
      if (call.mode === 'oidc' && call.args[1].includes('express')) {
        throw new Error('E404 no trust config');
      }
    });
    const results = await publish({
      concurrency: 1,
      environment: oidcEnvironment,
      runNpm: npm.run,
      stageDirectory: stagedRoot('express', 'lodash'),
    });

    expect(
      results.map((result) => [result.originalName, result.auth]),
    ).toStrictEqual([
      ['express', 'token'],
      ['lodash', 'oidc'],
    ]);
    expect(summarizeResults(results)).toMatch(/ oidc=1 token=1$/u);
  });
});

describe('without OIDC the publish path is unchanged', () => {
  it('still requires a token and records auth token', async () => {
    const npm = fakeNpm();

    await expect(
      publish({
        environment: { PATH: '/bin' },
        runNpm: npm.run,
        stageDirectory: stagedRoot('lodash'),
      }),
    ).rejects.toThrow(/NPM_TOKEN/u);

    const results = await publish({
      environment: { NODE_AUTH_TOKEN: TOKEN, PATH: '/bin' },
      runNpm: npm.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(results[0]).toMatchObject({ auth: 'token', outcome: 'published' });
    expect(npm.calls).toHaveLength(1);
    expect(npm.calls[0].mode).toBe('token');
    expect(npm.calls[0].args).not.toContain('--provenance=false');
  });

  it('a failure is final: no second attempt, even past the cutoff or inside it', async () => {
    const npm = fakeNpm(() => {
      throw new Error('E500');
    });
    const results = await publish({
      environment: { NODE_AUTH_TOKEN: TOKEN, PATH: '/bin' },
      runNpm: npm.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(npm.calls).toHaveLength(1);
    expect(results[0]).toMatchObject({ auth: 'token', outcome: 'failed' });
  });

  it('a dry run never uses OIDC even in an OIDC-capable job', async () => {
    const npm = fakeNpm();
    const results = await publish({
      dryRun: true,
      environment: { ...BASE, ...OIDC },
      runNpm: npm.run,
      stageDirectory: stagedRoot('lodash'),
    });

    expect(results[0].outcome).toBe('dry-run');
    expect(results[0]).not.toHaveProperty('auth');
    expect(npm.calls).toHaveLength(1);
    expect(npm.calls[0].mode).toBe('token');
    expect(npm.calls[0].args).toContain('--dry-run');
    expect(npm.calls[0].env).not.toHaveProperty(
      'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
    );
  });
});
