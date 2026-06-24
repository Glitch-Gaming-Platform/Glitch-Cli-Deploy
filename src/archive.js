import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import archiver from 'archiver';

import { CliError } from './errors.js';

const DEFAULT_EXCLUDES = new Set([
  '.git',
  '.glitch',
  '.glitch-deploy',
  'glitch.deploy.json',
  'node_modules',
  '.DS_Store',
]);

export async function prepareArchive(sourcePath) {
  const absoluteSource = path.resolve(sourcePath);
  const stat = await fsp.stat(absoluteSource).catch((error) => {
    if (error.code === 'ENOENT') {
      throw new CliError(`Source path does not exist: ${absoluteSource}`);
    }

    throw error;
  });

  if (stat.isFile()) {
    if (!absoluteSource.toLowerCase().endsWith('.zip')) {
      throw new CliError('File sources must be .zip archives.');
    }

    return {
      archivePath: absoluteSource,
      sourceType: 'zip',
      size: stat.size,
      cleanup: async () => {},
    };
  }

  if (!stat.isDirectory()) {
    throw new CliError('Source must be a directory or .zip archive.');
  }

  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'glitch-deploy-'));
  const archivePath = path.join(tempRoot, 'build.zip');

  await zipDirectory(absoluteSource, archivePath);
  const archiveStat = await fsp.stat(archivePath);

  return {
    archivePath,
    sourceType: 'directory',
    size: archiveStat.size,
    cleanup: async () => {
      await fsp.rm(tempRoot, { recursive: true, force: true });
    },
  };
}

async function zipDirectory(sourceDir, archivePath) {
  await new Promise((resolve, reject) => {
    const output = fs.createWriteStream(archivePath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', resolve);
    output.on('error', reject);
    archive.on('error', reject);
    archive.pipe(output);

    archive.directory(sourceDir, false, (entry) => {
      const firstSegment = entry.name.split(/[\\/]/, 1)[0];

      if (DEFAULT_EXCLUDES.has(firstSegment)) {
        return false;
      }

      return entry;
    });

    archive.finalize();
  });
}
