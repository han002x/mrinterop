"use client";
import { useState, useEffect } from "react";
import { usePathname } from "next/navigation";
import { projectApi, projectHref, request, kinds, type Project, type Configuration, type ConversionKind } from "@/lib/projects";
import { dwgDefaults, readMapping, type DwgMapping } from "@/lib/dwg";
import { api } from "@/lib/api";
import type { MappingConfig, MappingSchema } from "@/lib/types";
import ConfigurationEditor from "../ConfigurationEditor";
import DwgMappingForm from "../DwgMappingForm";
import Panes from "../Panes";
import ConversionSelect, { defaultConversionOptions } from "./ConversionSelect";
import { useResource, Loading, Alert, Empty, Header, Icon, downloadJson, message } from "./Common";

const NEW_NAME = "New configuration";
const isKind = (k: unknown): k is ConversionKind => k === "rvt-glb" || k === "rvt-ifc" || k === "dwg-glb";

export default function Configurations({ id }: { id: string }) {
  const { data: p, error, refresh } = useResource<Project>(projectApi(id));
  const [selected, setSelected] = useState<Configuration | null>(null);
  const [kind, setKind] = useState<ConversionKind>("rvt-glb");
  const [name, setName] = useState(NEW_NAME);
  const [mapping, setMapping] = useState<MappingConfig | null>(null);
  const [defaults, setDefaults] = useState<MappingConfig | null>(null);
  const [dwg, setDwg] = useState<DwgMapping>(structuredClone(dwgDefaults));
  const [schema, setSchema] = useState<MappingSchema | null>(null);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [source, setSource] = useState("");
  const path = usePathname();
  const [draftReady, setDraftReady] = useState(false);
  const draftKey = `mrinterop:project:${id}:configuration-draft`;

  // Load the defaults, then recover the last draft edited in this browser.
  useEffect(() => {
    Promise.all([api.defaultMapping(), api.schema(), request<Project>(projectApi(id))])
      .then(async ([m, s, project]) => {
        setMapping(m);
        setDefaults(m);
        setSchema(s);
        try {
          const raw = localStorage.getItem(draftKey);
          if (raw) {
            const draft = JSON.parse(raw);
            if (draft.kind === "dwg-glb") {
              setDwg(readMapping(draft.mapping));
              setKind("dwg-glb");
            } else if (draft.kind === "rvt-glb" || draft.kind === "rvt-ifc") {
              const checked = await api.validate(draft.mapping, undefined, draft.kind === "rvt-ifc" ? "ifc" : "glb");
              if (checked.valid) {
                setMapping(checked.mapping);
                setKind(draft.kind);
              }
            }
            if (typeof draft.name === "string") setName(draft.name);
            const saved = project.configurations.find((c) => c.id === draft.selectedId);
            if (saved && saved.revision === draft.baseRevision) {
              setSelected(saved);
              setRevision(saved.revision);
            } else if (saved) {
              setNotice("A newer revision exists. Your recovered changes are a new draft.");
            }
          }
        } catch {
          /* An invalid or unavailable local draft leaves the defaults usable. */
        }
        setDraftReady(true);
      })
      .catch((e) => setFailure(message(e)));
  }, [draftKey, id]);
  useEffect(() => {
    if (!draftReady) return;
    const timeout = setTimeout(() => {
      try {
        localStorage.setItem(
          draftKey,
          JSON.stringify({ kind, name, selectedId: selected?.id, baseRevision: selected?.revision, mapping: kind === "dwg-glb" ? dwg : mapping }),
        );
      } catch {
        /* Storage may be unavailable. */
      }
    }, 400);
    return () => clearTimeout(timeout);
  }, [draftReady, draftKey, kind, name, mapping, dwg, selected]);
  if (!p) return <Loading error={error} />;

  const adopt = (c: Configuration, rev = c.revision) => {
    setSelected(c);
    setKind(c.kind);
    setName(c.name);
    setRevision(rev);
    const m = c.revisions.find((r) => r.revision === rev)?.mapping ?? c.mapping;
    if (c.kind === "dwg-glb") setDwg(readMapping(m));
    else if ("ifc" in m) setMapping(m);
    setNotice("");
    setFailure("");
  };
  const startNew = (notice = "") => {
    setSelected(null);
    setName(NEW_NAME);
    setMapping(defaults ? structuredClone(defaults) : null);
    setDwg(structuredClone(dwgDefaults));
    setRevision(0);
    setNotice(notice);
  };
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailure("");
    try {
      await work();
    } catch (e) {
      setFailure(message(e));
    } finally {
      setBusy(false);
    }
  };
  const save = (copy = false) =>
    act(async () => {
      const c = await request<Configuration>(`${projectApi(id)}/configurations`, {
        id: copy ? undefined : selected?.id,
        baseRevision: selected?.revision,
        name: copy ? `${name} copy` : name,
        kind,
        mapping: kind === "dwg-glb" ? readMapping(dwg) : mapping,
      });
      adopt(c);
      setNotice(`Saved revision ${c.revision}.`);
      await refresh();
    });
  const removeSelected = () => {
    if (!selected || !window.confirm(`Delete configuration "${selected.name}"? Existing conversions keep their own copy of the mapping.`)) return;
    void act(async () => {
      await request(`${projectApi(id)}/configurations/${selected.id}`, undefined, "DELETE");
      startNew("Configuration deleted.");
      await refresh();
    });
  };
  const importJson = async (f: File) => {
    try {
      const v = JSON.parse(await f.text());
      if (v.schemaVersion !== 1 && v.schemaVersion !== 2) throw new Error("Unsupported configuration version.");
      const k = v.kind ?? (v.format === "ifc" ? "rvt-ifc" : "rvt-glb");
      if (k === "dwg-glb") setDwg(readMapping(v.mapping));
      else if (k === "rvt-glb" || k === "rvt-ifc") {
        const result = await api.validate(v.mapping, undefined, k === "rvt-ifc" ? "ifc" : "glb");
        if (!result.valid) throw new Error("Invalid Revit mapping.");
        setMapping(result.mapping);
      } else throw new Error("Unsupported conversion.");
      setKind(k);
      setSelected(null);
      setName(typeof v.name === "string" ? v.name : "Imported configuration");
      setNotice("Imported. Save to keep it.");
    } catch (e) {
      setFailure(message(e));
    }
  };
  const sources = p.files.filter((f) => f.source === "rvt" && f.status === "ready");
  const sourceFile = sources.find((f) => f.id === source);

  return (
    <div className="page app">
      <Header
        nav="account"
        crumbs={[
          { href: "/projects", label: "Projects" },
          { href: projectHref(id), label: p.name },
        ]}
        title="Configurations"
        actions={
          <button className="btn" onClick={() => startNew()}>
            <Icon name="plus" />
            New configuration
          </button>
        }
      />
      {(error || failure) && <Alert message={error || failure} />}
      <Panes
        id="configurations"
        left={
          <nav aria-label="Saved configurations">
            <ul className="list">
              {!selected && (
                <li>
                  <button className="list-item list-item-2" aria-current>
                    <span className="truncate">{name || NEW_NAME}</span>
                    <small className="muted">{kinds[kind]} · unsaved</small>
                  </button>
                </li>
              )}
              {p.configurations.map((c) => (
                <li key={c.id}>
                  <button className="list-item list-item-2" aria-current={selected?.id === c.id || undefined} onClick={() => adopt(c)}>
                    <span className="truncate">{c.name}</span>
                    <small className="muted">
                      {kinds[c.kind]} · revision {c.revision}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        }
      >
        <div className="toolbar">
          <input className="title-input" aria-label="Configuration name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          <ConversionSelect
            label="Conversion"
            value={kind}
            disabled={!!selected}
            options={defaultConversionOptions}
            onChange={(value) => isKind(value) && setKind(value)}
          />
          {selected && (
            <select className="select select-auto" aria-label="Revision" value={revision} onChange={(e) => adopt(selected, Number(e.target.value))}>
              {selected.revisions.map((r) => (
                <option key={r.revision} value={r.revision}>
                  Revision {r.revision}
                </option>
              ))}
            </select>
          )}
          <div className="grow" />
          {notice && (
            <span className="muted" role="status">
              {notice}
            </span>
          )}
          <label className="btn btn-icon file-button" title="Import JSON">
            <Icon name="upload" />
            <input
              type="file"
              accept=".json"
              aria-label="Import JSON"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void importJson(f);
              }}
            />
          </label>
          <button
            className="btn btn-icon"
            aria-label="Export JSON"
            title="Export JSON"
            onClick={() => downloadJson("mrinterop-configuration.json", { schemaVersion: 2, name, kind, mapping: kind === "dwg-glb" ? dwg : mapping })}
          >
            <Icon name="download" />
          </button>
          {selected && (
            <>
              <button className="btn btn-icon" aria-label="Save as copy" title="Save as copy" disabled={busy} onClick={() => save(true)}>
                <Icon name="copy" />
              </button>
              <button className="btn btn-icon" aria-label="Delete configuration" title="Delete configuration" disabled={busy} onClick={removeSelected}>
                <Icon name="trash" />
              </button>
            </>
          )}
          <button className="btn btn-primary" disabled={busy || !mapping} aria-busy={busy} onClick={() => save()}>
            Save
          </button>
        </div>
        {kind === "dwg-glb" ? (
          <div className="scroll">
            <DwgMappingForm value={dwg} onChange={setDwg} />
          </div>
        ) : mapping && defaults && schema ? (
          <ConfigurationEditor
            basePath={path}
            config={mapping}
            defaults={defaults}
            schema={schema}
            loaded={sourceFile?.inspection ?? null}
            format={kind === "rvt-ifc" ? "ifc" : "glb"}
            onChange={setMapping}
            source={
              sources.length > 0 && (
                <select className="select" aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="">All Revit categories</option>
                  {sources.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              )
            }
          />
        ) : (
          <Empty>
            <span className="spinner" role="status" aria-label="Loading" />
          </Empty>
        )}
      </Panes>
    </div>
  );
}
