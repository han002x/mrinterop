"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ConvertResult, LoadedFile, MappedRow, Preview } from "@/lib/types";
import JsonView from "./JsonView";
import Tree from "./Tree";

const GlbViewer = dynamic(() => import("./GlbViewer"), {
  ssr: false,
  loading: () => <div className="viewer" />,
});

export type Tab = "elements" | "tree" | "3d" | "json";

interface Props {
  metadata?: unknown;
  format?: "rvt" | "dwg" | "ifc";
  file: LoadedFile;
  preview: Preview | null;
  selected: number | null;
  onSelect: (id: number | null) => void;
  /** The conversion result shown in the 3D tab; without one there is no 3D tab. */
  job: ConvertResult | null;
  tab: Tab;
  onTab: (t: Tab) => void;
  /** Controls at the right end of the tab bar. */
  actions?: ReactNode;
}

const TABS: [Tab, string][] = [
  ["tree", "Tree"],
  ["elements", "Elements"],
  ["3d", "3D"],
  ["json", "JSON"],
];

/** The main panel: the mapped elements as a table, a tree or the converted GLB, or the raw API responses. */
export default function PreviewPanel(props: Props) {
  const { preview, onTab, actions } = props;
  const tabs = TABS.filter(([id]) => id !== "3d" || (props.format !== "ifc" && props.job));
  const tab = tabs.some(([id]) => id === props.tab) ? props.tab : "elements";
  return (
    <>
      <div className="toolbar">
        <nav className="tabs" role="tablist" aria-label="Preview">
          {tabs.map(([id, label]) => (
            <button key={id} className="tab" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        {actions}
      </div>
      {!preview ? (
        <div className="center">
          <span className="spinner" aria-hidden />
        </div>
      ) : tab === "elements" ? (
        <ElementsTab {...props} preview={preview} />
      ) : tab === "tree" ? (
        <Tree preview={preview} selected={preview.rows.find((r) => r.id === props.selected) ?? null} onSelect={props.onSelect} />
      ) : tab === "3d" && props.job ? (
        <GlbViewer key={props.job.url} url={props.job.url} selected={props.selected} onPick={props.onSelect} label={selectionLabel(preview.rows.find((r) => r.id === props.selected))} />
      ) : (
        <JsonTab {...props} preview={preview} />
      )}
    </>
  );
}

const selectionLabel = (row?: MappedRow) => (row ? `${row.nodeName}${row.included ? "" : " · not in this GLB"}` : null);

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------

type SortKey = "status" | "id" | "target" | "category" | "level" | "faces";
const COLS: [SortKey, string][] = [
  ["status", ""],
  ["id", "ID"],
  ["target", "glTF node"],
  ["category", "Category"],
  ["level", "Level"],
  ["faces", "Faces"],
];

function sortValue(r: MappedRow, k: SortKey): string | number {
  switch (k) {
    case "status":
      return r.included ? 0 : 1;
    case "id":
      return r.handle ?? r.id;
    case "target":
      return [...r.targetPath, r.nodeName].join(" / ");
    case "category":
      return r.layer ?? r.category ?? "";
    case "level":
      return r.level ?? "";
    case "faces":
      return r.faces;
  }
}

function ElementsTab({ preview, selected, onSelect, format }: Props & { preview: Preview }) {
  const [q, setQ] = useState("");
  const [show, setShow] = useState<"all" | "included" | "excluded">("all");
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "status", dir: 1 });

  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    const out = preview.rows.filter((r) => {
      if (show === "included" && !r.included) return false;
      if (show === "excluded" && r.included) return false;
      if (!n) return true;
      return String(r.id) === n || [r.handle, r.layer, r.nodeName, r.category, r.type, r.level, r.family, r.class, r.excludedBy].some((s) => s?.toLowerCase().includes(n));
    });
    out.sort((a, b) => {
      const [x, y] = [sortValue(a, sort.k), sortValue(b, sort.k)];
      const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return c * sort.dir || a.id - b.id;
    });
    return out;
  }, [preview.rows, q, show, sort]);

  const excluded = preview.rows.filter((r) => !r.included).length;

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const i = rows.findIndex((r) => r.id === selected);
    const next = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) onSelect(next.id);
  };

  return (
    <>
      <div className="toolbar">
        <input className="input search" type="search" placeholder="Search" aria-label="Search elements" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="segmented" role="group" aria-label="Show">
          {(
            [
              ["all", "All", preview.rows.length],
              ["included", "Included", preview.rows.length - excluded],
              ["excluded", "Excluded", excluded],
            ] as const
          ).map(([k, label, n]) => (
            <button key={k} aria-pressed={show === k} onClick={() => setShow(k)}>
              {label} <span className="n">{n}</span>
            </button>
          ))}
        </div>
      </div>
      <Table format={format} rows={rows} selected={selected} onSelect={onSelect} sort={sort} onSort={(k) => setSort((s) => ({ k, dir: s.k === k ? ((-s.dir) as 1 | -1) : 1 }))} onKey={onKey} />
    </>
  );
}

