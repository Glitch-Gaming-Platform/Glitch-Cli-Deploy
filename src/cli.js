import { deploy, listDeployments, validateToken } from './deploy.js';
import { CliError } from './errors.js';
import { formatBytes } from './format.js';
import { parseArgv, resolveApiConfig, resolveDeployConfig } from './config.js';

export async function run(argv, deps = {}) {
  const parsed = parseArgv(argv);
  const logger = deps.logger || console;

  if (['help', '--help', '-h'].includes(parsed.command)) {
    logger.info(helpText());
    return;
  }

  if (parsed.options.help === true) {
    logger.info(helpText());
    return;
  }

  if (parsed.command === 'deploy') {
    if (!parsed.positionals[0] && !parsed.options.source) {
      throw new CliError('Usage: glitch-deploy deploy <folder-or-zip> --title <title-id> --token <title-token>');
    }

    const config = await resolveDeployConfig(parsed, deps.env || process.env);
    let lastPrinted = 0;

    const result = await deploy(config, {
      fetch: deps.fetch,
      client: deps.client,
      logger,
      onProgress: ({ uploadedBytes, totalBytes }) => {
        const now = Date.now();
        if (now - lastPrinted > 1000 || uploadedBytes === totalBytes) {
          lastPrinted = now;
          logger.info(`Uploaded ${formatBytes(uploadedBytes)} / ${formatBytes(totalBytes)}`);
        }
      },
    });

    if (result.build) {
      logger.info(`Build status: ${result.build.status || 'processing'}`);
    }

    return result;
  }

  if (parsed.command === 'validate-token') {
    const config = await resolveApiConfig(parsed, deps.env || process.env);
    await validateToken(config, { fetch: deps.fetch, client: deps.client });
    logger.info('Title token is valid for this title.');
    return;
  }

  if (parsed.command === 'status') {
    const config = await resolveApiConfig(parsed, deps.env || process.env);
    const response = await listDeployments(config, { fetch: deps.fetch, client: deps.client });
    const items = Array.isArray(response?.data) ? response.data : [];

    if (items.length === 0) {
      logger.info('No deployments found.');
      return response;
    }

    for (const item of items) {
      logger.info(`${item.id} ${item.version || item.version_string || ''} ${item.status || ''} ${item.deployment_type || ''}`.trim());
    }

    return response;
  }

  throw new CliError(`Unknown command: ${parsed.command}`);
}

function helpText() {
  return `Glitch CLI Deploy

Usage:
  glitch-deploy deploy <folder-or-zip> --title <title-id> --token <deploy-title-token> [options]
  glitch-deploy validate-token --title <title-id> --token <deploy-title-token>
  glitch-deploy status --title <title-id> --token <deploy-title-token>

Deploy options:
  --env production|local          API preset. Defaults to production.
  --api-url <url>                 Override the API base URL.
  --version <version>             Build version, max 20 characters.
  --entry <path>                  Entry point inside the ZIP. Defaults to index.html when present.
  --type <type>                   iframe, wasm, node, streamed_native, or pixel_streaming.
  --build-type <type>             production, playtest, or demo. Defaults to production.
  --ue-version <version>          Optional Unreal Engine version for Pixel Streaming routing.
  --var KEY=VALUE                 Add a custom variable. Can be repeated.
  --custom-json '{"key":"value"}' Add custom variables as JSON.
  --manifest <path>               Read glitch.deploy.json from an explicit path.
  --wait                          Poll until the build is ready, failed, or inactive.
  --dry-run                       Validate and archive locally without uploading.
  --insecure                      Allow local self-signed TLS certificates.

Environment:
  GLITCH_TITLE_ID
  GLITCH_TITLE_TOKEN
  GLITCH_API_URL
  GLITCH_DEPLOY_ENV
  GLITCH_DEPLOY_INSECURE=1
`;
}
