# Glitch CLI Deploy

`glitch-deploy` uploads a game build directly to the Glitch Backend without going through the Glitch Frontend.

The CLI uses a **deploy-scoped title token** for title validation. Do not use user JWTs, cloud provider credentials, storage keys, or any backend-only secret with this tool. The title token is sent only as an `Authorization: Bearer ...` header to the Glitch API and is never printed by the CLI.

## Install

From this repository:

```bash
npm install
npm link
```

After linking, the command is available as:

```bash
glitch-deploy --help
```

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

The CLI will:

1. Validate the title token against the selected title.
2. Validate the local artifact shape when deploying a folder.
3. Zip the folder if needed.
4. Start a backend upload session.
5. Upload to the backend-provided local URL or S3 multipart URLs.
6. Confirm deployment with the Glitch Backend.
7. Print the queued build id and status.

Wait for the deployment job to finish:

```bash
glitch-deploy deploy ./dist \
  --version 1.0.0 \
  --entry index.html \
  --type wasm \
  --wait
```

Check token access:

```bash
glitch-deploy validate-token
```

List recent deployments:

```bash
glitch-deploy status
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
```

CLI flags override manifest values. Environment variables override only values not supplied by flags or the manifest where applicable.

## Engine Examples

Unity WebGL:

```bash
glitch-deploy deploy ./Builds/WebGL \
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
```

GameMaker, RPG Maker, Construct, or custom HTML5:

```bash
glitch-deploy deploy ./html5-build \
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
```

Unreal Pixel Streaming Windows package:

```bash
glitch-deploy deploy ./Packaged/Windows \
  --version 1.0.0 \
  --entry MyGame.exe \
  --type pixel_streaming \
  --ue-version 5.6
```

Node/container deployment:

```bash
glitch-deploy deploy ./server-build \
  --version 1.0.0 \
  --entry package.json \
  --type node \
  --var dockerfile=Dockerfile \
  --var build_context=.
```

Streamed native deployment:

```bash
glitch-deploy deploy ./native-stream \
  --version 1.0.0 \
  --entry "vnc.html?autoconnect=1&resize=scale&quality=8&compression=1&shared=1" \
  --type streamed_native \
  --var dockerfile=docker/Dockerfile.glitch-web \
  --var target_port=6080
```

## Artifact Rules

- ZIP contents must contain the game files at the root, not an extra parent folder.
- Static web/WASM deployments need `index.html` or the path passed with `--entry`.
- Pixel Streaming deployments need a root `.sh` or `.exe` launcher.
- Node deployments need `package.json` in the build context.
- `--version` must be 20 characters or fewer because the backend stores it as `version_string`.
- Do not include secrets in `glitch.deploy.json`; use environment variables or CI secrets.

## All Options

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

Supported environment variables:

```text
GLITCH_TITLE_ID
GLITCH_TITLE_TOKEN
GLITCH_API_URL
GLITCH_DEPLOY_ENV
GLITCH_DEPLOY_INSECURE=1
GLITCH_DEPLOY_CONCURRENCY=4
GLITCH_DEPLOY_POLL_INTERVAL_MS=5000
GLITCH_DEPLOY_POLL_TIMEOUT_MS=1800000
```

## Test

CLI tests:

```bash
npm test
npm run lint
```

Backend deployment/token tests must be run through Docker from the backend repository:

```bash
docker exec glitch_php bash -lc 'cd /code && XDEBUG_MODE=off php artisan test tests/Unit/TitleTokenTest.php tests/Routes/TitleTokenControllerTest.php tests/Routes/GameDeploymentControllerTest.php tests/Routes/DeveloperToolBillingGateTest.php'
```
