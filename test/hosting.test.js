import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { host, rollback, waitForRelease } from '../src/hosting.js';
import { HostingClient } from '../src/client.js';

test('host uploads to the signed Azure URL and promotes the ready release', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-hosting-test-'));
  await fs.writeFile(path.join(root, 'index.html'), '<!doctype html>');
  const calls = [];
  let releaseChecks = 0;
  const client = {
    releases: async () => {
      releaseChecks += 1;
      return releaseChecks === 1 ? { data: [] } : { data: [{ id: 'release-1', status: 'ready', version: '1.0.0' }] };
    },
    createUploadUrl: async () => ({ data: { upload_url: 'https://azure.test/build.zip', blob_path: 'uploads/release.zip', required_headers: { 'x-ms-version': '2025-05-05' } } }),
    putFile: async (url, filePath, headers) => calls.push({ type: 'upload', url, filePath, headers }),
    createRelease: async (_titleId, _siteId, payload) => {
      calls.push({ type: 'release', payload });
      return { data: { id: 'release-1', status: 'processing' } };
    },
    promoteRelease: async (_titleId, _siteId, releaseId) => ({ data: { id: releaseId, status: 'active', url: 'https://neon-drift.pixel-forge.glitch.fun' } }),
  };

  const result = await host({
    sourcePath: root,
    titleId: 'title-1',
    siteId: 'site-1',
    hostingToken: 'gl_host_secret',
    apiUrl: 'https://api.test/api',
    versionString: '1.0.0',
    entryPoint: 'index.html',
    promote: true,
    wait: true,
    pollIntervalMs: 1,
    pollTimeoutMs: 100,
  }, { client, logger: { info: () => {} } });

  assert.equal(result.release.status, 'active');
  assert.equal(calls[0].url, 'https://azure.test/build.zip');
  assert.equal(calls[1].payload.source_type, 'cli');
  assert.equal(calls[1].payload.blob_path, 'uploads/release.zip');
  await fs.rm(root, { recursive: true, force: true });
});

test('waitForRelease reports backend release failures', async () => {
  await assert.rejects(() => waitForRelease({
    releases: async () => ({ data: [{ id: 'release-1', status: 'failed', error_message: 'index.html is missing' }] }),
  }, {
    titleId: 'title-1', siteId: 'site-1', pollIntervalMs: 1, pollTimeoutMs: 10,
  }, 'release-1', { info: () => {} }), /index\.html is missing/);
});

test('rollback promotes an earlier website release', async () => {
  const result = await rollback({
    titleId: 'title-1', siteId: 'site-1', hostingToken: 'gl_host_secret', apiUrl: 'https://api.test/api',
  }, 'release-old', {
    client: { promoteRelease: async () => ({ data: { id: 'release-old', status: 'active' } }) },
  });
  assert.equal(result.id, 'release-old');
});

test('host can publish an existing ready Node build without uploading a ZIP', async () => {
  let checks = 0;
  const created = [];
  const client = {
    releases: async () => {
      checks += 1;
      return checks === 1 ? { data: [] } : { data: [{ id: 'release-node', status: 'ready' }] };
    },
    createRelease: async (_title, _site, payload) => {
      created.push(payload);
      return { data: { id: 'release-node', status: 'processing' } };
    },
    promoteRelease: async () => ({ data: { id: 'release-node', status: 'active' } }),
  };

  const result = await host({
    buildId: 'build-node', titleId: 'title-1', siteId: 'site-1', hostingToken: 'gl_host_secret',
    apiUrl: 'https://api.test/api', versionString: '2.0.0', entryPoint: 'tools/hosting/server.mjs', promote: true,
    pollIntervalMs: 1, pollTimeoutMs: 100,
  }, { client, logger: { info: () => {} } });

  assert.equal(result.release.status, 'active');
  assert.deepEqual(created[0], {
    version: '2.0.0', source_type: 'game_build', game_build_id: 'build-node', entry_point: 'tools/hosting/server.mjs',
  });
});

test('host stops before upload when the finished artifact entry was not proven', async () => {
  let called = false;
  await assert.rejects(() => host({
    buildId: 'build-node', titleId: 'title-1', siteId: 'site-1', hostingToken: 'gl_host_secret',
    apiUrl: 'https://api.test/api', versionString: '2.0.0', promote: true,
  }, { client: { createRelease: async () => { called = true; } } }), /Missing proven entry path/);
  assert.equal(called, false);
});


test('all hosting sites get actionable, secret-free Azure signature diagnostics', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-hosting-sas-test-'));
  const archive = path.join(root, 'build.zip');
  await fs.writeFile(archive, Buffer.from('archive'));
  try {
    const client = new HostingClient({
      apiUrl: 'https://api.test/api',
      token: 'gl_host_test',
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        text: async () => '<Error><Code>AuthenticationFailed</Code><AuthenticationErrorDetail>Signature did not match.</AuthenticationErrorDetail></Error>',
      }),
    });
    await assert.rejects(
      () => client.putFile('https://storage.test/incoming/demo.zip?sig=SENSITIVE', archive, {
        'x-ms-blob-type': 'BlockBlob',
      }),
      (error) => error.code === 'HOSTING_SAS_AUTHENTICATION_FAILED'
        && error.message.includes('do not retry')
        && !error.message.includes('SENSITIVE'),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
