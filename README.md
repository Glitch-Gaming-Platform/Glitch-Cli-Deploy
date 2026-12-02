# Glitch CLI

The full Node CLI now handles two separate products:

- Managed website hosting, billed by bandwidth, with releases and rollback.
- Glitch Store distribution, which continues to use its separate distribution token and fee.

## Host A Game Website

Install the public CLI and save the hosting token created on the game's Hosting page:

```bash
npm install -g glitch-cli-deploy
glitch login --token "$GLITCH_HOSTING_TOKEN"
```

Build first, inspect the finished artifact, and prove the actual production entry. For a static build, use `index.html` only when that exact file is the real bootstrap. For a server build, use the executable module that binds `PORT`; never use `package.json` as a guessed entry. Then link the project. The link file contains only non-secret IDs and the proven entry path:

```bash
glitch link --title "your-title-id" --site "your-hosting-site-id" --entry "dist/index.html"
```

First check the game's **Deploy Game** page. If a compatible ready build already exists, reuse it without uploading the same files again:

```bash
glitch host --build "ready-game-build-id" --version 1.0.0 --entry "dist/index.html"
```

Only when the hosted website differs or no compatible build exists, build the game and publish its web folder:

```bash
npm run build
glitch host ./dist --version 1.0.0 --entry "index.html"
```

The same command accepts a prebuilt ZIP. By default it waits for release processing and publishes the release. Use `--no-promote` when the release should be prepared without going live.

For a server-rendered or Node game site, use a ready Node build from Glitch's existing build system:

```bash
glitch host --build "ready-node-build-id" --version 1.0.0 --entry "tools/hosting/server.mjs"
```

```bash
glitch releases
glitch rollback "an-earlier-release-id"
glitch usage
glitch open
```

`glitch usage` reports pooled monthly bandwidth for the business account. Reusing a build does not link Hosting release state to Store distribution state or consume the Store distribution fee.

Hosting credentials are saved with owner-only file permissions under the operating system's user configuration directory. For CI, skip `glitch login` and set `GLITCH_HOSTING_TOKEN`, `GLITCH_TITLE_ID`, and `GLITCH_HOSTING_SITE_ID` as protected secrets.

## Standalone Static Websites And Marketing Pages

For any title, the independently hosted static site does **not** have to be a
Store game build. For a marketing page, documentation, pre-order site, or other
standalone static web folder, use `glitch host ./folder --entry index.html`
with `GLITCH_HOSTING_TOKEN`, `GLITCH_TITLE_ID`, and `GLITCH_HOSTING_SITE_ID`.
This goes directly through the Hosting upload/release API and does **not** use
`glitch-deploy deploy` or a Store distribution token.

After publication, check the HTTPS response, page content, and the
`X-Glitch-Hosting-Site` and `X-Glitch-Hosting-Release` headers against the
expected identifiers. `ready` alone is not proof that a release is live.

If Azure rejects a signed upload with HTTP 403 `AuthenticationFailed`, stop:
this indicates a Hosting storage key/signing configuration problem, not an
invalid game archive. Do not disable TLS verification, embed any storage keys,
or repeatedly submit identical archives. Have the platform operator verify
the shared Hosting SAS signer and Azure storage account key, then retry once
it is corrected. The same remediation applies to all game websites.

The consolidated Azure Docker VM migration for existing game servers is an
operator-managed deployment path, distinct from the creator-facing static
Hosting and Store distribution workflows.

## Store Build Deployment

This repository provides two ways to upload a game build directly to the Glitch Backend without going through the Glitch Frontend.

- `glitch-deploy`: the full Node.js CLI.
- `glitch-deploy-basic`: a POSIX shell script for developers who do not have Node installed.

The CLI uses a **deploy-scoped title token** for title validation. Do not use user JWTs, cloud provider credentials, storage keys, or any backend-only secret with this tool. The title token is sent only as an `Authorization: Bearer ...` header to the Glitch API and is never printed by the CLI.

## Choose A CLI

Use the Node CLI when Node 18+ is available. It has the best ergonomics and parallel multipart uploads.

Use the basic shell CLI when the developer only has standard command-line tools. It runs under POSIX-compatible shells such as `sh`, `bash`, `zsh`, `dash`, `ash`, Git Bash, and WSL. It does not require Node, npm, cloud SDKs, or Glitch frontend access.

Both commands talk to the same backend endpoints and use the same deploy title token.

## Install The Node CLI

From this repository:

```bash
npm install
npm link
```

After linking, the command is available as:

```bash
glitch-deploy --help
```

The npm package also exposes the basic command when Node is available:

