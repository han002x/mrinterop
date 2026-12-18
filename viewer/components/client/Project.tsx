"use client";
import { useEffect, useState, type DragEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { dwgDefaults, readMapping, type DwgMapping } from "@/lib/dwg";
import { api } from "@/lib/api";
import { useConfigDraft } from "@/lib/configDraft";
import type { MappingConfig, MappingSchema } from "@/lib/types";
import {
  projectApi,
  projectHref,
  request,
  kinds,
  dateLabel,
  NEW_PROJECT_NAME,
  SOURCE_EXTENSIONS,
  type Project,
  type Configuration,
  type Conversion,
  type SourceFile,
} from "@/lib/projects";
import { formatBytes } from "@/lib/format";
import { Alert, Empty, Header, Icon, Loading, Status, message, useResource } from "./Common";
import Inspector from "./Inspector";
import { usePreview } from "./usePreview";
import Panes from "../Panes";
import MappingFlow from "../MappingFlow";
import OutcomePane from "../OutcomePane";
import DwgMappingForm from "../DwgMappingForm";
import ConversionSelect, { defaultConversionOptions } from "./ConversionSelect";

/** The project's name, edited in place in the header and saved as you pause. */
function ProjectName({ id, name, onError }: { id: string; name: string; onError: (m: string) => void }) {
  const [value, setValue] = useState(name);
  const [savedName, setSavedName] = useState(name);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  useEffect(() => {
    const nextName = value.trim();
    if (!nextName || nextName === savedName || status === "saving" || status === "error") return;
    const timer = window.setTimeout(async () => {
      setStatus("saving");
      try {
        await request(projectApi(id), { name: nextName }, "PATCH");
        setSavedName(nextName);
        setStatus("saved");
      } catch (e) {
        onError(message(e));
        setStatus("error");
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [id, value, savedName, status, onError]);

  return (
    <>
      <input
        className="title-input"
        aria-label="Project name"
        aria-invalid={!value.trim() || undefined}
        value={value}
        maxLength={120}
        autoFocus={name === NEW_PROJECT_NAME}
        onFocus={(e) => name === NEW_PROJECT_NAME && e.currentTarget.select()}
        onChange={(e) => {
          setValue(e.target.value);
          if (status !== "saving") setStatus("idle");
          onError("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <span className="title-status" role="status" aria-live="polite">
        {status === "saving" && <span className="spinner" aria-label="Saving" />}
        {status === "saved" && value.trim() === savedName && <span className="saved" aria-label="Saved">✓</span>}
      </span>
    </>
  );
}

async function remove(path: string, question: string, after: () => void | Promise<void>, fail: (m: string) => void) {
  if (!window.confirm(question)) return;
  try {
    await request(path, undefined, "DELETE");
    await after();
  } catch (e) {
    fail(message(e));
  }
}

/** The left pane: the project's source files, then its conversions. */
function Contents({ p, selected, onSelect, refresh, fail }: {
  p: Project;
  selected?: SourceFile;
  onSelect: (id: string) => void;
  refresh: () => Promise<void>;
  fail: (m: string) => void;
}) {
  const api = projectApi(p.id);
  return (
    <>
      <h2 className="list-heading"><Icon name="file" />Files</h2>
      {p.files.length ? (
        <ul className="list">
          {p.files.map((f) => (
            <li key={f.id} className="list-row">
              <button
                className="list-item"
                aria-current={selected?.id === f.id || undefined}
                disabled={f.status !== "ready"}
                onClick={() => onSelect(f.id)}
              >
                <span className="file-type">{f.source.toUpperCase()}</span>
                <span className="grow truncate" title={f.name}>{f.name}</span>
                {f.status === "ready" ? <span className="muted">{formatBytes(f.size)}</span> : <Status value={f.status} />}
              </button>
              <span className="list-actions">
                {f.status === "failed" && (
                  <button
                    className="btn btn-sm"
                    onClick={() => request(`${api}/files/${f.id}/retry`, {}).then(refresh, (e) => fail(message(e)))}
                  >
                    Retry
                  </button>
                )}
                <button
                  className="btn btn-icon"
                  aria-label={`Delete ${f.name}`}
                  disabled={f.status === "running"}
                  onClick={() =>
                    remove(`${api}/files/${f.id}`, `Delete "${f.name}" and the conversions made from it? This cannot be undone.`, refresh, fail)
                  }
                >
                  <Icon name="trash" />
                </button>
              </span>
              {f.error && <small className="list-error">{f.error}</small>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="list-empty">No files</p>
      )}
      <h2 className="list-heading"><Icon name="convert" />Conversions</h2>
      {p.conversions.length ? (
        <ul className="list">
          {p.conversions.map((r) => {
            const done = r.status === "succeeded" && r.result?.url;
            return (
              <li key={r.id} className="list-row">
                <Link href={`${projectHref(p.id)}/convert/${r.id}`} className="list-item list-item-2">
                  <span className="truncate">{r.sourceName}</span>
                  <span className="dot" data-status={r.status} role="img" aria-label={r.status} title={r.status} />
                  <small className="muted truncate">
                    {kinds[r.kind]} · {r.configuration.name} · {dateLabel(r.createdAt)}
                  </small>
                </Link>
                <span className="list-actions">
                  {done && r.kind !== "rvt-ifc" && (
                    <a
                      className="btn btn-icon"
                      href={`/viewer?${new URLSearchParams({ url: r.result!.url })}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${r.sourceName} in viewer`}
                    >
                      <Icon name="eye" />
                    </a>
                  )}
                  {done && (
                    <a className="btn btn-icon" href={r.result!.url} download aria-label={`Download ${r.sourceName} conversion`}>
                      <Icon name="download" />
                    </a>
                  )}
                  <button
                    className="btn btn-icon"
                    aria-label={`Delete ${r.sourceName} conversion`}
                    disabled={r.status === "running"}
                    onClick={() => remove(`${api}/conversions/${r.id}`, "Delete this conversion and its output? This cannot be undone.", refresh, fail)}
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="list-empty">No conversions</p>
      )}
    </>
  );
}

type View = "mapping" | "preview";

export default function ProjectPage({ id }: { id: string }) {
  const { data: p, error, refresh } = useResource<Project>(projectApi(id), true);
  const router = useRouter();
  const params = useSearchParams();
  const [failure, setFailure] = useState("");
  const [uploading, setUploading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [view, setView] = useState<View>("mapping");
  const [draftName, setDraftName] = useState("");
  const [base, setBase] = useState<{ defaults: MappingConfig; schema: MappingSchema } | null>(null);
  useEffect(() => {
    Promise.all([api.defaultMapping(), api.schema()]).then(
      ([defaults, schema]) => setBase({ defaults, schema }),
      (e) => setFailure(message(e)),
    );
  }, []);

  // The file in ?file=, else the first ready one; the configuration chosen for it, else the first that fits.
  const ready = p?.files.filter((f) => f.status === "ready") ?? [];
  const file = ready.find((f) => f.id === params.get("file")) ?? ready[0];
  const options = file && p
    ? [
        ...defaultConversionOptions.filter((o) => o.kind.startsWith(file.source)),
        ...p.configurations
          .filter((c) => c.kind.startsWith(file.source))
          .map((c) => ({ value: c.id, label: `${c.name} · revision ${c.revision}`, kind: c.kind })),
      ]
    : [];
  const option = options.find((o) => o.value === params.get("config")) ?? options[0];
  const config = p?.configurations.find((c) => c.id === option?.value);
  const kind = option?.kind;
  const dwg = kind === "dwg-glb";
  const format = kind === "rvt-ifc" ? "ifc" : "glb";

  // Edits are a draft of the chosen configuration until saved; saved and default ones stay as they are.
  const { draft, stale, setMapping, discard } = useConfigDraft<MappingConfig | DwgMapping>(id, option?.value ?? "", config?.revision);
  const saved: MappingConfig | DwgMapping | undefined = config?.mapping ?? (dwg ? dwgDefaults : base?.defaults);
  const working = draft ?? saved;
  // Edits undone back to the saved mapping leave nothing to save.
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(saved);
  const rvtMapping = !dwg && working && "ifc" in working ? working : null;
  const live = usePreview(id, file?.source === "rvt" && rvtMapping ? file.id : null, format, rvtMapping);

  if (!p) return <Loading error={error} />;

  // The file, configuration and expanded category live in the URL, so a reload or a shared link opens the same view.
  const setParam = (name: string, value: string | null) => {
    const q = new URLSearchParams(window.location.search);
    if (value) q.set(name, value);
    else q.delete(name);
    if (name === "config") q.delete("category");
    window.history.replaceState(null, "", `?${q}`);
  };
  const setChoice = (value: string) => setParam("config", value);
  const expanded = params.get("category");
  const expand = (category: string | null) => setParam("category", category);
  const select = (fileId: string) => window.history.replaceState(null, "", `?${new URLSearchParams({ file: fileId })}`);
  async function upload(files: File[]) {
    if (!files.length) return;
    setUploading(true);
    setFailure("");
    try {
      for (const f of files) {
        const body = new FormData();
        body.append("file", f);
        await request(`${projectApi(id)}/files`, body);
      }
      await refresh();
    } catch (e) {
      setFailure(message(e));
    } finally {
      setUploading(false);
    }
  }
  // A draft of a saved configuration becomes its next revision; a draft of a default,
  // or of a revision someone has since replaced, becomes a new configuration.
  async function save(): Promise<Configuration> {
    if (!option || !working) throw new Error("Nothing to save.");
    const update = config && !stale;
    const c = await request<Configuration>(`${projectApi(id)}/configurations`, {
      id: update ? config.id : undefined,
      baseRevision: update ? config.revision : undefined,
      name: update ? config.name : draftName.trim() || `${config?.name ?? option.label} copy`,
      kind: option.kind,
      mapping: dwg ? readMapping(working) : working,
    });
    await refresh();
    discard();
    setDraftName("");
    setChoice(c.id);
    return c;
  }
  async function saveOnly() {
    setSaving(true);
    setFailure("");
    try {
      await save();
    } catch (e) {
      setFailure(message(e));
    } finally {
      setSaving(false);
    }
  }
  async function convert() {
    if (!file || !option) return;
    setStarting(true);
    setFailure("");
    try {
      // Every conversion runs a saved revision, so its output can be traced back to it.
      const c = dirty ? await save() : config;
      const run = await request<Conversion>(`${projectApi(id)}/conversions`, {
        fileId: file.id,
        configurationId: c?.id,
        revision: c?.revision,
        kind: option.kind,
      });
      router.push(`${projectHref(id)}/convert/${run.id}`);
    } catch (e) {
      setFailure(message(e));
      setStarting(false);
    }
  }
  const drop = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    if (e.type === "drop") void upload(Array.from(e.dataTransfer.files));
  };
  const picker = (
    <input
      type="file"
      accept={SOURCE_EXTENSIONS}
      multiple
      disabled={uploading}
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        void upload(files);
      }}
    />
  );

  const toolbar = option && (
    <div className="toolbar workspace-toolbar">
      <ConversionSelect label="Configuration" value={option.value} onChange={setChoice} options={options} />
      {dirty && (
        <span className="edited" role="status">
          <span className="edited-dot" aria-hidden />
          {stale ? "Edited · newer revision saved since" : "Edited"}
        </span>
      )}
      {dirty && (!config || stale) && (
        <input
          className="input draft-name"
          aria-label="New configuration name"
          placeholder={`${config?.name ?? option.label} copy`}
          value={draftName}
          maxLength={120}
          onChange={(e) => setDraftName(e.target.value)}
        />
      )}
      {dirty && (
        <button className="btn btn-ghost" onClick={() => window.confirm("Discard your unsaved edits?") && discard()}>
          Discard
        </button>
      )}
      <div className="grow" />
      {file?.source === "rvt" && (
        <div className="segmented" role="group" aria-label="View">
          <button type="button" aria-pressed={view === "mapping"} onClick={() => setView("mapping")}>Mapping</button>
          <button type="button" aria-pressed={view === "preview"} onClick={() => setView("preview")}>Elements</button>
        </div>
      )}
      {dwg && (
        <div className="segmented" role="group" aria-label="View">
          <button type="button" aria-pressed={view === "mapping"} onClick={() => setView("mapping")}>Mapping</button>
          <button type="button" aria-pressed={view === "preview"} onClick={() => setView("preview")}>Drawing</button>
        </div>
      )}
      {dirty && (
        <button className="btn" disabled={saving || starting} aria-busy={saving} onClick={saveOnly}>
          {config && !stale ? `Save revision ${config.revision + 1}` : "Save as new"}
        </button>
      )}
      <button className="btn btn-primary" disabled={starting || saving || !working} aria-busy={starting} onClick={convert}>
        <Icon name="convert" />
        {dirty ? "Save & convert" : "Convert"}
      </button>
    </div>
  );

  const main = !file || !option ? null : view === "preview" || (file.source === "rvt" && !file.inspection) ? (
    <Inspector key={file.id} projectId={id} file={file} kind={option.kind} mapping={working} preview={file.source === "rvt" ? live : undefined} />
  ) : dwg ? (
    <div className="scroll">
      <DwgMappingForm value={working as DwgMapping} onChange={setMapping} />
    </div>
  ) : rvtMapping && base && file.inspection ? (
    <MappingFlow
      format={format}
      config={rvtMapping}
      defaults={base.defaults}
      schema={base.schema}
      loaded={file.inspection}
      preview={live.preview}
      expanded={expanded}
      onExpand={expand}
      onChange={setMapping}
    />
  ) : (
    <Empty>
      <span className="spinner" role="status" aria-label="Loading configuration" />
    </Empty>
  );

  return (
    <div className="page app" onDragOver={drop} onDrop={drop}>
      <Header
        nav="account"
        crumbs={[{ href: "/projects", label: "Projects" }]}
        title={<ProjectName key={id} id={id} name={p.name} onError={setFailure} />}
        actions={
          <>
            <button
              className="btn btn-icon btn-danger"
              aria-label="Delete project"
              title="Delete project"
              onClick={() =>
                remove(
                  projectApi(id),
                  `Delete project "${p.name}" with all its files, configurations and conversions? This cannot be undone.`,
                  () => router.push("/projects"),
                  setFailure,
                )
              }
            >
              <Icon name="trash" />
            </button>
            <Link className="btn" href={`${projectHref(id)}/config`} title="Rename, compare revisions, import, export or delete configurations">
              <Icon name="gear" />
              Manage configurations
            </Link>
            <label className="btn btn-primary file-button" aria-busy={uploading}>
              {uploading ? <span className="spinner" aria-hidden /> : <Icon name="upload" />}
              Upload
              {picker}
            </label>
          </>
        }
      />
      {(error || failure) && <Alert message={error || failure} />}
      <Panes
        id="project"
        left={<Contents p={p} selected={file} onSelect={select} refresh={refresh} fail={setFailure} />}
        right={
          file?.source === "rvt" && file.inspection && option ? (
            <OutcomePane format={format} fileName={file.name} preview={live.preview} loading={live.loading} error={live.error} />
          ) : undefined
        }
      >
        {main ? (
          <div className="workspace">
            {toolbar}
            {main}
          </div>
        ) : p.files.some((f) => f.status === "queued" || f.status === "running") ? (
          <Empty>
            <span className="spinner" role="status" aria-label="Preparing files" />
          </Empty>
        ) : (
          <Empty>
            <label className="drop">
              <Icon name="upload" />
              Upload Revit or DWG files
              {picker}
            </label>
          </Empty>
        )}
      </Panes>
    </div>
  );
}
