import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { CliError } from '../src/errors.js';
import { assertSafeRelativePath, validateDeploymentConfig } from '../src/validate.js';

test('assertSafeRelativePath rejects traversal and absolute paths', () => {
  assert.throws(() => assertSafeRelativePath('../index.html', 'entry_point'), CliError);
  assert.throws(() => assertSafeRelativePath('/tmp/index.html', 'entry_point'), CliError);
  assert.throws(() => assertSafeRelativePath('C:\\game\\index.html', 'entry_point'), CliError);
  assert.doesNotThrow(() => assertSafeRelativePath('vnc.html?autoconnect=1&resize=scale', 'entry_point'));
});

test('validateDeploymentConfig checks static entry file in folders', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-validate-test-'));
  await fs.writeFile(path.join(root, 'index.html'), '<!doctype html>');

  await validateDeploymentConfig({
    sourcePath: root,
    titleId: 'title-id',
    titleToken: 'token',
    versionString: '1.0.0',
    entryPoint: 'index.html',
    buildType: 'production',
    deploymentType: 'iframe',
    customVariables: {},
  });

  await assert.rejects(() => validateDeploymentConfig({
    sourcePath: root,
    titleId: 'title-id',
    titleToken: 'token',
    versionString: '1.0.0',
    entryPoint: 'missing.html',
    buildType: 'production',
    deploymentType: 'iframe',
    customVariables: {},
  }), /Missing: missing.html/);

  await fs.rm(root, { recursive: true, force: true });
});

test('validateDeploymentConfig requires pixel streaming launcher extensions', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-pixel-test-'));
  await fs.writeFile(path.join(root, 'Game.sh'), '#!/usr/bin/env bash\n');

  await validateDeploymentConfig({
    sourcePath: root,
    titleId: 'title-id',
    titleToken: 'token',
    versionString: '1.0.0',
    entryPoint: 'Game.sh',
    buildType: 'production',
    deploymentType: 'pixel_streaming',
    customVariables: {},
  });

  await assert.rejects(() => validateDeploymentConfig({
    sourcePath: root,
    titleId: 'title-id',
    titleToken: 'token',
    versionString: '1.0.0',
    entryPoint: 'index.html',
    buildType: 'production',
    deploymentType: 'pixel_streaming',
    customVariables: {},
  }), /Pixel Streaming deployments need/);

  await fs.rm(root, { recursive: true, force: true });
});

test('validateDeploymentConfig rejects package.json as a guessed production entry', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-node-entry-test-'));
  await fs.writeFile(path.join(root, 'package.json'), '{}');

  await assert.rejects(() => validateDeploymentConfig({
    sourcePath: root,
    titleId: 'title-1',
    titleToken: 'token-1',
    versionString: '1.0.0',
    entryPoint: 'package.json',
    buildType: 'production',
    deploymentType: 'node',
    customVariables: {},
  }), /package\.json is project metadata/);

  await fs.rm(root, { recursive: true, force: true });
});

test('validateDeploymentConfig requires an aligned production Node Docker contract', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-node-contract-test-'));
  await fs.writeFile(path.join(root, 'package.json'), '{"scripts":{"start":"node server.js"}}');
  await fs.writeFile(path.join(root, 'server.js'), 'server.listen(process.env.PORT, process.env.HOST)');

  const base = {
    sourcePath: root,
    titleId: 'title-1',
    titleToken: 'gl_deploy_secret',
    versionString: '1.0.0',
    entryPoint: 'server.js',
    buildType: 'production',
    deploymentType: 'node',
  };

  await assert.rejects(() => validateDeploymentConfig({ ...base, customVariables: {} }), /production Dockerfile/);

  await fs.writeFile(path.join(root, 'Dockerfile'), 'FROM node:22-alpine\nEXPOSE 3000\nCMD ["node", "server.js"]\n');
  await assert.rejects(() => validateDeploymentConfig({
    ...base,
    customVariables: { HOST: '0.0.0.0', PORT: '3001', target_port: '3000' },
  }), /Node port mismatch/);

  await validateDeploymentConfig({
    ...base,
    customVariables: { HOST: '0.0.0.0', PORT: '3000', target_port: '3000', dockerfile: 'Dockerfile', build_context: '.' },
  });

  await fs.rm(root, { recursive: true, force: true });
});
