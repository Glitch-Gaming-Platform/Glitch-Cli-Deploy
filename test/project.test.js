import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { parseArgv, resolveHostingConfig } from '../src/config.js';
import { readCredentials, readProjectLink, saveCredentials, saveProjectLink } from '../src/project.js';

test('credentials are private and project links never contain tokens', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-project-test-'));
  const env = { XDG_CONFIG_HOME: path.join(root, 'config') };
  const credentialFile = await saveCredentials({ hosting_token: 'gl_host_secret', title_id: 'title-1' }, env);
  const linkFile = await saveProjectLink({ title_id: 'title-1', site_id: 'site-1' }, root);

  assert.equal((await fs.stat(credentialFile)).mode & 0o777, 0o600);
  assert.equal((await readCredentials(env)).hosting_token, 'gl_host_secret');
  assert.equal((await readProjectLink(root)).site_id, 'site-1');
  assert.doesNotMatch(await fs.readFile(linkFile, 'utf8'), /gl_host_secret/);

  const config = await resolveHostingConfig(parseArgv(['host', 'dist']), env, root);
  assert.equal(config.titleId, 'title-1');
  assert.equal(config.siteId, 'site-1');
  assert.equal(config.hostingToken, 'gl_host_secret');
  await fs.rm(root, { recursive: true, force: true });
});
