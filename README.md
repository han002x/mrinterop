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

This repository holds the browser viewer, HTTP API, and agent skill for MrInterop. Open GLB, embedded glTF, and DWG drawing JSON files locally at `/viewer`. RVT/DWG source file conversion requires the MrInterop CLI, published on npm as [`mrinterop-cli`](https://www.npmjs.com/package/mrinterop-cli).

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

The public API image builds with `docker build -f Dockerfile.api .` and includes the pinned npm CLI. The image build requires a Linux x64 target supported by the package. Override `MRINTEROP_CLI_PATH` to use a separately supplied compatible binary. Add `--build-arg MRINTEROP_SERVER_FEATURES=seaweedfs` to include the optional SeaweedFS storage backend; see [Project file storage](#project-file-storage).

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
