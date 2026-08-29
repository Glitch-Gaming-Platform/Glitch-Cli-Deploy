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

  if (config.insecure) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }

  const client = deps.client || new DeploymentClient({ apiUrl: config.apiUrl, token: config.titleToken, fetchImpl: deps.fetch });

  if (config.buildId) {
    assertApiConfig(config);
    logger.info(`Resuming deployment wait for build ${config.buildId}...`);
    await client.listDeployments(config.titleId, { per_page: 1 });
    return { build: await waitForBuild(client, config, config.buildId, logger), resumed: true };
  }

  await validateDeploymentConfig(config);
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
      entry_point: config.entryPoint,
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
      const stage = build.processing_stage ? ` (${humanizeStage(build.processing_stage)})` : '';
      logger.info(`Build ${buildId} status: ${build.status}${stage}`);

      if (build.status === 'ready') {
        return build;
      }

      if (build.status === 'failed') {
        throw new CliError(formatBuildFailure(build, buildId));
      }

      if (build.status === 'inactive') {
        throw new CliError(`Build ${buildId} is inactive, not processing or ready. Verify that this is the intended finished build before requesting an allowed activation transition.`);
      }
    }

    await delay(config.pollIntervalMs);
  }

  throw new CliError(`Timed out waiting for build ${buildId}. No duplicate upload or activation was attempted. Resume with glitch-deploy deploy --build ${buildId} using the same title and token.`);
}

export function formatBuildFailure(build, fallbackBuildId = 'unknown') {
  const buildId = build?.id || fallbackBuildId;
  const code = build?.error_code || 'deployment_failed';
  const stage = build?.failure_stage || build?.failed_at_step || build?.processing_stage || 'unknown';
  const retryable = build?.retryable === true ? 'yes' : build?.retryable === false ? 'no' : 'unknown';
  const message = build?.error_message || build?.error_log || build?.error || build?.message || 'The deployment failed before it became publishable.';
  const remediation = build?.remediation ? ` Next step: ${build.remediation}` : '';

  return `Build ${buildId} failed. Code: ${code}. Stage: ${humanizeStage(stage)}. Retryable: ${retryable}. Message: ${message}.${remediation}`;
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

function humanizeStage(stage) {
  return String(stage || 'unknown')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
