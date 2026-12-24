# MrInterop documentation

The documentation site for MrInterop, built with [Fumadocs](https://fumadocs.dev)
on Next.js. It covers the command line, the conversion API, export
configuration (mappings) and the data model.

```sh
npm ci
npm run dev        # http://localhost:4568/docs
npm run build      # production build, also checks every page compiles
npm run lint
```

## Layout

| Path | Contents |
| --- | --- |
| `content/docs/` | Pages, as MDX. `meta.json` files set the sidebar order |
| `content/docs/cli/` | `mrinterop` commands: global flags, Revit, DWG and `convert` |
| `content/docs/api/` | HTTP API: authentication, projects, files, configurations, conversions, mapping endpoints |
| `content/docs/export-configuration/` | Mapping reference for `rvt-glb`, `rvt-ifc` and `dwg-glb` |
| `content/docs/data-model/` | Stored records, the decoded Revit model and output formats |
| `components/mdx.tsx` | Components available in MDX: `Callout`, `Cards`, `Tabs`, `Steps`, `TypeTable`, `Mermaid` |
| `lib/shared.ts` | Site name and repository link |

Draw diagrams with the `Mermaid` component, passing the Mermaid source as its `chart` prop.

## Keeping the docs accurate

The pages describe code, so update them in the same change as:

- the `mrinterop-cli` version in the root `package.json`: check command flags
  against `mrinterop capabilities --json`, and mappings against
  `GET /api/mapping/schema`;
- routes in `mrinterop-api/server/src/main.rs`, `routes.rs`, and `portal/`;
- `DwgMapping` in `viewer/lib/dwg.ts`.

This repository is public. Describe what the CLI does and leave out how its
private source is organized.
