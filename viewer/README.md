# MrInterop viewer

MrInterop combines private conversion projects with a browser model viewer.
The application keeps the existing monochrome design, Revit/IFC mapping editor,
and native DWG mapping behavior.

## Local setup

From the repository root, install the dependencies, then start the viewer and API in separate terminals.

```sh
npm --prefix viewer ci
npm --prefix viewer run dev
npm ci
MRINTEROP_CLI_PATH="$PWD/node_modules/.bin/mrinterop" cargo run --locked -p mrinterop-server
```

The browser opens at http://localhost:4567. API requests proxy through the web
server to `MRINTEROP_API_URL`, default http://127.0.0.1:8787. Configure SMTP before
registering accounts, or use the development Compose stack, which supplies Mailpit.
The API host needs Node.js 22.18+. It uses the installed CLI for DWG preparation and the Node worker for mapping. The Docker setup includes both.

## Mapping and viewing

Choose RVT-family or DWG files from a project's upload action. The configuration
page supports Revit→GLB, Revit→IFC4 and DWG→GLB. Choose a Revit source file to
browse its category/type catalog, or create category mappings without a source.
Each catalog panel scrolls independently. General rules cover shared filters,
hierarchy, naming and properties. DWG configurations cover layers/classes,
geometry kinds, metadata, hierarchy, names and parameter selection/renaming.

Saving creates an immutable numbered revision. Loading an older revision and
saving creates a new revision; Save as copy starts a separate configuration.
JSON exports use schema version 2, including the conversion kind; original
schema-version-1 Revit configuration imports remain supported. Browser drafts
are stored per project and recover the last edited configuration.

Every page has one bar: where you are and what you can do there. Project,
configuration, conversion and viewer pages fill the window with up to three
panes. Drag a pane's edge or focus it and press ←/→ to resize it; double-click
resets it. Widths persist per page in the browser. `components/Panes.tsx`
implements the panes, using `lib/panes.js`, which the 3D scene also uses. A
project page inspects the file named in `?file=<id>`, else its first ready file.

Result inspection offers Elements, Tree, 3D and JSON with properties where
supported. IFC results expose mapped classes/properties and their download.
Native DWG geometry, colors, transforms and repeated-instance identities follow
the existing converter and mapper. Local GLB, embedded glTF and drawing JSON
inspection at `/viewer` runs in the browser without the API. External glTF
resources must be embedded. Draco decoders remain local in `public/draco`.

See [Revit to IFC](../docs-site/content/docs/export-configuration/rvt-ifc.mdx) for IFC mapping and format limits.

## Verification

```sh
npm ci
npm --prefix viewer run lint
npm --prefix viewer run typecheck
npm --prefix viewer run build
cargo build --locked -p mrinterop-server
cargo test --locked -p mrinterop-server
node --experimental-transform-types --test viewer/tests/check_api.mjs
python3 viewer/tests/check_admin_account.py
```

The scene engine is checked with `tsconfig.scene.json` as a first migration step;
its JavaScript remains non-strict while its public interface and the rest of the
viewer use strict types. The `typecheck` script runs both checks.

The remaining checks convert real models, which are not in this repository. Set
`MRINTEROP_SAMPLE_DIR` to a directory containing `racbasicsampleproject.rvt` and
`c3d-test.dwg`. Without it, they print a message and skip. They use the npm CLI
unless `MRINTEROP_CLI_PATH` is set.

```sh
export MRINTEROP_SAMPLE_DIR=/path/to/samples
node --experimental-strip-types viewer/tests/check_dwg_mapping.mjs
node --test viewer/tests/check_revit_view.mjs
python3 viewer/tests/check_client_app.py
python3 viewer/tests/check_client_recovery.py
```

## Client application

The public landing page is `/`. Clients register at `/signup`, verify their email,
and sign in at `/login`. `/projects` lists private projects. Each project has a
`/projects/{id}` multi-file overview, `/projects/{id}/config` for named mapping
revisions, and `/projects/{id}/convert/{runId}` for a permanent conversion result.
Legacy `/project/*` links redirect to `/projects/*` with their query strings
preserved. Local exported GLB, embedded glTF and drawing JSON files still open
without an account at `/viewer`.

