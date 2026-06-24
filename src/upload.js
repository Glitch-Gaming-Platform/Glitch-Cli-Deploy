import fs from 'node:fs/promises';

import { CliError } from './errors.js';

const MIN_S3_PART_SIZE = 5 * 1024 * 1024;
const DEFAULT_PART_SIZE = 10 * 1024 * 1024;
const MAX_S3_PARTS = 10000;
const DEFAULT_RETRIES = 3;

export function calculatePartSize(fileSize, requestedPartSize) {
  if (requestedPartSize) {
    return Math.max(MIN_S3_PART_SIZE, requestedPartSize);
  }

  return Math.max(DEFAULT_PART_SIZE, Math.ceil(fileSize / 9500));
}

export async function uploadArchive(client, titleId, archive, options = {}) {
  const session = await client.initiateMultipart(titleId);

  if (session.is_local && session.upload_url) {
    await withRetries(() => client.putFile(session.upload_url, archive.archivePath), options.retries);
    options.onProgress?.({ uploadedBytes: archive.size, totalBytes: archive.size, partNumber: 1, partCount: 1 });
    return { filePath: session.file_path, mode: 'local' };
  }

  if (!session.upload_id || !session.file_path) {
    throw new CliError('Upload session response did not include upload_id and file_path.');
  }

  const partSize = calculatePartSize(archive.size, options.partSize);
  const partCount = Math.max(1, Math.ceil(archive.size / partSize));

  if (partCount > MAX_S3_PARTS) {
    throw new CliError(`Archive is too large for multipart upload at ${partSize} bytes per part.`);
  }

  const partNumbers = Array.from({ length: partCount }, (_, index) => index + 1);
  const signed = await client.getMultipartUrls(titleId, {
    upload_id: session.upload_id,
    file_path: session.file_path,
    part_numbers: partNumbers,
  });

  const urls = signed.urls || {};
  const concurrency = Math.max(1, Math.min(Number(options.concurrency || 4), 16));
  const file = await fs.open(archive.archivePath, 'r');
  const parts = [];
  let nextIndex = 0;
  let uploadedBytes = 0;

  async function worker() {
    while (nextIndex < partNumbers.length) {
      const partNumber = partNumbers[nextIndex++];
      const offset = (partNumber - 1) * partSize;
      const length = Math.min(partSize, archive.size - offset);
      const uploadUrl = urls[String(partNumber)] || urls[partNumber];

      if (!uploadUrl) {
        throw new CliError(`Backend did not return a signed URL for part ${partNumber}.`);
      }

      const buffer = Buffer.allocUnsafe(length);
      await file.read(buffer, 0, length, offset);

      const response = await withRetries(() => client.putBuffer(uploadUrl, buffer), options.retries);
      const etag = response.headers.get('etag');

      if (!etag) {
        throw new CliError(`Part ${partNumber} uploaded but no ETag was returned.`);
      }

      uploadedBytes += length;
      parts.push({ PartNumber: partNumber, ETag: etag });
      options.onProgress?.({ uploadedBytes, totalBytes: archive.size, partNumber, partCount });
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, partCount) }, () => worker()));
  } finally {
    await file.close();
  }

  parts.sort((a, b) => a.PartNumber - b.PartNumber);

  await client.completeMultipart(titleId, {
    upload_id: session.upload_id,
    file_path: session.file_path,
    parts,
  });

  return { filePath: session.file_path, mode: 'multipart', partCount };
}

async function withRetries(operation, retries = DEFAULT_RETRIES) {
  let lastError;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt === retries) {
        break;
      }

      await delay(250 * attempt);
    }
  }

  throw lastError;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
