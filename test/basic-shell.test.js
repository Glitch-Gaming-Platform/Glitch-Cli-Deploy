import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const root = path.resolve(new URL('..', import.meta.url).pathname);
const script = path.join(root, 'bin', 'glitch-deploy-basic');

test('basic shell help works without Node-specific runtime', async () => {
  const result = await runBasic(['--help']);

  assert.match(result.stdout, /Glitch Basic Deploy/);
  assert.match(result.stdout, /validate-token/);
});

test('basic shell doctor reports missing tools instead of failing', async () => {
  const fakeRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-basic-doctor-'));

  const result = await runBasic(['doctor'], {
    PATH: fakeRoot,
  });

  assert.match(result.stdout, /missing curl/);
  assert.match(result.stdout, /missing zip, python3, 7z, pwsh, or powershell/);

  await fs.rm(fakeRoot, { recursive: true, force: true });
});

test('basic shell validate-token explains when curl is unavailable', async () => {
  const fakeRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-basic-no-curl-'));

  await assert.rejects(
    () => runBasic(['validate-token', '--title', 'title-1', '--token', 'gl_deploy_secret'], {
      PATH: fakeRoot,
    }),
    /Missing required tool: curl/,
  );

  await fs.rm(fakeRoot, { recursive: true, force: true });
});

test('basic shell deploys a prebuilt zip through local upload fallback', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-basic-local-'));
  const fakeBin = path.join(temp, 'bin');
  const logFile = path.join(temp, 'curl.log');
  const zipFile = path.join(temp, 'build.zip');

  await fs.mkdir(fakeBin);
  await fs.writeFile(zipFile, 'not-a-real-zip-but-good-enough-for-upload-tests');
  await writeFakeCurl(fakeBin);

  const result = await runBasic([
    'deploy',
    zipFile,
    '--api-url',
    'https://api.test/api',
    '--title',
    'title-1',
    '--token',
    'gl_deploy_secret',
    '--version',
    '1.0.0',
    '--entry',
    'index.html',
    '--type',
    'iframe',
    '--var',
    'CHANNEL=beta',
  ], {
    PATH: `${fakeBin}:${process.env.PATH}`,
    FAKE_CURL_LOG: logFile,
  });

  const log = await fs.readFile(logFile, 'utf8');

  assert.match(result.stderr, /Validating title token/);
  assert.match(result.stderr, /Upload complete/);
  assert.match(result.stderr, /Deployment queued: build-1/);
  assert.match(log, /POST https:\/\/api\.test\/api\/titles\/title-1\/deployments\/confirm/);
  assert.match(log, /"custom_variables":\{"CHANNEL":"beta"\}/);
  assert.doesNotMatch(result.stderr, /gl_deploy_secret/);

  await fs.rm(temp, { recursive: true, force: true });
});

test('basic shell uploads multipart archives and completes with ETags', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-basic-multipart-'));
  const fakeBin = path.join(temp, 'bin');
  const logFile = path.join(temp, 'curl.log');
  const zipFile = path.join(temp, 'build.zip');

  await fs.mkdir(fakeBin);
  await fs.writeFile(zipFile, Buffer.alloc(6 * 1024 * 1024, 1));
  await writeFakeCurl(fakeBin);

  const result = await runBasic([
    'deploy',
    zipFile,
    '--api-url',
    'https://api.test/api',
    '--title',
    'title-1',
    '--token',
    'gl_deploy_secret',
    '--version',
    '1.0.0',
    '--entry',
    'index.html',
    '--type',
    'iframe',
  ], {
    PATH: `${fakeBin}:${process.env.PATH}`,
    FAKE_CURL_LOG: logFile,
    FAKE_CURL_MULTIPART: '1',
    GLITCH_DEPLOY_PART_SIZE: String(5 * 1024 * 1024),
  });

  const log = await fs.readFile(logFile, 'utf8');

  assert.match(result.stderr, /Uploading part 1 of 2/);
  assert.match(result.stderr, /Uploading part 2 of 2/);
  assert.match(log, /POST https:\/\/api\.test\/api\/titles\/title-1\/deployments\/multipart\/complete/);
  assert.match(log, /"PartNumber":1/);
  assert.match(log, /"ETag":"\\"etag-1\\""/);
  assert.match(log, /"PartNumber":2/);
  assert.match(log, /"ETag":"\\"etag-2\\""/);

  await fs.rm(temp, { recursive: true, force: true });
});


