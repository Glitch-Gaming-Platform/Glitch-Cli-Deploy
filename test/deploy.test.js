import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { deploy, validateToken } from '../src/deploy.js';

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
