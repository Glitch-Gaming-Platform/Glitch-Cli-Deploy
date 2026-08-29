import fs from 'node:fs/promises';
import path from 'node:path';

import { CliError } from './errors.js';

export const BUILD_TYPES = new Set(['production', 'playtest', 'demo']);
export const DEPLOYMENT_TYPES = new Set(['iframe', 'wasm', 'node', 'streamed_native', 'pixel_streaming']);

export function assertSafeRelativePath(value, fieldName) {
  if (!value) {
    return;
  }

  const pathOnly = String(value).split('?', 1)[0];

  if (
    pathOnly.includes('\0')
    || pathOnly.includes('..')
    || path.isAbsolute(pathOnly)
    || /^[A-Za-z]:[\\/]/.test(pathOnly)
  ) {
    throw new CliError(`${fieldName} must be a relative path inside the deployment artifact.`);
  }
}

export async function validateDeploymentConfig(config) {
  if (!config.titleId) {
    throw new CliError('Missing title id. Pass --title or set GLITCH_TITLE_ID.');
  }

  if (!config.titleToken) {
    throw new CliError('Missing title token. Pass --token or set GLITCH_TITLE_TOKEN.');
  }

  if (!BUILD_TYPES.has(config.buildType)) {
    throw new CliError(`Invalid build type "${config.buildType}". Use production, playtest, or demo.`);
  }

  if (!DEPLOYMENT_TYPES.has(config.deploymentType)) {
    throw new CliError(`Invalid deployment type "${config.deploymentType}".`);
  }

  if (!config.versionString || config.versionString.length > 20) {
    throw new CliError('version_string must be present and 20 characters or fewer.');
  }

  if (!config.entryPoint) {
    throw new CliError('Missing proven entry path. Inspect the finished build or ZIP, run that exact entry in production-like conditions, then pass --entry <path>.');
  }
  if (String(config.entryPoint).replace(/^\.\//, '') === 'package.json') {
    throw new CliError('package.json is project metadata, not a production entry. Pass the real browser bootstrap, executable server module, launcher, or verified container entry.');
  }
  assertSafeRelativePath(config.entryPoint, 'entry_point');

  if (config.sourcePath) {
    await validateSourceForDeployment(config);
  }
}

export async function validateSourceForDeployment(config) {
  const sourcePath = path.resolve(config.sourcePath);
  const stat = await fs.stat(sourcePath).catch((error) => {
    if (error.code === 'ENOENT') {
      throw new CliError(`Source path does not exist: ${sourcePath}`);
    }

    throw error;
  });

  if (stat.isFile()) {
    if (!sourcePath.toLowerCase().endsWith('.zip')) {
      throw new CliError('File sources must be .zip archives.');
    }

    return;
  }

  if (!stat.isDirectory()) {
    throw new CliError('Source must be a deployment folder or .zip archive.');
  }

  if (['iframe', 'wasm'].includes(config.deploymentType)) {
    await assertFileExists(sourcePath, config.entryPoint || 'index.html', 'Static web deployments need a root entry HTML file.');
  }

  if (config.deploymentType === 'pixel_streaming') {
    if (!config.entryPoint || !/\.(sh|exe)$/i.test(config.entryPoint)) {
      throw new CliError('Pixel Streaming deployments need --entry pointing to a .sh or .exe launcher at the artifact root.');
    }

    await assertFileExists(sourcePath, config.entryPoint, 'Pixel Streaming launcher was not found.');
  }

  if (config.deploymentType === 'node') {
    const context = config.customVariables.build_context || config.customVariables.context || '.';
    assertSafeRelativePath(context, 'build_context');
    const contextPath = path.join(sourcePath, context);
    const dockerfile = config.customVariables.dockerfile
      || config.customVariables.docker_file
      || config.customVariables.dockerfile_path
      || 'Dockerfile';
    assertSafeRelativePath(dockerfile, 'dockerfile');
    await assertFileExists(contextPath, 'package.json', 'Node deployments need package.json in the build context.');
    await assertFileExists(contextPath, dockerfile, 'Node deployments need a production Dockerfile in the same build context as package.json.');
    await assertFileExists(sourcePath, config.entryPoint, 'The executable Node/server entry was not found in the finished artifact.');
    await validateNodeContainerContract(contextPath, dockerfile, config.customVariables);
  }

  if (config.deploymentType === 'streamed_native' && config.customVariables.dockerfile) {
    assertSafeRelativePath(config.customVariables.dockerfile, 'custom_variables.dockerfile');
    await assertFileExists(sourcePath, config.customVariables.dockerfile, 'streamed_native dockerfile was not found.');
  }
}

async function validateNodeContainerContract(contextPath, dockerfile, customVariables) {
  const host = deploymentValue(customVariables, ['HOST', 'host']);
  if (host !== '0.0.0.0') {
    throw new CliError('Node deployments must set custom_variables.HOST=0.0.0.0 so the container accepts public ingress.');
  }

  const appPort = parsePort(deploymentValue(customVariables, ['PORT', 'port']), 'custom_variables.PORT');
  const targetPort = parsePort(deploymentValue(customVariables, ['target_port', 'TARGET_PORT']), 'custom_variables.target_port');
  if (appPort === null || targetPort === null) {
    throw new CliError('Node deployments must set both custom_variables.PORT and custom_variables.target_port to the same explicit port.');
  }
  if (appPort !== targetPort) {
    throw new CliError(`Node port mismatch: PORT=${appPort} but target_port=${targetPort}. Use one explicit container port.`);
  }

  const contents = await fs.readFile(path.join(contextPath, dockerfile), 'utf8');
  const exposedPorts = [];
  for (const match of contents.matchAll(/^EXPOSE\s+([^\r\n#]+)/gim)) {
    for (const value of match[1].trim().split(/\s+/)) {
      const portMatch = value.match(/^(\d+)(?:\/tcp)?$/i);
      if (portMatch) exposedPorts.push(Number(portMatch[1]));
    }
  }
  if (!exposedPorts.includes(targetPort)) {
    throw new CliError(`Node Dockerfile must contain EXPOSE ${targetPort} to match PORT and target_port.`);
  }
}

function deploymentValue(values, keys) {
  for (const key of keys) {
    if (values?.[key] !== undefined && values[key] !== null && String(values[key]).trim() !== '') {
      return String(values[key]).trim();
    }
  }
  return null;
}

function parsePort(value, label) {
  if (value === null) return null;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new CliError(`${label} must be an integer from 1 to 65535.`);
  }
  return Number(value);
}

async function assertFileExists(root, relativePath, message) {
  assertSafeRelativePath(relativePath, 'path');

  const stat = await fs.stat(path.join(root, relativePath)).catch((error) => {
    if (error.code === 'ENOENT') {
      throw new CliError(`${message} Missing: ${relativePath}`);
    }

    throw error;
  });

  if (!stat.isFile()) {
    throw new CliError(`${message} Not a file: ${relativePath}`);
  }
}
