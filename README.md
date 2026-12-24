# MrInterop app

The browser viewer, HTTP API, and agent skill for MrInterop. Open GLB, embedded glTF, and DWG drawing JSON files locally at `/viewer`. RVT/DWG source file conversion requires the MrInterop CLI.

## Run the viewer

Use Node.js 22.18 or later.

```sh
npm --prefix viewer ci
npm --prefix viewer run dev
```

Open <http://localhost:4567/viewer>. The local viewer does not require an account or API.

## Run the conversion API

The shared Axum HTTP API (`mrinterop-server`) lives in `mrinterop-api/server/`. Install the pinned npm CLI dependency and point the server to it:

```sh
npm ci
./node_modules/.bin/mrinterop version --json
export MRINTEROP_CLI_PATH="$PWD/node_modules/.bin/mrinterop"
python3 scripts/with_resource_reserve.py -- cargo run --locked -p mrinterop-server
```

The viewer proxies same-origin API calls to `MRINTEROP_API_URL` (default `http://127.0.0.1:8787`). The API needs Python 3 and Node.js for its worker and DWG mapper. Set `MRINTEROP_PUBLIC_URL` to the viewer origin and configure SMTP for account registration, or provision an admin using `MRINTEROP_ADMIN_EMAIL` and `MRINTEROP_ADMIN_PASSWORD`. Store project data in a persistent `MRINTEROP_DATA_DIR`. A separate documentation site can be supplied via `MRINTEROP_DOCS_URL`.

The npm package currently supports Linux x64 with glibc. It is an optional dependency so installs on other platforms still work; conversion there requires a compatible CLI supplied separately via `MRINTEROP_CLI_PATH`.

The public API image builds with `docker build -f Dockerfile.api .` and includes the pinned npm CLI. The image build requires a Linux x64 target supported by the package. Override `MRINTEROP_CLI_PATH` to use a separately supplied compatible binary.

## Agent skill

Install [mrinterop-cli/skill/SKILL.md](mrinterop-cli/skill/SKILL.md) in the agent's skills directory and place the authorized CLI binary on the agent's PATH. [CLI result schemas](mrinterop-cli/schemas/) describe the JSON contract. The HTTP API uses the CLI's versioned `api-worker-v1` stdin/stdout interface separately from the skill's normal CLI commands.