const ROW = 30;

function Table({
  rows,
  format,
  selected,
  onSelect,
  sort,
  onSort,
  onKey,
}: {
  format?: "rvt" | "dwg" | "ifc";
  rows: MappedRow[];
  selected: number | null;
  onSelect: (id: number) => void;
  sort: { k: SortKey; dir: 1 | -1 };
  onSort: (k: SortKey) => void;
  onKey: (e: React.KeyboardEvent) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Keep the selected row in view (after picking in 3D or ↑/↓).
  useEffect(() => {
    const el = ref.current;
    const i = rows.findIndex((r) => r.id === selected);
    if (!el || i < 0) return;
    const top = i * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top > el.scrollTop + el.clientHeight - ROW * 2) el.scrollTop = top - el.clientHeight + ROW * 3;
  }, [selected, rows]);

  const first = Math.max(0, Math.floor(scroll / ROW) - 8);
  const last = Math.min(rows.length, Math.ceil((scroll + height) / ROW) + 8);
  const columns: [SortKey, string][] = format === "dwg"
    ? COLS.filter(([k]) => k !== "level").map(([k, label]) => [k, k === "id" ? "Handle" : k === "category" ? "Layer" : label])
    : [["status", ""], ["id", "ID"], ["category", "Category"], ["target", format === "ifc" ? "IFC class" : "glTF node"], ["level", "Level"], ["faces", "Faces"]];

  return (
    <div className={`table${format === "dwg" ? " dwg-table" : ""}`} data-source={format !== "dwg" ? "revit" : undefined} ref={ref} onScroll={(e) => setScroll(e.currentTarget.scrollTop)} tabIndex={0} onKeyDown={onKey} role="grid" aria-label="Elements" aria-rowcount={rows.length}>
      <div className="thead" role="row">
        {columns.map(([k, label]) => (
          <button key={k} role="columnheader" onClick={() => onSort(k)} data-sorted={sort.k === k || undefined} aria-label={label ? `Sort by ${label}` : "Sort by included"} className={k === "faces" ? "num" : undefined}>
            {label}
            {sort.k === k && label ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
          </button>
        ))}
      </div>
      <div style={{ height: rows.length * ROW, position: "relative" }}>
        {rows.slice(first, last).map((r, i) => (
          <div key={`${r.kind}-${r.id}`} className="trow" role="row" style={{ top: (first + i) * ROW }} aria-selected={r.id === selected} data-excluded={!r.included || undefined} onClick={() => onSelect(r.id)}>
            <span className="dot" />
            <span className="mono">{r.handle ?? r.id}</span>
            {format !== "dwg" && <span>{r.category ?? "—"}</span>}
            <span title={r.included ? [...r.targetPath, r.nodeName].join(" › ") : (r.excludedBy ?? undefined)}>
              {format === "ifc" && <strong className="ifc-row-class">{r.ifcClass} · </strong>}
              {r.nodeName}
              {format === "ifc" ? <span className="muted"> · {r.ifcPropertyCount ?? 0} {r.ifcPropertyCount === 1 ? "property" : "properties"}</span> : (!r.included || r.targetPath.length > 1) && <span className="muted"> · {r.included ? r.targetPath.slice(1).join(" › ") : r.excludedBy}</span>}
            </span>
            {format === "dwg" && <span>{r.layer ?? r.category ?? "—"}</span>}
            {format !== "dwg" && <span>{r.level ?? "—"}</span>}
            <span className="num">{r.faces || (r.lines ? `${r.lines} ln` : "—")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// JSON: everything the API returned, for scripts and agents.
// ---------------------------------------------------------------------------

function JsonTab({ file, preview, job, metadata }: Props & { preview: Preview }) {
  const value = {
    file: file.file,
    metadata,
    preview: { ...preview, rows: preview.rows.slice(0, 25), more: Math.max(0, preview.rows.length - 25) || undefined },
    conversion: job ?? undefined,
  };
  return (
    <div className="json-tab">
      <button className="btn btn-sm copy" onClick={() => navigator.clipboard?.writeText(JSON.stringify(value, null, 2))}>
        Copy
      </button>
      <JsonView value={value} collapseArraysOver={40} />
    </div>
  );
}
