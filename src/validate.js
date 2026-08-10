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
    await assertFileExists(path.join(sourcePath, context), 'package.json', 'Node deployments need package.json in the build context.');
    await assertFileExists(sourcePath, config.entryPoint, 'The executable Node/server entry was not found in the finished artifact.');
  }

  if (config.deploymentType === 'streamed_native' && config.customVariables.dockerfile) {
    assertSafeRelativePath(config.customVariables.dockerfile, 'custom_variables.dockerfile');
    await assertFileExists(sourcePath, config.customVariables.dockerfile, 'streamed_native dockerfile was not found.');
  }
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