```bash
glitch-deploy-basic --help
```

## Use Without Node

For developers without Node, download or copy only this script:

```text
bin/glitch-deploy-basic
```

Make it executable:

```bash
chmod +x ./glitch-deploy-basic
```

Run a tool check:

```bash
./glitch-deploy-basic doctor
```

Required for real API calls:

- `curl`
- `sed`
- `wc`
- `tr`
- `mktemp`

Required for multipart S3 uploads:

- `dd`
- `awk`

Required only when deploying a folder instead of a prebuilt `.zip`:

- one of `zip`, `python3`, `7z`, `pwsh`, or `powershell`

Recommended for robust JSON parsing and `--wait`:

- `jq` or `python3`

If none of the archive tools are available, zip the game build with whatever tool the operating system provides and pass that `.zip` file to `glitch-deploy-basic`.

## Create A Deploy Title Token

Create the token from an authenticated backend request or from the Glitch title security/admin UI once the UI exposes deploy tokens.

API example:

```bash
curl -X POST "https://api.glitch.fun/api/titles/$GLITCH_TITLE_ID/tokens" \
  -H "Authorization: Bearer $GLITCH_USER_JWT" \
  -H "Content-Type: application/json" \
  -d '{
    "purpose": "deploy",
    "name": "Release CLI",
    "abilities": ["deployments:*"]
  }'
```

The response includes `full_token` once. Store it in your CI secret manager or local shell environment:

```bash
export GLITCH_TITLE_ID="your-title-uuid"
export GLITCH_TITLE_TOKEN="gl_deploy_..."
```

Minimum abilities:

- `deployments:read` validates the token and reads deployment status.
- `deployments:create` uploads and queues new deployments.
- `deployments:activate` allows status activation changes if a workflow adds that command later.
- `deployments:*` allows all deployment actions.

## Deploy From The Command Line

The most common production deployment is a WebGL/WASM/static web build with `index.html` at the root of the folder:

```bash
glitch-deploy deploy ./dist \
  --title "$GLITCH_TITLE_ID" \
  --token "$GLITCH_TITLE_TOKEN" \
  --version 1.0.0 \
  --entry index.html \
  --type wasm \
  --build-type production
```

Without Node, the equivalent command is:

```bash
./glitch-deploy-basic deploy ./dist \
  --title "$GLITCH_TITLE_ID" \
  --token "$GLITCH_TITLE_TOKEN" \
  --version 1.0.0 \
  --entry index.html \
  --type wasm \
  --build-type production
```

The CLI will:

1. Validate the title token against the selected title.
2. Validate the local artifact shape when deploying a folder.
3. Zip the folder if needed.
4. Start a backend upload session.
5. Upload to the backend-provided local URL or S3 multipart URLs.
6. Confirm deployment with the Glitch Backend.
7. Print the queued build id and status.

Deployment confirmation returns `processing`. That state is not publishable and
must not be manually activated. Use `--wait` to poll the same build id until it
becomes `ready`, `failed`, or `inactive`. If the terminal or CI runner is
interrupted after the build id is known, resume without another upload:

```bash
glitch-deploy deploy --build "existing-build-id"
```

The resume form only lists and polls the existing build. It never uploads,
confirms, or activates it.

No developer-authored smoke-test suite is required. Glitch runs mandatory
deployment-type acceptance gates that build variables cannot disable. The CLI
prints the current `processing_stage`; when the backend reports failure it exits
non-zero with the build id, `error_code`, `failure_stage`, retryability, sanitized
message, and remediation. A local poll timeout does not mark the build failed or
upload another copy—resume the same build id.

### Aegis bridge ownership

For any browser surface embedded in the Glitch Store, use the canonical bridge:

```html
<script src="https://api.glitch.fun/js/aegis-bridge.js" defer></script>
```

- `iframe` / `wasm`: Glitch injects it automatically when the exact entry is an HTML/HTM file. A non-HTML entry must add it manually to the actual browser page.
- `node`: normal `server.js`, Next.js/SSR layouts, templates, and generated responses are not rewritten. Add the tag once to the shared HTML layout. Only a physical HTML/HTM entry in the uploaded build context is auto-patched.
- `pixel_streaming`: discovered standard `player.html`/`player.htm` pages are patched automatically. Custom frontend filenames must add the tag themselves.
- `streamed_native`: add the tag to `vnc.html` or the actual noVNC/custom browser frontend inside the image.
- Generic Hosting container images are not rewritten. Add the bridge to the application layout only when that browser surface will also run inside the Store.

