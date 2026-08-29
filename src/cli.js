import { deploy, formatBuildFailure, listDeployments, validateToken } from './deploy.js';
import { CliError } from './errors.js';
import { formatBytes } from './format.js';
import { host, listReleases, rollback, usage } from './hosting.js';
import { parseArgv, resolveApiConfig, resolveDeployConfig, resolveHostingConfig } from './config.js';
import { saveCredentials, saveProjectLink } from './project.js';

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
    if (!parsed.positionals[0] && !parsed.options.source && !parsed.options.build && !parsed.options.buildId) {
      throw new CliError('Usage: glitch-deploy deploy <folder-or-zip> --title <title-id> --token <title-token>, or deploy --build <existing-build-id> to resume waiting.');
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

  if (parsed.command === 'login') {
    const env = deps.env || process.env;
    const token = parsed.options.token || env.GLITCH_HOSTING_TOKEN;
    if (!token) throw new CliError('Usage: glitch login --token <gl_host_...>');
    if (!String(token).startsWith('gl_host_')) throw new CliError('Website hosting requires a token beginning with gl_host_.');
    const filePath = await saveCredentials({
      hosting_token: token,
      title_id: parsed.options.title || env.GLITCH_TITLE_ID,
      api_url: parsed.options.apiUrl || env.GLITCH_API_URL,
      env: parsed.options.env || env.GLITCH_DEPLOY_ENV || 'production',
    }, env);
    logger.info(`Hosting credentials saved securely to ${filePath}.`);
    return;
  }

  if (parsed.command === 'link') {
    const env = deps.env || process.env;
    const titleId = parsed.options.title || env.GLITCH_TITLE_ID;
    const siteId = parsed.options.site || env.GLITCH_HOSTING_SITE_ID;
    const entryPoint = parsed.options.entry;
    if (!titleId || !siteId || !entryPoint) throw new CliError('Usage: glitch link --title <title-id> --site <hosting-site-id> --entry <proven-entry-path>');
    const filePath = await saveProjectLink({
      title_id: titleId,
      site_id: siteId,
      entry_point: entryPoint,
      env: parsed.options.env || env.GLITCH_DEPLOY_ENV || 'production',
      ...(parsed.options.apiUrl ? { api_url: parsed.options.apiUrl } : {}),
    }, deps.cwd || process.cwd());
    logger.info(`Linked this project in ${filePath}. No token was written to the project.`);
    return;
  }

  if (parsed.command === 'host') {
    const config = await resolveHostingConfig(parsed, deps.env || process.env, deps.cwd || process.cwd());
    const result = await host(config, {
      fetch: deps.fetch,
      client: deps.client,
      logger,
      onProgress: ({ uploadedBytes, totalBytes }) => logger.info(`Uploaded ${formatBytes(uploadedBytes)} / ${formatBytes(totalBytes)}`),
    });
    return result;
  }

  if (parsed.command === 'releases') {
    const config = await resolveHostingConfig(parsed, deps.env || process.env, deps.cwd || process.cwd());
    const response = await listReleases(config, { fetch: deps.fetch, client: deps.client });
    const items = Array.isArray(response?.data) ? response.data : Array.isArray(response?.data?.data) ? response.data.data : [];
    if (!items.length) logger.info('No website releases found.');
    for (const item of items) logger.info(`${item.id} ${item.version || ''} ${item.status || ''}`.trim());
    return response;
  }

  if (parsed.command === 'rollback' || parsed.command === 'promote') {
    const config = await resolveHostingConfig(parsed, deps.env || process.env, deps.cwd || process.cwd());
    const result = await rollback(config, parsed.positionals[0] || parsed.options.release, { fetch: deps.fetch, client: deps.client });
    logger.info(`Published release ${result.id || parsed.positionals[0]}.`);
    return result;
  }

  if (parsed.command === 'usage') {
    const config = await resolveHostingConfig(parsed, deps.env || process.env, deps.cwd || process.cwd());
    const response = await usage(config, { fetch: deps.fetch, client: deps.client });
    const dashboard = response?.data ?? response;
    const account = dashboard?.account || {};
    logger.info(`${formatBytes(account.used_bandwidth_bytes || 0)} used of ${formatBytes(account.included_bandwidth_bytes || 0)} this month (${account.plan || 'free'} plan).`);
    return response;
  }

  if (parsed.command === 'open') {
    const config = await resolveHostingConfig(parsed, deps.env || process.env, deps.cwd || process.cwd());
    const response = await usage(config, { fetch: deps.fetch, client: deps.client });
    const dashboard = response?.data ?? response;
    const sites = Array.isArray(dashboard?.sites?.data) ? dashboard.sites.data : dashboard?.sites || [];
    const site = sites.find((item) => item.id === config.siteId) || sites[0];
    if (!site?.url) throw new CliError('This hosting site does not have a public URL yet.');
    logger.info(site.url);
    return site.url;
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
      if (item.status === 'processing' && item.processing_stage) {
        logger.info(`  Stage: ${String(item.processing_stage).replace(/[_-]+/g, ' ')}`);
      }
      if (item.status === 'failed') {
        logger.info(`  ${formatBuildFailure(item)}`);
      }
    }

    return response;
  }

  throw new CliError(`Unknown command: ${parsed.command}`);
}

function helpText() {
  return `Glitch CLI

Usage:
  glitch login --token <gl_host_...>
  glitch link --title <title-id> --site <hosting-site-id> --entry <proven-entry-path>
  glitch host <folder-or-zip> --entry <proven-entry-path> [--version <version>] [--no-promote]
  glitch host --build <ready-node-build-id> --entry <proven-server-entry> [--version <version>]
  glitch releases
  glitch rollback <release-id>
  glitch usage
  glitch open
  glitch-deploy deploy <folder-or-zip> --title <title-id> --token <deploy-title-token> [options]
  glitch-deploy deploy --build <existing-build-id> --title <title-id> --token <deploy-title-token>
  glitch-deploy validate-token --title <title-id> --token <deploy-title-token>
  glitch-deploy status --title <title-id> --token <deploy-title-token>

Deploy options:
  --env production|local          API preset. Defaults to production.
  --api-url <url>                 Override the API base URL.
  --version <version>             Build version, max 20 characters.
  --entry <path>                  Proven entry inside the finished artifact. Hosting never guesses index.html or package.json.
  --build <build-id>              Resume polling an existing processing build; does not upload or activate it.
  --type <type>                   iframe, wasm, node, streamed_native, or pixel_streaming.
  --build-type <type>             production, playtest, or demo. Defaults to production.
  --ue-version <version>          Optional Unreal Engine version for Pixel Streaming routing.
  --var KEY=VALUE                 Add a custom variable. Can be repeated.
  --custom-json '{"key":"value"}' Add custom variables as JSON.
  --manifest <path>               Read glitch.deploy.json from an explicit path.
  --wait                          Poll until ready; failed/inactive builds exit with actionable diagnostics.
  --dry-run                       Validate and archive locally without uploading.
  --insecure                      Allow local self-signed TLS certificates.

Environment:
  GLITCH_HOSTING_TOKEN
  GLITCH_HOSTING_SITE_ID
  GLITCH_TITLE_ID
  GLITCH_TITLE_TOKEN
  GLITCH_API_URL
  GLITCH_DEPLOY_ENV
  GLITCH_DEPLOY_INSECURE=1
`;
}
