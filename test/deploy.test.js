import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { deploy, formatBuildFailure, validateToken } from '../src/deploy.js';

test('validateToken lists deployments without exposing the token', async () => {
  const calls = [];
  const client = {
    listDeployments: async (titleId, query) => {
      calls.push({ titleId, query });
      return { data: [] };
    },
  };

  await validateToken({
    titleId: 'title-1',
    titleToken: 'gl_deploy_secret',
    apiUrl: 'https://api.test',
  }, { client });

  assert.deepEqual(calls, [{ titleId: 'title-1', query: { per_page: 1 } }]);
});

test('deploy dry-run validates token and builds an archive without uploading', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-deploy-test-'));
  await fs.writeFile(path.join(root, 'index.html'), '<!doctype html>');

  const logs = [];
  const result = await deploy({
    sourcePath: root,
    titleId: 'title-1',
    titleToken: 'gl_deploy_secret',
    apiUrl: 'https://api.test',
    versionString: '1.0.0',
    entryPoint: 'index.html',
    buildType: 'production',
    deploymentType: 'iframe',
    customVariables: {},
    dryRun: true,
  }, {
    client: {
      listDeployments: async () => ({ data: [] }),
    },
    logger: {
      info: (line) => logs.push(line),
    },
  });

  assert.equal(result.dryRun, true);
  assert.ok(logs.some((line) => line.includes('Dry run complete')));
  assert.ok(logs.every((line) => !line.includes('gl_deploy_secret')));

  await fs.rm(root, { recursive: true, force: true });
});

test('deploy resumes an existing processing build without uploading or activating it', async () => {
  let checks = 0;
  const calls = [];
  const result = await deploy({
    buildId: 'build-existing',
    titleId: 'title-1',
    titleToken: 'gl_deploy_secret',
    apiUrl: 'https://api.test',
    pollIntervalMs: 1,
    pollTimeoutMs: 100,
  }, {
    client: {
      listDeployments: async () => {
        checks += 1;
        calls.push('list');
        return { data: [{ id: 'build-existing', status: checks < 3 ? 'processing' : 'ready' }] };
      },
    },
    logger: { info: () => {} },
  });

  assert.equal(result.resumed, true);
  assert.equal(result.build.status, 'ready');
  assert.ok(checks >= 3);
  assert.deepEqual(new Set(calls), new Set(['list']));
});

test('deploy reports the backend failure code, stage, message, and remediation', async () => {
  await assert.rejects(() => deploy({
    buildId: 'build-failed',
    titleId: 'title-1',
    titleToken: 'gl_deploy_secret',
    apiUrl: 'https://api.test',
    pollIntervalMs: 1,
    pollTimeoutMs: 100,
  }, {
    client: {
      listDeployments: async () => ({
        data: [{
          id: 'build-failed',
          status: 'failed',
          error_code: 'invalid_artifact',
          failure_stage: 'validating_artifact',
          retryable: false,
          error_message: 'The root Dockerfile is missing.',
          remediation: 'Add the production Dockerfile and upload a new build.',
        }],
      }),
    },
    logger: { info: () => {} },
  }), (error) => {
    assert.match(error.message, /Build build-failed failed/);
    assert.match(error.message, /Code: invalid_artifact/);
    assert.match(error.message, /Stage: Validating Artifact/);
    assert.match(error.message, /Retryable: no/);
    assert.match(error.message, /Next step: Add the production Dockerfile/);
    return true;
  });
});

test('formatBuildFailure falls back to error_log for older API responses', () => {
  assert.match(formatBuildFailure({ id: 'build-old', error_log: 'Legacy deployment failure.' }), /Legacy deployment failure/);
});