The API stores account/project metadata in `application.sqlite3` inside
`MRINTEROP_DATA_DIR`. Back up the entire data directory, including SQLite's WAL,
uploads, prepared drawing geometry and outputs. Use one API instance per data directory.
The database schema is initialized on startup; pre-existing unowned files remain
on disk and are not accessible through the client API. Previous global file,
configuration, preset and output routes are retired. Read-only format and mapping
catalogs remain public.

Set `MRINTEROP_PUBLIC_URL` to the exact browser origin, with HTTPS in production.
Set `MRINTEROP_SMTP_HOST`, `MRINTEROP_SMTP_PORT` (STARTTLS, default 587),
`MRINTEROP_MAIL_FROM`, and optional SMTP user/password. `mrinterop.env.example` shows
the variables. Development Compose supplies Mailpit at http://localhost:8025;
SMTP port 1025 is reserved for the local plaintext development inbox. Accounts
cannot access projects until email verification succeeds. Verification links last
24 hours, reset links one hour, and sessions seven days.

To provision an admin without email delivery, set `MRINTEROP_ADMIN_EMAIL` and
`MRINTEROP_ADMIN_PASSWORD` in the API environment, then start or restart the API.
The password must have at least 12 characters and at most 256 bytes.
`MRINTEROP_ADMIN_NAME` is optional and defaults to `Admin`. For Compose, put these
variables in the root `.env` file; both Compose configurations pass them to the API.
For a local `cargo run`, export the variables in the shell first.
Sign in at `/login` with the configured email and password.

Provisioning creates a verified admin account. If the email already exists, it
marks that account verified and admin while preserving its ID, name, password
and projects. Repeated starts preserve the stored password, including password
resets; changing the environment password does not rotate an existing password.
Use the normal password reset flow to change it. After provisioning, you can
remove both credential variables; the account persists. Leaving only one set,
or supplying invalid credentials, prevents API startup.
`GET /api/auth/session` includes `isAdmin`; public signup always creates a regular
account. Project access still follows ownership; there is no admin dashboard or
cross-account project access.

After building `mrinterop-server`, verify provisioning, restarts and existing
database migration with:

```sh
python3 viewer/tests/check_admin_account.py
```

Uploads prepare through a serial durable queue. Revit uploads use the configured
upload limit; DWG is also capped at 128 MiB. Conversions capture a complete mapping
snapshot and run in child processes with a ten-minute timeout. Closing
the browser does not stop work. On service restart, queued tasks resume and
interrupted tasks become retryable failures. The API image includes Node for the
shared DWG mapper; the web server never runs a native converter.

Run the isolated client integration check after building `mrinterop-server`. Add
`--browser` to drive the pages in Chromium as well:

```sh
uv run --with playwright python viewer/tests/check_client_app.py --browser
```

The checks use ports 8789 and 4569 and an ephemeral local SMTP port and preserve evidence under
`target/client-application`. Existing converter handler tests retain their isolated
handler router; the client integration checks exercise the production application.

The Rust workspace lockfile is tracked so the API's `--locked` Docker builds use
these exact dependencies. SMTP credentials belong in the deployment environment,
never in source control. Production exposes the web application; keep the API
port private to the web/reverse-proxy network where possible.

After the integration suite, `check_client_recovery.py` verifies an actual worker
interruption, process termination, failure recovery and a successful retry using
the same immutable snapshot. `check_client_app.py --pages-only` rechecks browser
pages against the latest isolated dataset. Pass `--ifc` with IfcOpenShell installed
to parse the IFC result and verify its element count.

The local SMTP inbox is also available on loopback port 1025 for API processes
running outside Compose. Isolated tests use an ephemeral port and explicitly set
`MRINTEROP_SMTP_ALLOW_INSECURE=true` for their local SMTP capture server.
