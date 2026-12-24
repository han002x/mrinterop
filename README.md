# MrInterop app

The browser viewer, HTTP API, and agent skill for MrInterop. Open GLB, embedded glTF, and DWG drawing JSON files locally at `/viewer`. RVT/DWG source file conversion requires the separately distributed MrInterop CLI.

## Run the viewer

Use Node.js 22.18 or later.

```sh
npm --prefix viewer ci
npm --prefix viewer run dev
```

Open <http://localhost:4567/viewer>. The local viewer does not require an account or API.

## Run the conversion API

The shared Axum HTTP API (`mrinterop-server`) lives in `mrinterop-api/server/`. Obtain a pinned CLI binary package for your platform from your private release channel. Check its checksum, extract `mrinterop`, and verify that the version matches your deployment.

```sh
sha256sum -c mrinterop-VERSION-linux-x86_64.tar.gz.sha256
tar -xzf mrinterop-VERSION-linux-x86_64.tar.gz
./mrinterop version --json
export MRINTEROP_CLI_PATH="$PWD/mrinterop"
python3 scripts/with_resource_reserve.py -- cargo run --locked -p mrinterop-server
```

The viewer proxies same-origin API calls to `MRINTEROP_API_URL` (default `http://127.0.0.1:8787`). The API needs Python 3 and Node.js for its worker and DWG mapper. Set `MRINTEROP_PUBLIC_URL` to the viewer origin and configure SMTP for account registration, or provision an admin using `MRINTEROP_ADMIN_EMAIL` and `MRINTEROP_ADMIN_PASSWORD`. Store project data in a persistent `MRINTEROP_DATA_DIR`. A separate documentation site can be supplied via `MRINTEROP_DOCS_URL`.

The public API image builds with `docker build -f Dockerfile.api .`. For a conversion deployment, mount the installed CLI read-only and point `MRINTEROP_CLI_PATH` at the mount, or add it in a private derived image. Use a Linux binary compatible with the Debian Bookworm runtime and the container architecture.

## Agent skill

Install [mrinterop-cli/skill/SKILL.md](mrinterop-cli/skill/SKILL.md) in the agent's skills directory and place the authorized CLI binary on the agent's PATH. [CLI result schemas](mrinterop-cli/schemas/) describe the JSON contract. The HTTP API uses the CLI's versioned `api-worker-v1` stdin/stdout interface separately from the skill's normal CLI commands.
