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

### Project file storage

Project files are stored on local disk by default: `MRINTEROP_STORAGE=local`
keeps them alongside `application.sqlite3` under `MRINTEROP_DATA_DIR`. The
default build has no object-storage dependencies.

SeaweedFS is optional. Build the server with the `seaweedfs` Cargo feature
(`cargo build -p mrinterop-server --features seaweedfs`, or
`docker build -f Dockerfile.api --build-arg MRINTEROP_SERVER_FEATURES=seaweedfs .`),
then set `MRINTEROP_STORAGE=seaweedfs` and provide `MRINTEROP_S3_ENDPOINT`,
`MRINTEROP_S3_BUCKET`, `MRINTEROP_S3_ACCESS_KEY`, and
`MRINTEROP_S3_SECRET_KEY`. `MRINTEROP_S3_REGION` defaults to `us-east-1`. Use a
different bucket per deployment. The API uses path-style S3 requests and keeps
SQLite in `MRINTEROP_DATA_DIR` in either mode. A build without the feature
refuses to start in SeaweedFS mode.

Both modes use the same object keys. Local mode maps them to paths under
`MRINTEROP_DATA_DIR`, and SeaweedFS mode uses them as bucket keys:

| Prefix | Contents |
| --- | --- |
| `uploads/` | Source bytes and original filename sidecars |
| `prepared/` | Prepared DWG GLBs |
| `outputs/` | GLB and IFC exports and metadata sidecars |
| `conversions/` | Resource-guard and worker logs |

The API stages uploads and files for the private CLI and DWG mapper under
`MRINTEROP_DATA_DIR/.scratch`. The API clears abandoned staging directories at
startup. Allow enough space on that filesystem for uploads and working files.
Deleting a project, file, or run removes its records and queues durable object
deletion. The API retries any pending object deletions after restart.

Existing data directories work in local mode without migration. To move
existing projects to SeaweedFS, stop the API and back up the entire data
directory before running a `seaweedfs` build with the SeaweedFS environment:

```sh
mrinterop-server migrate-storage
```

The command reads the existing SQLite project records and copies their artifacts
from `MRINTEROP_DATA_DIR`, preserving object keys and skipping objects already
present. It can resume after an interrupted migration. Start the API in SeaweedFS
mode after the command succeeds and check a project and its downloads before
archiving the legacy file directories.
