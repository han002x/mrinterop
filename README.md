<p align="center">
  <img src="viewer/brand/mark.svg" alt="" width="72">
</p>

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="viewer/brand/wordmark-dark.svg">
    <img src="viewer/brand/wordmark.svg" alt="MrInterop" width="360">
  </picture>
</h1>

<p align="center">
  <strong>Open Revit and DWG models in the browser, without Autodesk software.</strong>
</p>

This repository holds the browser viewer, HTTP API, documentation site, Docker setup, and agent skill for MrInterop. Open GLB, embedded glTF, and DWG drawing JSON files locally at `/viewer`. RVT/DWG source file conversion requires the MrInterop CLI, published on npm as [`mrinterop-cli`](https://www.npmjs.com/package/mrinterop-cli).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/viewer-dark.png">
  <img src="docs/viewer-light.png" alt="The MrInterop viewer showing the Revit basic sample project in 3D. Objects are grouped by level on the left, and the selected roof's identity, references and material layers are listed on the right.">
</picture>

## What the viewer shows

- **3D model.** Orbit, zoom, fit the whole model or frame the selection. Click an element to select it.
- **Objects by level.** Revit elements are grouped by level, and DWG entities by layer. Search by name or handle, and show or hide each group.
- **Element properties.** Identity, references, built-in parameters, and the material layers of walls, floors and roofs, with relations to other elements.
- **Saved views.** Browse the model's views and cameras by type: 3D views, floor plans, elevations, sections and more.
- **Private projects.** With the API running, sign in to upload RVT/DWG files, convert them, and download GLB or IFC exports.

> [!NOTE]
> MrInterop is an independent project. It is not affiliated with, endorsed by, or sponsored by Autodesk. Autodesk, Revit, AutoCAD, and DWG are trademarks of their respective owners. The file formats are undocumented, so parsing is based on investigation and may be incomplete or wrong for some files. Use only files you have the right to process.

## Run the viewer

Use Node.js 22.18 or later.

```sh
npm --prefix viewer ci
npm --prefix viewer run dev
```

Open <http://localhost:4567/viewer>. The local viewer does not require an account or API.

## Install the CLI with curl

The published CLI runs on Linux x86-64 with glibc 2.36 or newer. To install
version 0.1.0 without Node.js or npm, download its public package, verify it,
and install it in your home directory:

```sh
curl -fL https://registry.npmjs.org/mrinterop-cli/-/mrinterop-cli-0.1.0.tgz -o mrinterop-cli-0.1.0.tgz &&
  echo 'cc03c42f8d87c764e0b5529299c7fbdc678fe6483c8eff8431eb0a59b6e53b4e4ad18662a3cacbe6256b1cb17fdef78d0046ecb76c1732d5a54a70035cdce1f6  mrinterop-cli-0.1.0.tgz' | sha512sum -c - &&
  mkdir -p "$HOME/.local/share/mrinterop/0.1.0" "$HOME/.local/bin" &&
  tar -xzf mrinterop-cli-0.1.0.tgz -C "$HOME/.local/share/mrinterop/0.1.0" --strip-components=1 &&
  install -m 755 "$HOME/.local/share/mrinterop/0.1.0/mrinterop" "$HOME/.local/bin/mrinterop" &&
  "$HOME/.local/bin/mrinterop" version --json
```

Add `$HOME/.local/bin` to your `PATH` to run `mrinterop` by name. The package's
license notices are in `$HOME/.local/share/mrinterop/0.1.0/licenses/`. This
command installs the pinned version; check the [npm package page](https://www.npmjs.com/package/mrinterop-cli)
for newer releases.

## Run the conversion API

The shared Axum HTTP API (`mrinterop-server`) lives in `mrinterop-api/server/`. Install the pinned npm CLI dependency and point the server to it:

```sh
npm ci
./node_modules/.bin/mrinterop version --json
export MRINTEROP_CLI_PATH="$PWD/node_modules/.bin/mrinterop"
cargo run --locked -p mrinterop-server
```

The viewer proxies same-origin API calls to `MRINTEROP_API_URL` (default `http://127.0.0.1:8787`). The API needs Node.js for its DWG mapper. Set `MRINTEROP_PUBLIC_URL` to the viewer origin and configure SMTP for account registration, or provision an admin using `MRINTEROP_ADMIN_EMAIL` and `MRINTEROP_ADMIN_PASSWORD`. Store project data in a persistent `MRINTEROP_DATA_DIR`. A separate documentation site can be supplied via `MRINTEROP_DOCS_URL`.

The npm package currently supports Linux x64 with glibc. It is an optional dependency so installs on other platforms still work; conversion there requires a compatible CLI supplied separately via `MRINTEROP_CLI_PATH`.

The public API image builds with `docker build -f Dockerfile.api .` and includes the pinned npm CLI. The image build requires a Linux x64 target supported by the package. Override `MRINTEROP_CLI_PATH` to use a separately supplied compatible binary. Add `--build-arg MRINTEROP_SERVER_FEATURES=seaweedfs` to include the optional SeaweedFS storage backend; see [Project file storage](#project-file-storage).

## Docker

Compose runs the viewer, API and documentation together. Run it from the repository root on Linux x64, which the npm CLI package requires. To change settings, copy `mrinterop.env.example` to `.env` and edit it. The development setup reloads the web app on change and rebuilds the API when the Rust code changes:

```sh
docker compose -f compose.dev.yaml up --build -d
```

The production setup builds optimized images:

```sh
docker compose -f compose.prod.yaml up --build -d
```

The viewer is at <http://localhost:4567>, the documentation at <http://localhost:4567/docs>, and the API at <http://localhost:8765>. The setups run as the Compose projects `mrinterop-dev` and `mrinterop-prod`. Each keeps SQLite and project files (uploads, converted files, and presets) in its own data volume mounted at `/data` in the API container, which survives container restarts.

After changing `viewer/package-lock.json`, refresh dependencies with `docker compose -f compose.dev.yaml run --rm web npm ci`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `MRINTEROP_WEB_PORT` | `4567` | Host port for the viewer |
| `MRINTEROP_API_PORT` | `8765` | Host port for the API |
| `MRINTEROP_DEV_DATA_VOLUME` | `mrinterop-dev_data` | Docker volume for development data |
| `MRINTEROP_PROD_DATA_VOLUME` | `mrinterop-prod_data` | Docker volume for production data |
| `MRINTEROP_MAX_UPLOAD_MB` | `200` | Upload limit for both services |
| `MRINTEROP_PUBLIC_URL` | `http://localhost:4567` | Public origin of the viewer. The API accepts only this Origin on sign-in and project requests, and uses it for email links and the `Secure` cookie flag |

Before upgrading an existing setup, check which volume the API container mounts at `/data` with `docker inspect`. If its name differs from the default above, set the corresponding volume variable in `.env` to the existing name before running `docker compose up`. This keeps the API connected to its existing data.

The production API runs as uid 1000. If its existing data volume was created by an image that used another user, change the owner once before starting it, using that volume's name:

```sh
docker run --rm -v mrinterop-prod_data:/data alpine chown -R 1000:1000 /data
```

### Use an unpublished CLI build

The images install the `mrinterop-cli` version pinned in `package.json`. To try another Linux x64 build, save this as `compose.override.yaml`. The binary must run on Debian 12 (glibc 2.36):

```yaml
services:
  api:
    volumes:
      - /path/to/mrinterop:/opt/mrinterop:ro
    environment:
      MRINTEROP_CLI_PATH: /opt/mrinterop
```

```sh
docker compose -f compose.dev.yaml -f compose.override.yaml up --build -d
```

### Optional SeaweedFS storage

To keep project files in SeaweedFS instead of the data volume, set
`MRINTEROP_S3_ACCESS_KEY` and `MRINTEROP_S3_SECRET_KEY` in the environment or
Compose `.env`, then add `compose.seaweedfs.yaml` to either setup:

```sh
docker compose -f compose.prod.yaml -f compose.seaweedfs.yaml up --build -d
```

The overlay adds a SeaweedFS service on a private network and the `<project>_seaweed`
volume, creates the `MRINTEROP_S3_BUCKET` bucket (default `mrinterop-projects`),
and builds the API with its `seaweedfs` feature. SQLite stays on the data
volume. Keep `--build` when switching storage modes so the API image matches.

To move an existing setup's project files into SeaweedFS, stop the API, back up
its data volume, and copy the files before starting with the overlay. For
production:

```sh
docker compose -f compose.prod.yaml -f compose.seaweedfs.yaml stop api
docker compose -f compose.prod.yaml -f compose.seaweedfs.yaml build api
docker compose -f compose.prod.yaml -f compose.seaweedfs.yaml run --rm api mrinterop-server migrate-storage
docker compose -f compose.prod.yaml -f compose.seaweedfs.yaml up --build -d
```

For development, use `compose.dev.yaml` and replace the migration line with:

```sh
docker compose -f compose.dev.yaml -f compose.seaweedfs.yaml run --rm api \
  cargo run --locked -p mrinterop-server --features seaweedfs -- migrate-storage
```

The migration keeps project IDs and download URLs. It copies artifacts for
projects in the existing SQLite database, skips objects already present, and
can be re-run. Check a migrated project and its downloads before archiving the
old file directories on the data volume.

The production web proxy reads its upload limit at build time, so rebuild the images after changing it. Stop a setup with `docker compose -f <file> down`. Adding `-v` also deletes that setup's data and cache volumes.

## Documentation site

`docs-site/` covers the command line, API, export configuration and data model. Compose serves it at <http://localhost:4567/docs>. To run it alone, see the [documentation setup](docs-site/README.md).

## Agent skill

Install [mrinterop-cli/skill/SKILL.md](mrinterop-cli/skill/SKILL.md) in the agent's skills directory and put the CLI on the agent's PATH (`npm install -g mrinterop-cli` on Linux x64). [CLI result schemas](mrinterop-cli/schemas/) describe the JSON contract. The HTTP API uses the CLI's versioned `api-worker-v1` stdin/stdout interface separately from the skill's normal CLI commands.

## Project file storage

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

The API stages uploads and files for the CLI and DWG mapper under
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