test('basic shell dry-run zips folders without calling curl', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-basic-dry-'));
  const fakeBin = path.join(temp, 'bin');
  const dist = path.join(temp, 'dist');

  await fs.mkdir(fakeBin);
  await fs.mkdir(dist);
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html>');
  await fs.writeFile(path.join(fakeBin, 'curl'), '#!/usr/bin/env sh\nexit 99\n');
  await fs.chmod(path.join(fakeBin, 'curl'), 0o755);

  const result = await runBasic([
    'deploy',
    dist,
    '--title',
    'title-1',
    '--token',
    'gl_deploy_secret',
    '--version',
    '1.0.0',
    '--entry',
    'index.html',
    '--type',
    'iframe',
    '--dry-run',
  ], {
    PATH: `${fakeBin}:${process.env.PATH}`,
  });

  assert.match(result.stderr, /Archive ready:/);
  assert.match(result.stderr, /Dry run complete/);

  await fs.rm(temp, { recursive: true, force: true });
});

test('basic shell refuses title tokens stored in manifests', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-basic-manifest-'));
  const dist = path.join(temp, 'dist');

  await fs.mkdir(dist);
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html>');
  await fs.writeFile(path.join(dist, 'glitch.deploy.json'), JSON.stringify({
    title_id: 'title-from-manifest',
    title_token: 'gl_deploy_do_not_use',
    version: '1.0.0',
    entry_point: 'index.html',
    deployment_type: 'iframe',
  }));

  await assert.rejects(
    () => runBasic(['deploy', dist, '--dry-run']),
    /Missing title token/,
  );

  await fs.rm(temp, { recursive: true, force: true });
});

test('basic shell rejects unsafe entry paths', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-basic-entry-'));
  const zipFile = path.join(temp, 'build.zip');

  await fs.writeFile(zipFile, 'zip');

  await assert.rejects(
    () => runBasic([
      'deploy',
      zipFile,
      '--title',
      'title-1',
      '--token',
      'gl_deploy_secret',
      '--version',
      '1.0.0',
      '--entry',
      '../index.html',
      '--type',
      'iframe',
      '--dry-run',
    ]),
    /entry_point must be a relative path/,
  );

  await fs.rm(temp, { recursive: true, force: true });
});

test('basic shell rejects non-zip file sources and too-long versions', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-basic-source-'));
  const filePath = path.join(temp, 'build.txt');
  const zipPath = path.join(temp, 'build.zip');

  await fs.writeFile(filePath, 'not zip');
  await fs.writeFile(zipPath, 'zip');

  await assert.rejects(
    () => runBasic([
      'deploy',
      filePath,
      '--title',
      'title-1',
      '--token',
      'gl_deploy_secret',
      '--version',
      '1.0.0',
      '--entry',
      'index.html',
      '--type',
      'iframe',
      '--dry-run',
    ]),
    /File sources must be .zip archives/,
  );

  await assert.rejects(
    () => runBasic([
      'deploy',
      zipPath,
      '--title',
      'title-1',
      '--token',
      'gl_deploy_secret',
      '--version',
      '123456789012345678901',
      '--entry',
      'index.html',
      '--type',
      'iframe',
      '--dry-run',
    ]),
    /Version must be 20 characters or fewer/,
  );

  await fs.rm(temp, { recursive: true, force: true });
});

test('basic shell wait reports actionable backend deployment failures', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'glitch-basic-failure-'));
  const fakeBin = path.join(temp, 'bin');
  const zipFile = path.join(temp, 'build.zip');

  await fs.mkdir(fakeBin);
  await fs.writeFile(zipFile, 'zip');
  await writeFakeCurl(fakeBin);

  await assert.rejects(() => runBasic([
    'deploy',
    zipFile,
    '--api-url',
    'https://api.test/api',
    '--title',
    'title-1',
    '--token',
    'gl_deploy_secret',
    '--version',
    '1.0.0',
    '--entry',
    'index.html',
    '--type',
    'iframe',
    '--wait',
  ], {
    PATH: `${fakeBin}:${process.env.PATH}`,
    FAKE_CURL_BUILD_STATUS: 'failed',
  }), (error) => {
    assert.match(error.stderr, /Build build-1 failed/);
    assert.match(error.stderr, /Code: invalid_artifact/);
    assert.match(error.stderr, /Stage: validating_artifact/);
    assert.match(error.stderr, /Next step: Add the production Dockerfile/);
    return true;
  });

  await fs.rm(temp, { recursive: true, force: true });
});

