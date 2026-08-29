import fs from 'node:fs/promises';
import path from 'node:path';

import { CliError } from './errors.js';
import { findManifest, readManifest } from './manifest.js';
import { normalizeApiUrl } from './format.js';
import { readCredentials, readProjectLink } from './project.js';

export const API_PRESETS = {
  production: 'https://api.glitch.fun/api',
  local: 'https://api.glitch.local/api',
};

export function parseArgv(argv) {
  const tokens = [...argv];
  const command = tokens[0] && !tokens[0].startsWith('-') ? tokens.shift() : 'deploy';
  const options = {};
  const positionals = [];

  while (tokens.length > 0) {
    const token = tokens.shift();

    if (!token.startsWith('-')) {
      positionals.push(token);
      continue;
    }

    if (token === '--') {
      positionals.push(...tokens);
      break;
    }

    if (token.startsWith('--no-')) {
      options[toCamel(token.slice(5))] = false;
      continue;
    }

    const [rawKey, inlineValue] = token.slice(2).split(/=(.*)/s, 2);
    const key = toCamel(rawKey);
    const value = inlineValue !== undefined ? inlineValue : nextValue(tokens);

    if (key === 'var' || key === 'customVariable') {
      options.vars = [...(options.vars || []), value];
      continue;
    }

    options[key] = value;
  }

  return { command, options, positionals };
}

export async function resolveDeployConfig(parsed, env = process.env) {
  const sourcePath = parsed.positionals[0] || parsed.options.source;
  const manifestPath = await findManifest(sourcePath, parsed.options.manifest);
  const manifest = await readManifest(manifestPath);
  const packageVersion = sourcePath ? await readPackageVersion(sourcePath) : null;

  const deployEnv = parsed.options.env || env.GLITCH_DEPLOY_ENV || manifest.env || 'production';
  const apiUrl = normalizeApiUrl(parsed.options.apiUrl || env.GLITCH_API_URL || manifest.api_url || API_PRESETS[deployEnv]);

  if (!apiUrl) {
    throw new CliError(`Unknown deploy environment "${deployEnv}". Pass --api-url explicitly.`);
  }

  const customVariables = {
    ...(manifest.custom_variables || {}),
    ...(parseJsonOption(parsed.options.customJson, '--custom-json') || {}),
    ...parseVars(parsed.options.vars || []),
  };

  const entryPoint = parsed.options.entry || manifest.entry_point || await inferEntryPoint(sourcePath, customVariables);
  const deploymentType = parsed.options.type
    || parsed.options.deploymentType
    || manifest.deployment_type
    || await inferDeploymentType(sourcePath, entryPoint);

  return {
    sourcePath,
    buildId: parsed.options.build || parsed.options.buildId,
    manifestPath,
    env: deployEnv,
    apiUrl,
    titleId: parsed.options.title || parsed.options.titleId || env.GLITCH_TITLE_ID || manifest.title_id,
    titleToken: parsed.options.token || env.GLITCH_TITLE_TOKEN || env.GLITCH_API_TOKEN,
    versionString: parsed.options.version || parsed.options.versionString || manifest.version_string || manifest.version || packageVersion || timestampVersion(),
    entryPoint,
    buildType: parsed.options.buildType || manifest.build_type || 'production',
    deploymentType,
    ueVersion: parsed.options.ueVersion || manifest.ue_version,
    customVariables,
    wait: parsed.options.wait === true || parsed.options.wait === 'true' || Boolean(parsed.options.build || parsed.options.buildId),
    dryRun: parsed.options.dryRun === true || parsed.options.dryRun === 'true',
    insecure: parsed.options.insecure === true || parsed.options.insecure === 'true' || env.GLITCH_DEPLOY_INSECURE === '1',
    pollIntervalMs: Number(parsed.options.pollIntervalMs || env.GLITCH_DEPLOY_POLL_INTERVAL_MS || 5000),
    pollTimeoutMs: Number(parsed.options.pollTimeoutMs || env.GLITCH_DEPLOY_POLL_TIMEOUT_MS || 30 * 60 * 1000),
    concurrency: Number(parsed.options.concurrency || env.GLITCH_DEPLOY_CONCURRENCY || 4),
    partSize: parsed.options.partSize ? Number(parsed.options.partSize) : undefined,
  };
}

export async function resolveApiConfig(parsed, env = process.env) {
  const deployEnv = parsed.options.env || env.GLITCH_DEPLOY_ENV || 'production';
  const apiUrl = normalizeApiUrl(parsed.options.apiUrl || env.GLITCH_API_URL || API_PRESETS[deployEnv]);

  if (!apiUrl) {
    throw new CliError(`Unknown deploy environment "${deployEnv}". Pass --api-url explicitly.`);
  }

  return {
    env: deployEnv,
    apiUrl,
    titleId: parsed.options.title || parsed.options.titleId || env.GLITCH_TITLE_ID,
    titleToken: parsed.options.token || env.GLITCH_TITLE_TOKEN || env.GLITCH_API_TOKEN,
    insecure: parsed.options.insecure === true || parsed.options.insecure === 'true' || env.GLITCH_DEPLOY_INSECURE === '1',
  };
}

