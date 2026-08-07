import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { CliError } from './errors.js';

export const PROJECT_CONFIG_PATH = path.join('.glitch', 'hosting.json');

export function credentialsPath(env = process.env) {
  const configRoot = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(configRoot, 'glitch', 'credentials.json');
}

export async function saveCredentials(data, env = process.env) {
  const filePath = credentialsPath(env);
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  await fs.chmod(filePath, 0o600);
  return filePath;
}

export async function readCredentials(env = process.env) {
  return readJson(credentialsPath(env));
}

export async function saveProjectLink(data, cwd = process.cwd()) {
  const filePath = path.join(cwd, PROJECT_CONFIG_PATH);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`);
  return filePath;
}

export async function readProjectLink(cwd = process.cwd()) {
  return readJson(path.join(cwd, PROJECT_CONFIG_PATH));
}

async function readJson(filePath) {
  try {
    const value = JSON.parse(await fs.readFile(filePath, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    if (error instanceof SyntaxError) throw new CliError(`Invalid JSON in ${filePath}.`);
    throw error;
  }
}
