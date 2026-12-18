"use client";
import { useEffect, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { projectApi, request, type SourceFile, type Conversion, type ConversionKind } from "@/lib/projects";
import type { DwgMapping } from "@/lib/dwg";
import type { Preview, NodeExtras, MappingConfig } from "@/lib/types";
import { usePreview } from "./usePreview";
import ElementTrace from "../ElementTrace";
import { openScene } from "@/lib/scene/load.js";
import type { SceneDocumentData } from "../SceneDocument";
import PreviewPanel, { type Tab } from "../PreviewPanel";
import JsonView from "../JsonView";
import Panes from "../Panes";
import { Alert, Empty, Icon, message } from "./Common";
import { fetchResponse } from "@/lib/api";

export const SceneDocument = dynamic(() => import("../SceneDocument"), { ssr: false });

/** The 3D scene of a model the API serves. */
export function Scene({ url, name }: { url: string; name: string }) {
  const [loaded, setLoaded] = useState<{ url: string; doc?: SceneDocumentData; error?: string } | null>(null);
  useEffect(() => {
    let live = true;
    fetchResponse(url)
      .then(async (r) => {
        if (!r.ok) throw new Error("This model is unavailable.");
        const doc = await openScene(new File([await r.arrayBuffer()], name));
        if (live) setLoaded({ url, doc });
      })
      .catch((e) => {
        if (live) setLoaded({ url, error: message(e) });
      });
    return () => {
      live = false;
    };
  }, [url, name]);
  const current = loaded?.url === url ? loaded : null;
  if (current?.error) return <Empty><Alert message={current.error} /></Empty>;
  if (!current?.doc) return <Empty><span className="spinner" role="status" aria-label="Loading model" /></Empty>;
  return <SceneDocument document={current.doc} />;
}

/**
 * A source file or conversion result: its mapped elements (Revit) or its 3D scene (DWG).
 * `actions` sit at the right end of the inspector's toolbar.
 */
export default function Inspector({
  projectId,
  file,
  run,
  kind,
  mapping,
  preview: given,
  actions,
}: {
  projectId: string;
  file: SourceFile;
  run?: Conversion;
  /** Conversion to preview when there is no run yet, e.g. the one chosen on the project page. */
  kind?: ConversionKind;
  mapping?: MappingConfig | DwgMapping;
  /** A preview the parent already fetches for this file and mapping; without one the inspector fetches its own. */
  preview?: { preview: Preview | null; error: string };
  actions?: ReactNode;
}) {
  const format = (run?.kind ?? kind) === "rvt-ifc" ? "ifc" : "glb";
  const config = run?.mapping ?? mapping ?? null;
  const mappingJson = JSON.stringify(config);
  const own = usePreview(projectId, given || file.source !== "rvt" ? null : file.id, format, config);
  const { preview } = given ?? own;
  const [tab, setTab] = useState<Tab>("elements");
  const [selected, setSelected] = useState<number | null>(null);
  const [failure, setError] = useState("");
  const error = failure || (given ?? own).error;
  const [node, setNode] = useState<{ id: number; extras: NodeExtras } | null>(null);
  useEffect(() => {
    if (selected === null || file.source !== "rvt") return;
    let live = true;
    request<NodeExtras>(`${projectApi(projectId)}/files/${file.id}/nodes/${selected}?format=${format}`, JSON.parse(mappingJson) ?? {})
      .then((n) => {
        if (live) setNode({ id: selected, extras: n });
      })
      .catch((e) => {
        if (live) setError(message(e));
      });
    return () => {
      live = false;
    };
  }, [projectId, file.id, file.source, selected, format, mappingJson]);

  if (file.source === "dwg")
    return (
      <div className="inspector">
        {actions && <div className="toolbar">{actions}</div>}
        <Scene url={run?.result?.url ?? `${projectApi(projectId)}/files/${file.id}/prepared`} name="drawing.glb" />
      </div>
    );
  if (!file.inspection) return <Empty><Alert message="This file cannot be inspected." /></Empty>;
  const row = preview?.rows.find((r) => r.id === selected);
  return (
    <div className="inspector">
      {error && <Alert message={error} />}
      <Panes
        id="inspector"
        right={
          selected !== null && (
            <>
              <div className="pane-head">
                <strong className="grow">{row?.nodeName ?? selected}</strong>
                <button className="btn btn-icon" aria-label="Close properties" onClick={() => setSelected(null)}>
                  <Icon name="close" />
                </button>
              </div>
              <div className="pane-content">
                {row && (
                  <ElementTrace row={row} node={node?.id === selected ? node.extras : null} config={config && "ifc" in config ? config : null} ifc={format === "ifc"} />
                )}
                <details className="trace-json" open={!row}>
                  <summary>JSON</summary>
                  <JsonView value={node?.id === selected ? node.extras : row} />
                </details>
              </div>
            </>
          )
        }
      >
        <PreviewPanel
          file={file.inspection}
          format={format === "ifc" ? "ifc" : "rvt"}
          preview={preview}
          selected={selected}
          onSelect={setSelected}
          job={run?.result ? { ...run.result, fileId: file.id, sourceName: file.name, ms: 0 } : null}
          metadata={run ? { mapping: run.mapping } : undefined}
          tab={tab}
          onTab={setTab}
          actions={actions}
        />
      </Panes>
    </div>
  );
}