Do not copy the bridge into the repository, put secrets in `window.AEGIS_CONFIG`,
or replace real player-input reporting with timers or passive heartbeats. If CSP
is enabled, allow `https://api.glitch.fun` in `script-src`. Verify the final
served page loads `aegis-bridge.js` exactly once.

Wait for the deployment job to finish:

```bash
glitch-deploy deploy ./dist \
  --version 1.0.0 \
  --entry index.html \
  --type wasm \
  --wait
```

Basic shell equivalent:

```bash
./glitch-deploy-basic deploy ./dist \
  --version 1.0.0 \
  --entry index.html \
  --type wasm \
  --wait
```

Check token access:

```bash
glitch-deploy validate-token
./glitch-deploy-basic validate-token
```

List recent deployments:

```bash
glitch-deploy status
./glitch-deploy-basic status
```

## Local Testing

The backend local setup in `/docs/testing/README.md` requires PHP tests to run through Docker. For manual CLI testing against the local backend, start the backend stack and make sure `api.glitch.local` resolves to `127.0.0.1`.

Use the local API preset:

```bash
glitch-deploy deploy ./dist \
  --env local \
  --insecure \
  --title "$GLITCH_TITLE_ID" \
  --token "$GLITCH_TITLE_TOKEN" \
  --version local-001 \
  --entry index.html \
  --type iframe
```

`--env local` uses:

```text
https://api.glitch.local/api
```

`--insecure` is only for local self-signed certificates. You can also set:

```bash
export GLITCH_DEPLOY_ENV=local
export GLITCH_DEPLOY_INSECURE=1
```

Override the API URL directly when needed:

```bash
glitch-deploy deploy ./dist --api-url "http://localhost:8000/api"
./glitch-deploy-basic deploy ./dist --api-url "http://localhost:8000/api"
```

## Manifest

You can keep deployment settings in `glitch.deploy.json` at the root of the build folder:

```json
{
  "title_id": "your-title-uuid",
  "version": "1.0.0",
  "entry_point": "index.html",
  "deployment_type": "wasm",
  "build_type": "production",
  "custom_variables": {
    "renderer": "webgl"
  }
}
```

Then deploy with:

```bash
glitch-deploy deploy ./dist --token "$GLITCH_TITLE_TOKEN"
./glitch-deploy-basic deploy ./dist --token "$GLITCH_TITLE_TOKEN"
```

CLI flags override manifest values. Environment variables override only values not supplied by flags or the manifest where applicable.

Do not put `title_token` in the manifest. Both CLIs require tokens to come from `--token`, `GLITCH_TITLE_TOKEN`, or `GLITCH_API_TOKEN` so secrets do not land in source-controlled build files.

## Engine Examples

Unity WebGL:

```bash
glitch-deploy deploy ./Builds/WebGL \
  --version 1.0.0 \
  --entry index.html \
  --type wasm

./glitch-deploy-basic deploy ./Builds/WebGL \
  --version 1.0.0 \
  --entry index.html \
  --type wasm
```

Godot Web export:

```bash
glitch-deploy deploy ./export/web \
  --version 1.0.0 \
  --entry index.html \
  --type wasm

./glitch-deploy-basic deploy ./export/web \
  --version 1.0.0 \
  --entry index.html \
  --type wasm
```

GameMaker, RPG Maker, Construct, or custom HTML5:

```bash
glitch-deploy deploy ./html5-build \
  --version 1.0.0 \
  --entry index.html \
  --type iframe

./glitch-deploy-basic deploy ./html5-build \
  --version 1.0.0 \
  --entry index.html \
  --type iframe
```

Unreal Pixel Streaming Linux package:

```bash
glitch-deploy deploy ./Packaged/Linux \
  --version 1.0.0 \
  --entry MyGame.sh \
  --type pixel_streaming \
  --ue-version 5.6

./glitch-deploy-basic deploy ./Packaged/Linux \
  --version 1.0.0 \
  --entry MyGame.sh \
  --type pixel_streaming \
  --ue-version 5.6
```

Unreal Pixel Streaming Windows package:

```bash
glitch-deploy deploy ./Packaged/Windows \
  --version 1.0.0 \
  --entry MyGame.exe \
  --type pixel_streaming \
  --ue-version 5.6

./glitch-deploy-basic deploy ./Packaged/Windows \
  --version 1.0.0 \
  --entry MyGame.exe \
  --type pixel_streaming \
  --ue-version 5.6
```

Node/container deployment:

