import fs from 'node:fs/promises';
import path from 'node:path';

import { CliError } from './errors.js';

export const DEFAULT_MANIFEST_NAMES = ['glitch.deploy.json', '.glitch/deploy.json'];

export async function findManifest(sourcePath, explicitPath) {
  if (explicitPath) {
    return path.resolve(explicitPath);
  }

  const candidates = [];
  if (sourcePath) {
    const absoluteSource = path.resolve(sourcePath);
    const stat = await statOrNull(absoluteSource);
    const baseDir = stat?.isDirectory() ? absoluteSource : path.dirname(absoluteSource);

    for (const name of DEFAULT_MANIFEST_NAMES) {
      candidates.push(path.join(baseDir, name));
    }
  }

  for (const name of DEFAULT_MANIFEST_NAMES) {
    candidates.push(path.resolve(name));
  }

  for (const candidate of candidates) {
    if (await exists(candidate)) {
      return candidate;
    }
  }

  return null;
}

export async function readManifest(manifestPath) {
  if (!manifestPath) {
    return {};
  }

  try {
    const contents = await fs.readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(contents);

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new CliError(`Manifest must be a JSON object: ${manifestPath}`);
    }

    return parsed;
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }

    throw new CliError(`Could not read manifest ${manifestPath}: ${error.message}`);
  }
}

async function exists(filePath) {
  return Boolean(await statOrNull(filePath));
}

async function statOrNull(filePath) {
  try {
    return await fs.stat(filePath);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }

    throw error;
  }
}
