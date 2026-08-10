import path from 'node:path';

import { prepareArchive } from './archive.js';
import { HostingClient } from './client.js';
import { CliError } from './errors.js';
import { formatBytes } from './format.js';
import { assertSafeRelativePath } from './validate.js';

export async function host(config, deps = {}) {
  assertHostingConfig(config, { source: !config.buildId, entry: true });
  assertSafeRelativePath(config.entryPoint, 'entry_point');
  const logger = deps.logger || console;
  const client = deps.client || new HostingClient({ apiUrl: config.apiUrl, token: config.hostingToken, fetchImpl: deps.fetch });

  if (config.insecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

  if (config.buildId) {
    await client.releases(config.titleId, config.siteId, { per_page: 1 });
    const release = unwrap(await client.createRelease(config.titleId, config.siteId, {
      version: config.versionString,
      source_type: 'game_build',
      game_build_id: config.buildId,
      entry_point: config.entryPoint,
    }));
    logger.info(`Website release queued from existing game build: ${release.id || '(release id unavailable)'}`);
    const ready = await waitForRelease(client, config, release.id, logger);
    if (!config.promote) return { release: ready };
    const promoted = unwrap(await client.promoteRelease(config.titleId, config.siteId, release.id));
    logger.info(`Published ${promoted.url || promoted.generated_hostname || 'the new website release'}.`);
    return { release: promoted };
  }

  logger.info(`Preparing ${path.resolve(config.sourcePath)}...`);
  const archive = await prepareArchive(config.sourcePath);

  try {
    logger.info(`Archive ready (${formatBytes(archive.size)}).`);
    if (config.dryRun) {
      logger.info('Dry run complete. No website release was uploaded.');
      return { dryRun: true, archive };
    }

    await client.releases(config.titleId, config.siteId, { per_page: 1 });
    const signed = unwrap(await client.createUploadUrl(config.titleId, config.siteId));
    if (!signed?.upload_url || !signed?.blob_path) {
      throw new CliError('Glitch did not return a complete secure upload session.');
    }

    logger.info('Uploading securely to Glitch...');
    await client.putFile(signed.upload_url, archive.archivePath, signed.required_headers || {});
    deps.onProgress?.({ uploadedBytes: archive.size, totalBytes: archive.size });

    const release = unwrap(await client.createRelease(config.titleId, config.siteId, {
      version: config.versionString,
      source_type: 'cli',
      blob_path: signed.blob_path,
      entry_point: config.entryPoint,
    }));
    logger.info(`Website release queued: ${release.id || '(release id unavailable)'}`);

    if (!release.id || config.wait === false && config.promote === false) return { release };
    const ready = await waitForRelease(client, config, release.id, logger);
    if (!config.promote) return { release: ready };

    const promoted = unwrap(await client.promoteRelease(config.titleId, config.siteId, release.id));
    logger.info(`Published ${promoted.url || promoted.generated_hostname || 'the new website release'}.`);
    return { release: promoted };
  } finally {
    await archive.cleanup();
  }
}

export async function listReleases(config, deps = {}) {
  assertHostingConfig(config);
  const client = deps.client || new HostingClient({ apiUrl: config.apiUrl, token: config.hostingToken, fetchImpl: deps.fetch });
  return client.releases(config.titleId, config.siteId, { per_page: config.perPage || 20 });
}

export async function rollback(config, releaseId, deps = {}) {
  assertHostingConfig(config);
  if (!releaseId) throw new CliError('Usage: glitch rollback <release-id>');
  const client = deps.client || new HostingClient({ apiUrl: config.apiUrl, token: config.hostingToken, fetchImpl: deps.fetch });
  return unwrap(await client.promoteRelease(config.titleId, config.siteId, releaseId));
}

export async function usage(config, deps = {}) {
  assertHostingConfig(config, { site: false });
  const client = deps.client || new HostingClient({ apiUrl: config.apiUrl, token: config.hostingToken, fetchImpl: deps.fetch });
  return client.dashboard(config.titleId);
}

export async function waitForRelease(client, config, releaseId, logger = console) {
  const started = Date.now();
  while (Date.now() - started <= config.pollTimeoutMs) {
    const response = await client.releases(config.titleId, config.siteId, { per_page: 50 });
    const release = items(response).find((item) => item.id === releaseId);
    if (release) {
      logger.info(`Release ${releaseId} status: ${release.status}`);
      if (['ready', 'active', 'inactive'].includes(release.status)) return release;
      if (release.status === 'failed') throw new CliError(release.error_message || `Release ${releaseId} failed.`);
    }
    await delay(config.pollIntervalMs);
  }
  throw new CliError(`Timed out waiting for website release ${releaseId}.`);
}

function assertHostingConfig(config, options = {}) {
  if (!config.titleId) throw new CliError('Missing title id. Run glitch link or pass --title.');
  if (options.site !== false && !config.siteId) throw new CliError('Missing hosting site id. Run glitch link or pass --site.');
  if (!config.hostingToken) throw new CliError('Missing hosting token. Run glitch login or set GLITCH_HOSTING_TOKEN.');
  if (options.source && !config.sourcePath) throw new CliError('Usage: glitch host <folder-or-zip> --site <hosting-site-id>, or pass --build <ready-game-build-id>.');
  if (options.entry && !config.entryPoint) {
    throw new CliError('Missing proven entry path. Inspect the finished artifact, run the exact production entry, then pass --entry <path>. Glitch will not guess index.html or package.json.');
  }
}

function unwrap(response) {
  return response?.data ?? response;
}

function items(response) {
  const payload = response?.data ?? response;
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
