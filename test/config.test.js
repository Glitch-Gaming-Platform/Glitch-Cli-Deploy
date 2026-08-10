import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { parseArgv, resolveDeployConfig, resolveHostingConfig } from '../src/config.js';

test('parseArgv keeps deploy positionals and repeated custom variables', () => {
  const parsed = parseArgv([
    'deploy',
    'dist',
    '--title',
    'title-1',
    '--token=secret-token',
    '--var',
    'PORT=3000',
    '--var=NODE_ENV=production',
    '--wait',
  ]);

  assert.equal(parsed.command, 'deploy');
  assert.deepEqual(parsed.positionals, ['dist']);
  assert.equal(parsed.options.title, 'title-1');
  assert.equal(parsed.options.token, 'secret-token');
  assert.equal(parsed.options.wait, true);
  assert.deepEqual(parsed.options.vars, ['PORT=3000', 'NODE_ENV=production']);
});

test('resolveDeployConfig reads manifest and environment defaults', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-config-test-'));
  await fs.writeFile(path.join(root, 'index.html'), '<!doctype html>');
  await fs.writeFile(path.join(root, 'game.wasm'), 'wasm');
  await fs.writeFile(path.join(root, 'glitch.deploy.json'), JSON.stringify({
    version: '1.2.3',
    build_type: 'playtest',
    deployment_type: 'wasm',
    custom_variables: { renderer: 'webgl' },
  }));

  const parsed = parseArgv(['deploy', root, '--var', 'CHANNEL=beta']);
  const config = await resolveDeployConfig(parsed, {
    GLITCH_TITLE_ID: 'title-from-env',
    GLITCH_TITLE_TOKEN: 'token-from-env',
    GLITCH_DEPLOY_ENV: 'local',
  });

  assert.equal(config.apiUrl, 'https://api.glitch.local/api');
  assert.equal(config.titleId, 'title-from-env');
  assert.equal(config.titleToken, 'token-from-env');
  assert.equal(config.versionString, '1.2.3');
  assert.equal(config.buildType, 'playtest');
  assert.equal(config.deploymentType, 'wasm');
  assert.equal(config.entryPoint, 'index.html');
  assert.deepEqual(config.customVariables, { renderer: 'webgl', CHANNEL: 'beta' });

  await fs.rm(root, { recursive: true, force: true });
});

test('resolveDeployConfig refuses to source title tokens from manifest files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-config-secret-test-'));
  await fs.writeFile(path.join(root, 'index.html'), '<!doctype html>');
  await fs.writeFile(path.join(root, 'glitch.deploy.json'), JSON.stringify({
    title_id: 'title-from-manifest',
    title_token: 'do-not-use-this',
    deployment_type: 'iframe',
  }));

  const parsed = parseArgv(['deploy', root]);
  const config = await resolveDeployConfig(parsed, {});

  assert.equal(config.titleId, 'title-from-manifest');
  assert.equal(config.titleToken, undefined);

  await fs.rm(root, { recursive: true, force: true });
});

test('resolveHostingConfig does not invent an entry path', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-hosting-config-test-'));
  const config = await resolveHostingConfig(parseArgv(['host', '--build', 'build-1']), {
    GLITCH_TITLE_ID: 'title-1',
    GLITCH_HOSTING_SITE_ID: 'site-1',
    GLITCH_HOSTING_TOKEN: 'gl_host_secret',
  }, root);

  assert.equal(config.entryPoint, undefined);
  await fs.rm(root, { recursive: true, force: true });
});