```bash
glitch-deploy deploy ./server-build \
  --version 1.0.0 \
  --entry tools/hosting/server.mjs \
  --type node \
  --var dockerfile=Dockerfile \
  --var build_context=. \
  --var HOST=0.0.0.0 \
  --var PORT=3000 \
  --var target_port=3000

./glitch-deploy-basic deploy ./server-build \
  --version 1.0.0 \
  --entry tools/hosting/server.mjs \
  --type node \
  --var dockerfile=Dockerfile \
  --var build_context=. \
  --var HOST=0.0.0.0 \
  --var PORT=3000 \
  --var target_port=3000
```

Streamed native deployment:

```bash
glitch-deploy deploy ./native-stream \
  --version 1.0.0 \
  --entry "vnc.html?autoconnect=1&resize=scale&quality=8&compression=1&shared=1" \
  --type streamed_native \
  --var dockerfile=docker/Dockerfile.glitch-web \
  --var target_port=6080

./glitch-deploy-basic deploy ./native-stream \
  --version 1.0.0 \
  --entry "vnc.html?autoconnect=1&resize=scale&quality=8&compression=1&shared=1" \
  --type streamed_native \
  --var dockerfile=docker/Dockerfile.glitch-web \
  --var target_port=6080
```

## Artifact Rules

- ZIP contents must contain the game files at the root, not an extra parent folder.
- Every deployment needs a proven `--entry` path inside the finished artifact. `index.html` is valid only when it exists there and is the real browser bootstrap.
- Pixel Streaming deployments need a root `.sh` or `.exe` launcher.
- Node deployments need `package.json`, a separate executable production entry, and a production `Dockerfile` in the same build context. Put `Dockerfile` at the ZIP root by default. `package.json` itself is rejected as the entry.
- Node applications must bind `HOST=0.0.0.0`. The CLI requires explicit matching `PORT` and `target_port` values and requires the Dockerfile to `EXPOSE` that same port. The standard contract is port 3000.
- `--version` must be 20 characters or fewer because the backend stores it as `version_string`.
- Do not include secrets in `glitch.deploy.json`; use environment variables or CI secrets.

## All Options

Node CLI:

```text
glitch-deploy deploy <folder-or-zip>
  --env production|local
  --api-url <url>
  --title <title-id>
  --token <deploy-title-token>
  --version <version>
  --entry <relative-entry-path>
  --type iframe|wasm|node|streamed_native|pixel_streaming
  --build-type production|playtest|demo
  --ue-version <version>
  --var KEY=VALUE
  --custom-json '{"key":"value"}'
  --manifest <path>
  --wait
  --dry-run
  --insecure
```

Basic shell CLI:

```text
glitch-deploy-basic deploy <folder-or-zip>
  --env production|local
  --api-url <url>
  --title <title-id>
  --token <deploy-title-token>
  --version <version>
  --entry <relative-entry-path>
  --type iframe|wasm|node|streamed_native|pixel_streaming
  --build-type production|playtest|demo
  --ue-version <version>
  --var KEY=VALUE
  --manifest <path>
  --wait
  --dry-run
  --insecure
```

Supported environment variables:

```text
GLITCH_TITLE_ID
GLITCH_TITLE_TOKEN
GLITCH_API_URL
GLITCH_DEPLOY_ENV
GLITCH_DEPLOY_INSECURE=1
GLITCH_DEPLOY_CONCURRENCY=4
GLITCH_DEPLOY_PART_SIZE=10485760
GLITCH_DEPLOY_POLL_INTERVAL_MS=5000
GLITCH_DEPLOY_POLL_TIMEOUT_MS=1800000
GLITCH_DEPLOY_POLL_INTERVAL_SECONDS=5
GLITCH_DEPLOY_POLL_TIMEOUT_SECONDS=1800
```

`GLITCH_DEPLOY_CONCURRENCY`, `GLITCH_DEPLOY_POLL_INTERVAL_MS`, and `GLITCH_DEPLOY_POLL_TIMEOUT_MS` are used by the Node CLI. The basic shell CLI uploads multipart parts sequentially and uses the `SECONDS` polling variables.

## Test

CLI tests:

```bash
npm test
npm run lint
```

The test suite covers both implementations:

- Node CLI config, validation, dry-run, local upload fallback, and multipart upload.
- Basic shell help, `doctor`, dry-run folder archiving, title-token secret refusal in manifests, unsafe entry rejection, local upload fallback, and multipart upload with ETag completion.

Backend deployment/token tests must be run through Docker from the backend repository:

```bash
docker exec glitch_php bash -lc 'cd /code && XDEBUG_MODE=off php artisan test tests/Unit/TitleTokenTest.php tests/Routes/TitleTokenControllerTest.php tests/Routes/GameDeploymentControllerTest.php tests/Routes/DeveloperToolBillingGateTest.php'
```