async function runBasic(args, env = {}) {
  return execFileAsync('/bin/sh', [script, ...args], {
    cwd: root,
    env: {
      ...process.env,
      ...env,
      GLITCH_TITLE_ID: env.GLITCH_TITLE_ID ?? '',
      GLITCH_TITLE_TOKEN: env.GLITCH_TITLE_TOKEN ?? '',
      GLITCH_API_TOKEN: env.GLITCH_API_TOKEN ?? '',
    },
    maxBuffer: 1024 * 1024,
  });
}

async function writeFakeCurl(fakeBin) {
  const fakeCurl = `#!/usr/bin/env sh
out=""
headers=""
method="GET"
data=""
url=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -X) shift; method="$1"; shift ;;
    -o) shift; out="$1"; shift ;;
    -D) shift; headers="$1"; shift ;;
    -w) shift; shift ;;
    -H) shift; shift ;;
    --data|--data-binary) shift; data="$1"; shift ;;
    -sS|-k) shift ;;
    --*) shift ;;
    -*) shift ;;
    *) url="$1"; shift ;;
  esac
done

body=""
status="200"
case "$method $url" in
  "GET "*"/deployments?per_page=1")
    body='{"data":[]}'
    ;;
  "POST "*"/deployments/multipart/initiate")
    if [ "$FAKE_CURL_MULTIPART" = "1" ]; then
      body='{"upload_id":"upload-1","file_path":"pending_game_uploads/title-1/build.zip"}'
    else
      body='{"is_local":true,"upload_url":"https://upload.local/build.zip","file_path":"pending_game_uploads/title-1/build.zip"}'
    fi
    ;;
  "POST "*"/deployments/multipart/urls")
    body='{"urls":{"1":"https://s3.local/1","2":"https://s3.local/2"}}'
    ;;
  "POST "*"/deployments/multipart/complete")
    body='{"success":true}'
    ;;
  "PUT https://upload.local/build.zip")
    body=''
    ;;
  "PUT https://s3.local/1")
    body=''
    ;;
  "PUT https://s3.local/2")
    body=''
    ;;
  "POST "*"/deployments/confirm")
    body='{"id":"build-1","status":"processing"}'
    ;;
  "GET "*"/deployments?per_page=50")
    if [ "$FAKE_CURL_BUILD_STATUS" = "failed" ]; then
      body='{"data":[{"id":"build-1","status":"failed","error_code":"invalid_artifact","failure_stage":"validating_artifact","retryable":false,"error_message":"The root Dockerfile is missing.","remediation":"Add the production Dockerfile and upload a new build."}]}'
    else
      body='{"data":[{"id":"build-1","status":"ready"}]}'
    fi
    ;;
  *)
    body='{"error":"unexpected fake curl request"}'
    status="500"
    ;;
esac

if [ -n "$headers" ]; then
  case "$url" in
    */2) etag='"etag-2"' ;;
    *) etag='"etag-1"' ;;
  esac
  printf 'HTTP/1.1 %s OK\\r\\nETag: %s\\r\\n\\r\\n' "$status" "$etag" > "$headers"
fi

if [ -n "$FAKE_CURL_LOG" ]; then
  {
    printf '%s %s\\n' "$method" "$url"
    if [ -n "$data" ]; then
      printf '%s\\n' "$data"
    fi
  } >> "$FAKE_CURL_LOG"
fi

if [ -n "$out" ]; then
  printf '%s' "$body" > "$out"
else
  printf '%s' "$body"
fi
printf '%s' "$status"
`;

  const curlPath = path.join(fakeBin, 'curl');
  await fs.writeFile(curlPath, fakeCurl);
  await fs.chmod(curlPath, 0o755);
}
