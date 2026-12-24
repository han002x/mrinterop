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

Obtain a pinned CLI binary package for your platform from your private release channel. Check its checksum, extract `mrinterop`, and verify that the version matches your deployment.

```sh
sha256sum -c mrinterop-VERSION-linux-x86_64.tar.gz.sha256
tar -xzf mrinterop-VERSION-linux-x86_64.tar.gz
./mrinterop version --json
export MRINTEROP_CLI_PATH="$PWD/mrinterop"
python3 scripts/with_resource_reserve.py -- cargo run --locked -p mrinterop-server
```

The viewer proxies same-origin API calls to `MRINTEROP_API_URL` (default `http://127.0.0.1:8787`). The API needs Python 3 and Node.js for its worker and DWG mapper. Set `MRINTEROP_PUBLIC_URL` to the viewer origin and configure SMTP for account registration, or provision an admin using `MRINTEROP_ADMIN_EMAIL` and `MRINTEROP_ADMIN_PASSWORD`. Store project data in a persistent `MRINTEROP_DATA_DIR`. A separate documentation site can be supplied via `MRINTEROP_DOCS_URL`.

The public API image builds with `docker build -f Dockerfile.api .`. For a conversion deployment, mount the installed CLI read-only and point `MRINTEROP_CLI_PATH` at the mount, or add it in a private derived image. Use a Linux binary compatible with the Debian Bookworm runtime and the container architecture.

## Where model processing runs

### Opening an existing export

At `/viewer`, the browser reads a local GLB, self-contained glTF, or DWG drawing JSON directly. Three.js `GLTFLoader` parses GLB and glTF. The drawing JSON loader parses exported drawing records into Three.js objects. Scene setup, interaction, and WebGL render calls run on the browser's main thread. [Viewer](viewer/components/client/Viewer.tsx) · [Scene loader](viewer/lib/scene/load.js) · [Drawing JSON loader](viewer/lib/scene/loaders/dwg.js) · [Renderer](viewer/lib/scene/engine.js)

For Draco-compressed glTF geometry, Three.js `DRACOLoader` starts browser Web Workers on demand to decompress the meshes. The decoder assets are served from `/draco/`. Project previews fetch prepared DWG GLBs or completed GLB exports from the API and also decode and render them in the browser. [Three.js Draco worker](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/DRACOLoader.js) · [DWG preview](viewer/components/client/Inspector.tsx) · [RVT GLB preview](viewer/components/GlbViewer.tsx)

### Uploading and exporting from a project

1. The browser posts the source file as multipart data and Next.js forwards the request to `mrinterop-server`. The upload handler writes the original bytes to `uploads/<file-id>.rvt` for both formats and the original filename to `uploads/<file-id>.json`. It adds a queued file record to `application.sqlite3`. A separate export request queues a run with the chosen mapping once the file is ready. All paths in this flow are relative to the API's `MRINTEROP_DATA_DIR` (default `./data`, `/data` in the API image). [Project UI](viewer/components/client/Project.tsx) · [Next.js proxy](viewer/next.config.ts) · [Upload handler](mrinterop-rvt/server/src/portal/projects.rs) · [Export handler](mrinterop-rvt/server/src/portal/runs.rs)
2. At startup, the API starts a Tokio task that polls the SQLite queue. For each job it launches the Python resource guard, which starts another instance of the API executable as `mrinterop-server --portal-worker <id>`. The child reads the job from SQLite and records its result or failure there. Its stdout and stderr go to `conversions/<id>.log`. [API startup](mrinterop-rvt/server/src/main.rs) · [Queue and job worker](mrinterop-rvt/server/src/portal/worker.rs) · [Resource guard](scripts/with_resource_reserve.py)
3. For RVT inspection, RVT export, and DWG preparation, the job worker starts the private CLI as `mrinterop api-worker-v1` using `MRINTEROP_CLI_PATH` or `PATH`. It passes the data directory and operation as JSON on stdin and reads the result as JSON on stdout. The CLI opens the stored source. RVT inspection returns metadata that the job worker stores in SQLite. RVT export writes `outputs/<job-id>.glb` or `outputs/<job-id>.ifc` and `outputs/<job-id>.json`, using an output job ID assigned by the CLI. DWG preparation writes `prepared/<file-id>.glb` for later preview and export. [Job dispatch](mrinterop-rvt/server/src/portal/worker.rs) · [CLI subprocess and protocol](mrinterop-rvt/server/src/routes.rs)
4. For DWG export, the job worker writes the run's mapping to `prepared/<run-id>.mapping.json` and launches `node --experimental-strip-types` with `viewer/workers/map-dwg.mjs`. The mapper reads the prepared GLB and mapping JSON, then writes `outputs/<run-id>.glb` via a temporary `.part` file. The job worker removes the mapping file and writes `outputs/<run-id>.json`. The script lives beside the shared DWG code it imports. The API Dockerfile copies both files into the API image, where Node runs the script with access to the same data directory as the job worker. [Node mapper](viewer/workers/map-dwg.mjs) · [Shared DWG code](viewer/lib/dwg.ts) · [API Dockerfile](Dockerfile.api)

## Agent skill

Install [mrinterop-cli/skill/SKILL.md](mrinterop-cli/skill/SKILL.md) in the agent's skills directory and place the authorized CLI binary on the agent's PATH. [CLI result schemas](mrinterop-cli/schemas/) describe the JSON contract. The HTTP API uses the CLI's versioned `api-worker-v1` stdin/stdout interface separately from the skill's normal CLI commands.
