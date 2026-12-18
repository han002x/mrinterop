---
name: mrinterop-cli
description: Read Autodesk Revit (.rvt) and AutoCAD (.dwg) files with the `mrinterop` command line. Use it to summarize a file, query elements or entities as JSON, and convert to GLB, IFC, SVG or CSV, without Autodesk software.
---

# mrinterop CLI for agents

`mrinterop` reads `.rvt` (also `.rfa`, `.rte`, `.rft`) and `.dwg` files. Always pass
`--json`: stdout (or stderr, see below) then holds one result object that you can
parse, and you never have to read prose.

## Workflow

1. `mrinterop inspect <file> --json` to learn the format and what is in the file.
2. `mrinterop <rvt|dwg> query <file> ...` to pull the elements or entities you need.
3. `mrinterop convert <file> -o <out>` or a format command to export.
4. Check `status`, `error`, `diagnostics` and `outputs` in the result before you
   rely on the output.

`mrinterop capabilities --json` lists every command, flag, default, allowed value,
convert route, exit code, error code and schema. Read it instead of guessing flags.
`mrinterop version --json` gives the component and schema versions.

## The result envelope

With `--json` every command prints exactly one object:

```json
{
  "schemaVersion": 1,
  "command": "dwg gltf",
  "status": "ok",
  "exitCode": 0,
  "input": { "path": "plan.dwg" },
  "outputs": [{ "path": "plan.glb", "bytes": 123456, "format": "glb" }],
  "stats": {},
  "diagnostics": [{ "code": "...", "severity": "warning", "message": "...", "handle": "2F1" }],
  "warnings": [],
  "error": null,
  "data": null
}
```

- `status`: `ok`, `incomplete` or `error`. `incomplete` means the output was written
  but some records or elements were failed, partial, opaque or skipped. Read
  `diagnostics` and `stats` to see what was lost.
- `outputs`: every file the command wrote. Trust this list, not the file system.
- `diagnostics`: all of them (human mode cuts the list off, JSON does not).
- `data`: the command's payload (`inspect`, `query`, `rvt info`, `capabilities`,
  `version`); `null` for conversions.
- `error`: `null` or `{ "code", "message", "details" }`.
- Schemas are in `mrinterop-cli/schemas/` (`result.v1.schema.json` for the
  envelope, plus one per payload).

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success. Also `incomplete` unless `--strict` is set. |
| 1 | Failure (see `error.code`). |
| 2 | Usage error: bad flag, bad value, or a `convert` route that does not fit. |
| 3 | Incomplete output, only with `--strict`. |

Use `--strict` when a lossy result must stop a pipeline. Without it, check `status`.

## Error codes

`E_USAGE`, `E_NOT_FOUND`, `E_PERMISSION`, `E_UNSUPPORTED_FORMAT` (not a Revit or DWG
file), `E_UNSUPPORTED_VERSION` (a release the parser does not read), `E_CORRUPT`,
`E_OUTPUT_EXISTS` (`--no-clobber` and the output exists), `E_SAME_FILE` (input and
output are the same file), `E_IO`, `E_INTERNAL`. Branch on `error.code`, never on
`error.message`. For `E_USAGE`, `error.details` has `kind`, `argument` and
`validValues`.

## Output rules

- Commands never prompt, never colour, and give the same output for the same input.
- With `--json` and output to a file (the default), stdout holds only the envelope
  and stderr is empty.
- When the main output goes to stdout (`-o -`, `--format ndjson` on `query`,
  `rvt info --decode`), stdout holds only that data and the **envelope moves to
  stderr**. Read the envelope from stderr in that case.
- `--no-clobber` refuses to overwrite an existing output with `E_OUTPUT_EXISTS`,
  before any work is done. Use it when the output directory is shared. Without it,
  existing outputs are replaced.
- Default outputs sit next to the input. Pass `-o` to choose where files go.
  `rvt plan` writes one SVG per storey into a folder; every file is in `outputs`.

## Discovery

```sh
mrinterop capabilities --json   # commands, flags, routes, codes, schemas
mrinterop inspect model.rvt --json
```

`inspect` detects the format from the header (the extension is the fallback) and
returns it in `data.format` (`rvt` or `dwg`). It is fast (under 0.2 s on the sample
files in a release build), so run it first. Anything else gives `E_UNSUPPORTED_FORMAT`.

- RVT `data`: release, build, project or family, element counts, categories, levels,
  view/sheet/schedule/link counts, and `exports` (which of gltf, ifc, plan, schedule work).
- DWG `data`: release, size, units, extents, record coverage (decoded, partial,
  opaque, failed), entity counts by type, layers, block count, and `exports`.

## Recipes

### Summarize a DWG

```sh
mrinterop inspect plan.dwg --json
mrinterop dwg query plan.dwg --summary --json     # counts by type, layer and block
```

Read `data.layers`, `data.entities` and `data.coverage`. If `coverage.failed` is
above 0 the file will convert as `incomplete`.

### List walls on level 2 (Revit)

```sh
mrinterop rvt query model.rvt --category Walls --level "Level 2" \
  --fields "Mark,Comments" --limit 100 --json
```

`data.elements[]` holds `id`, `class`, `category`, `family`, `type`, `name`, `level`
and the requested `parameters`. Add `--param NAME=VALUE` to filter on a parameter
and `--id` to fetch one element. Level names come from `inspect` (`data.levels`).
`--summary` returns counts by category and level instead of elements.

### Query DWG entities

```sh
mrinterop dwg query plan.dwg --layer "A-WALL" --type Line --limit 50 --json
mrinterop dwg query plan.dwg --handle 2F1 --fields all --json
```

Filters (`--layer`, `--type`, `--handle`, `--block`) repeat, and a repeated flag is
an OR within that filter; different filters combine with AND. Source bytes are left
out unless you pass `--include-source`.

### Convert to GLB and check diagnostics

```sh
mrinterop dwg gltf plan.dwg -o plan.glb --json --no-clobber
```

Then:

1. `status` is `ok` or `incomplete`, and `error` is `null`.
2. `outputs[0].path` exists and `bytes` is greater than 0.
3. Every entry in `diagnostics` is a record that was skipped or approximated. Report
   them to the user, or rerun with `--strict` to fail on them.

`mrinterop convert plan.dwg -o plan.glb --json` does the same by output extension.
Routes: Revit to `.glb`, `.ifc`, `.svg` (needs `--level` or a folder) and `.csv`;
DWG to `.glb`, `.json` and `.aec.json`. DWG to IFC is not supported.

### Page through a large result

```sh
mrinterop rvt query model.rvt --category Doors --limit 200 --offset 0   --json
mrinterop rvt query model.rvt --category Doors --limit 200 --offset 200 --json
```

Stop when `data.returned` is less than `limit`, or `data.hasMore` (Revit) or
`data.truncated` (DWG) is `false`. For very large results stream NDJSON, one object
per line, and read the envelope from stderr:

```sh
mrinterop dwg query plan.dwg --layer "A-WALL" --format ndjson --json 2>envelope.json
```

## Not covered

- There is no MCP server; call the CLI directly.
- DWG has no `--no-geometry` or `--mapping`; those apply to Revit only.
- Limits on time and memory (`--timeout`, `--max-memory`) do not exist. Run large
  files under your own timeout.
