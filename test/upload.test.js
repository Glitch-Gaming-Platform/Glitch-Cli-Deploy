import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { calculatePartSize, uploadArchive } from '../src/upload.js';

test('calculatePartSize follows S3 limits and frontend-friendly defaults', () => {
  assert.equal(calculatePartSize(1), 10 * 1024 * 1024);
  assert.equal(calculatePartSize(100 * 1024 * 1024, 1), 5 * 1024 * 1024);
});

test('uploadArchive supports local testing upload URLs', async () => {
  const filePath = await tempFile(Buffer.from('zip-data'));
  const calls = [];
  const client = {
    initiateMultipart: async () => ({
      is_local: true,
      upload_url: 'https://local-upload.test/build.zip',
      file_path: 'pending_game_uploads/title/build.zip',
    }),
    putFile: async (url, archivePath) => {
      calls.push({ url, archivePath });
      return { ok: true };
    },
  };

  const result = await uploadArchive(client, 'title', { archivePath: filePath, size: 8 });

  assert.equal(result.mode, 'local');
  assert.equal(result.filePath, 'pending_game_uploads/title/build.zip');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://local-upload.test/build.zip');

  await fs.rm(path.dirname(filePath), { recursive: true, force: true });
});

test('uploadArchive uploads multipart chunks and completes in part order', async () => {
  const filePath = await tempFile(Buffer.alloc(6 * 1024 * 1024, 1));
  const completed = [];
  const client = {
    initiateMultipart: async () => ({
      upload_id: 'upload-1',
      file_path: 'pending_game_uploads/title/build.zip',
    }),
    getMultipartUrls: async (_titleId, payload) => ({
      urls: Object.fromEntries(payload.part_numbers.map((part) => [part, `https://s3.test/${part}`])),
    }),
    putBuffer: async (url) => ({
      headers: {
        get: (name) => (name === 'etag' ? `"etag-${url.split('/').pop()}"` : null),
      },
    }),
    completeMultipart: async (_titleId, payload) => {
      completed.push(payload);
    },
  };

  const result = await uploadArchive(client, 'title', {
    archivePath: filePath,
    size: 6 * 1024 * 1024,
  }, {
    partSize: 5 * 1024 * 1024,
    concurrency: 2,
  });

  assert.equal(result.mode, 'multipart');
  assert.equal(result.partCount, 2);
  assert.deepEqual(completed[0].parts.map((part) => part.PartNumber), [1, 2]);
  assert.deepEqual(completed[0].parts.map((part) => part.ETag), ['"etag-1"', '"etag-2"']);

  await fs.rm(path.dirname(filePath), { recursive: true, force: true });
});

async function tempFile(contents) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-upload-test-'));
  const filePath = path.join(root, 'build.zip');
  await fs.writeFile(filePath, contents);
  return filePath;
}