export async function resolveHostingConfig(parsed, env = process.env, cwd = process.cwd()) {
  const [project, credentials] = await Promise.all([readProjectLink(cwd), readCredentials(env)]);
  const deployEnv = parsed.options.env || env.GLITCH_DEPLOY_ENV || project.env || credentials.env || 'production';
  const apiUrl = normalizeApiUrl(parsed.options.apiUrl || env.GLITCH_API_URL || project.api_url || credentials.api_url || API_PRESETS[deployEnv]);
  if (!apiUrl) throw new CliError(`Unknown deploy environment "${deployEnv}". Pass --api-url explicitly.`);

  const sourcePath = parsed.positionals[0] || parsed.options.dir || parsed.options.source;
  return {
    env: deployEnv,
    apiUrl,
    sourcePath,
    buildId: parsed.options.build || parsed.options.buildId,
    titleId: parsed.options.title || parsed.options.titleId || env.GLITCH_TITLE_ID || project.title_id || credentials.title_id,
    siteId: parsed.options.site || parsed.options.siteId || env.GLITCH_HOSTING_SITE_ID || project.site_id,
    hostingToken: parsed.options.token || env.GLITCH_HOSTING_TOKEN || credentials.hosting_token,
    versionString: parsed.options.version || await readPackageVersion(sourcePath) || timestampVersion(),
    entryPoint: parsed.options.entry || project.entry_point,
    wait: parsed.options.wait === false ? false : true,
    promote: parsed.options.promote === false ? false : true,
    dryRun: parsed.options.dryRun === true || parsed.options.dryRun === 'true',
    insecure: parsed.options.insecure === true || parsed.options.insecure === 'true' || env.GLITCH_DEPLOY_INSECURE === '1',
    pollIntervalMs: Number(parsed.options.pollIntervalMs || env.GLITCH_DEPLOY_POLL_INTERVAL_MS || 5000),
    pollTimeoutMs: Number(parsed.options.pollTimeoutMs || env.GLITCH_DEPLOY_POLL_TIMEOUT_MS || 30 * 60 * 1000),
    perPage: Number(parsed.options.perPage || 20),
  };
}

function nextValue(tokens) {
  if (tokens[0] === undefined || tokens[0].startsWith('--')) {
    return true;
  }

  return tokens.shift();
}

function toCamel(value) {
  return value.replace(/-([a-z])/g, (_, character) => character.toUpperCase());
}

function parseVars(values) {
  const result = {};

  for (const value of values) {
    const separator = String(value).indexOf('=');
    if (separator <= 0) {
      throw new CliError(`Custom variables must use KEY=VALUE syntax: ${value}`);
    }

    result[String(value).slice(0, separator)] = String(value).slice(separator + 1);
  }

  return result;
}

function parseJsonOption(value, name) {
  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('expected a JSON object');
    }

    return parsed;
  } catch (error) {
    throw new CliError(`${name} must be a JSON object: ${error.message}`);
  }
}

async function inferDeploymentType(sourcePath, entryPoint) {
  if (/\.(sh|exe)$/i.test(entryPoint || '')) {
    return 'pixel_streaming';
  }

  if (sourcePath) {
    const absolute = path.resolve(sourcePath);
    const stat = await fs.stat(absolute).catch(() => null);
    if (stat?.isDirectory()) {
      if (await exists(path.join(absolute, 'package.json')) && await exists(path.join(absolute, 'Dockerfile'))) {
        return 'node';
      }

      if (await hasWasmSignal(absolute)) {
        return 'wasm';
      }
    }
  }

  return 'iframe';
}

async function inferEntryPoint(sourcePath, customVariables) {
  if (customVariables?.entry_point) {
    return customVariables.entry_point;
  }

  if (!sourcePath) {
    return undefined;
  }

  const absolute = path.resolve(sourcePath);
  const stat = await fs.stat(absolute).catch(() => null);

  if (!stat?.isDirectory()) {
    return undefined;
  }

  if (await exists(path.join(absolute, 'index.html'))) {
    return 'index.html';
  }

  const launchers = await fs.readdir(absolute).then((entries) => entries.filter((entry) => /\.(sh|exe)$/i.test(entry))).catch(() => []);
  if (launchers.length === 1) {
    return launchers[0];
  }

  return undefined;
}

async function readPackageVersion(sourcePath) {
  if (!sourcePath) return null;
  const absolute = path.resolve(sourcePath);
  const stat = await fs.stat(absolute).catch(() => null);
  const packagePath = stat?.isDirectory() ? path.join(absolute, 'package.json') : null;

  if (!packagePath || !await exists(packagePath)) {
    return null;
  }

  try {
    const packageJson = JSON.parse(await fs.readFile(packagePath, 'utf8'));
    return packageJson.version && String(packageJson.version).slice(0, 20);
  } catch {
    return null;
  }
}

async function hasWasmSignal(root) {
  const entries = await walkFiles(root).catch(() => []);
  return entries.some((entry) => entry.toLowerCase().endsWith('.wasm'));
}

async function walkFiles(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') {
      continue;
    }

    const absolute = path.join(root, entry.name);

    if (entry.isDirectory()) {
      files.push(...await walkFiles(absolute));
      continue;
    }

    files.push(absolute);
  }

  return files;
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function timestampVersion() {
  return new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 12);
}
