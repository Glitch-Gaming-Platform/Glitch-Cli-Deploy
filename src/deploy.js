import { prepareArchive } from './archive.js';
import { DeploymentClient } from './client.js';
import { CliError } from './errors.js';
import { formatBytes } from './format.js';
import { uploadArchive } from './upload.js';
import { validateDeploymentConfig } from './validate.js';

export async function validateToken(config, deps = {}) {
  assertApiConfig(config);
  const client = deps.client || new DeploymentClient({ apiUrl: config.apiUrl, token: config.titleToken, fetchImpl: deps.fetch });
  await client.listDeployments(config.titleId, { per_page: 1 });
  return true;
}

export async function listDeployments(config, deps = {}) {
  assertApiConfig(config);
  const client = deps.client || new DeploymentClient({ apiUrl: config.apiUrl, token: config.titleToken, fetchImpl: deps.fetch });
  return client.listDeployments(config.titleId, { per_page: 10 });
}

export async function deploy(config, deps = {}) {
  const logger = deps.logger || console;
  await validateDeploymentConfig(config);

  if (config.insecure) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }

  const client = deps.client || new DeploymentClient({ apiUrl: config.apiUrl, token: config.titleToken, fetchImpl: deps.fetch });
  logger.info(`Validating title token against ${config.apiUrl}...`);
  await client.listDeployments(config.titleId, { per_page: 1 });

  logger.info(`Preparing ${config.sourcePath}...`);
  const archive = await prepareArchive(config.sourcePath);

  try {
    logger.info(`Archive ready (${formatBytes(archive.size)}).`);

    if (config.dryRun) {
      logger.info('Dry run complete. No upload was started.');
      return { dryRun: true, archive };
    }

    const upload = await uploadArchive(client, config.titleId, archive, {
      concurrency: config.concurrency,
      partSize: config.partSize,
      onProgress: deps.onProgress,
    });

    logger.info(`Upload complete using ${upload.mode} upload.`);

    const build = await client.confirmDeployment(config.titleId, {
      file_path: upload.filePath,
      version_string: config.versionString,
      entry_point: config.entryPoint || 'index.html',
      build_type: config.buildType,
      deployment_type: config.deploymentType,
      custom_variables: config.customVariables,
      ue_version: config.ueVersion,
    });

    logger.info(`Deployment queued: ${build.id || '(build id unavailable)'}`);

    if (config.wait && build.id) {
      return {
        build: await waitForBuild(client, config, build.id, logger),
        upload,
      };
    }

    return { build, upload };
  } finally {
    await archive.cleanup();
  }
}

export async function waitForBuild(client, config, buildId, logger = console) {
  const started = Date.now();

  while (Date.now() - started <= config.pollTimeoutMs) {
    const deployments = await client.listDeployments(config.titleId, { per_page: 50 });
    const build = findBuild(deployments, buildId);

    if (build) {
      logger.info(`Build ${buildId} status: ${build.status}`);

      if (['ready', 'failed', 'inactive'].includes(build.status)) {
        return build;
      }
    }

    await delay(config.pollIntervalMs);
  }

  throw new CliError(`Timed out waiting for build ${buildId}.`);
}

function findBuild(response, buildId) {
  const items = Array.isArray(response?.data) ? response.data : [];
  return items.find((item) => item.id === buildId);
}

function assertApiConfig(config) {
  if (!config.titleId) {
    throw new CliError('Missing title id. Pass --title or set GLITCH_TITLE_ID.');
  }

  if (!config.titleToken) {
    throw new CliError('Missing title token. Pass --token or set GLITCH_TITLE_TOKEN.');
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
