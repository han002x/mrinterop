"use client";
import { useMemo, useState } from "react";
import type { FlowRow, IfcMapping, LoadedFile, MappingConfig, MappingSchema, OutputFormat, Preview } from "@/lib/types";
import { CategoryClassSelect, IfcProperties } from "./IfcMappingForm";
import MapperPanel from "./MapperPanel";

type Status = "mapped" | "fallback" | "included" | "excluded";
type Segment = "all" | Status;

const NO_COUNTS = { elements: 0, faces: 0, rooms: 0, lines: 0, levels: 0, views: 0, links: 0 };
const fmt = (n: number) => n.toLocaleString();

/** The class a category maps to explicitly, matched as the server does: by name (any case), then by id. */
export function explicitClass(ifc: IfcMapping, category: string, id?: string) {
  if (category === "Rooms") return "IfcSpace";
  return Object.entries(ifc.categoryClasses).find(([name]) => name.toLowerCase() === category.toLowerCase())?.[1] ?? (id ? ifc.categoryClasses[id] : undefined);
}
/** The class a type is overridden to, if any. */
export function typeClass(ifc: IfcMapping, type: string) {
  return Object.entries(ifc.typeClasses).find(([name]) => name.toLowerCase() === type.toLowerCase())?.[1];
}

interface Row extends FlowRow {
  id?: string;
  status: Status;
  /** The class or path most of the category's included elements get. */
  to: string;
}

/**
 * The mapping as one row per Revit category: what it is and how many elements it has,
 * where those elements go, and which rule sends them there. Rows edit in place and
 * expand to the category's types and property rules.
 */
export default function MappingFlow({ format, config, defaults, schema, loaded, preview, expanded, onExpand, onChange }: {
  format: OutputFormat;
  config: MappingConfig;
  defaults: MappingConfig;
  schema: MappingSchema;
  loaded: LoadedFile;
  preview: Preview | null;
  expanded: string | null;
  onExpand: (category: string | null) => void;
  onChange: (config: MappingConfig) => void;
}) {
  const ifc = format === "ifc";
  const [search, setSearch] = useState("");
  const [segment, setSegment] = useState<Segment>("all");
  const [general, setGeneral] = useState(false);
  const changeIfc = (next: IfcMapping) => onChange({ ...config, ifc: next });

  const rows = useMemo(() => {
    const ids = new Map(loaded.facets.categories.map((f) => [f.value, f.detail]));
    // The preview counts every element under this mapping; the facets stand in until it arrives.
    const source: FlowRow[] =
      preview?.flow ?? loaded.facets.categories.map((f) => ({ from: f.value, count: f.count, included: f.count, targets: [], excluded: {}, types: [] }));
    return source.map((r): Row => {
      const id = ids.get(r.from);
      const explicit = ifc ? explicitClass(config.ifc, r.from, id) : undefined;
      const status: Status = r.count > 0 && r.included === 0 ? "excluded" : ifc ? (explicit ? "mapped" : "fallback") : "included";
      const to = ifc ? (explicit ?? config.ifc.fallbackClass) : (r.targets[0]?.to ?? "");
      return { ...r, id, status, to };
    })
      // What gets exported first; the server already orders by element count.
      .sort((a, b) => Number(a.status === "excluded") - Number(b.status === "excluded"));
  }, [preview?.flow, loaded.facets.categories, config.ifc, ifc]);

  const counts = rows.reduce<Record<Segment, number>>(
    (n, r) => ({ ...n, [r.status]: n[r.status] + 1 }),
    { all: rows.length, mapped: 0, fallback: 0, included: 0, excluded: 0 },
  );
  const segments: [Segment, string][] = ifc
    ? [["all", "All"], ["mapped", "Mapped"], ["fallback", "Fallback"], ["excluded", "Excluded"]]
    : [["all", "All"], ["included", "Included"], ["excluded", "Excluded"]];
  const needle = search.toLowerCase();
  const shown = rows.filter(
    (r) =>
      (segment === "all" || r.status === segment) &&
      (!needle || r.from.toLowerCase().includes(needle) || r.to.toLowerCase().includes(needle) || r.types.some((t) => t.name.toLowerCase().includes(needle))),
  );
  const excludedCategory = (name: string) => config.filter.excludeCategories.some((c) => c.toLowerCase() === name.toLowerCase());
  const toggleCategory = (name: string, include: boolean) =>
    onChange({
      ...config,
      filter: {
        ...config.filter,
        excludeCategories: include ? config.filter.excludeCategories.filter((c) => c.toLowerCase() !== name.toLowerCase()) : [...config.filter.excludeCategories, name],
      },
    });
  const setTypeClass = (type: string, value: string) => {
    const typeClasses = { ...config.ifc.typeClasses };
    for (const key of Object.keys(typeClasses)) if (key.toLowerCase() === type.toLowerCase()) delete typeClasses[key];
    if (value) typeClasses[type] = value;
    changeIfc({ ...config.ifc, typeClasses });
  };

  return (
    <section className="flow scroll" aria-label="Mapping">
      <div className="flow-tools">
        <input className="input search" type="search" placeholder="Search categories, types, targets" aria-label="Search mapping" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="segmented" role="group" aria-label="Show">
          {segments.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={segment === id} onClick={() => setSegment(id)}>
              {label} <span className="n">{counts[id]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="flow-head" aria-hidden>
        <span>From Revit · {fmt(loaded.file.counts.elements)} elements</span>
        <span />
        <span>To {ifc ? "IFC4" : "glTF"}</span>
        <span>Rule</span>
      </div>
      <ul className="flow-list">
        {shown.map((r) => {
          const open = expanded === r.from;
          const facet = { value: r.from, count: r.count, detail: r.id };
          const overridden = ifc ? r.types.filter((t) => typeClass(config.ifc, t.name)) : [];
          const partly = r.status !== "excluded" && r.included < r.count;
          const reason = Object.entries(r.excluded).sort((a, b) => b[1] - a[1])[0]?.[0];
          return (
            <li key={r.from} className="flow-item" data-status={r.status} data-open={open || undefined}>
              <div className="flow-row" role="group" aria-label={`${r.from} mapping`}>
                <button type="button" className="flow-from" aria-expanded={open} onClick={() => onExpand(open ? null : r.from)}>
                  <span className="flow-caret" aria-hidden>{open ? "▾" : "▸"}</span>
                  <span className="truncate" title={r.from}>{r.from}</span>
                  <span className="n">{fmt(r.count)}</span>
                </button>
                <span className="flow-arrow" aria-hidden>{r.status === "excluded" ? "✕" : "→"}</span>
                <span className="flow-to">
                  {r.status === "excluded" ? (
                    <span className="muted">Not exported</span>
                  ) : ifc ? (
                    r.from === "Rooms" ? <span className="tag">IfcSpace</span> : <CategoryClassSelect config={config.ifc} schema={schema} facet={facet} onChange={changeIfc} />
                  ) : (
                    <span className="truncate flow-path" title={r.targets.map((t) => `${t.to} (${t.count})`).join("\n")}>
                      {r.to || "—"}
                      {r.targets.length > 1 && <span className="muted"> +{r.targets.length - 1} more</span>}
                    </span>
                  )}
                </span>
                <span className="flow-rule">
                  {r.status === "excluded" ? (
                    <span className="muted truncate" title={reason}>{reason ?? "excluded"}</span>
                  ) : r.status === "fallback" ? (
                    <span className="tag tag-warn" title="No class chosen for this category: it uses the fallback class">fallback</span>
                  ) : r.status === "mapped" ? (
                    <span className="muted">category</span>
                  ) : (
                    <span className="muted">group by {config.hierarchy.groupBy.join(" › ") || "none"}</span>
                  )}
                  {partly && <span className="muted" title={Object.entries(r.excluded).map(([k, v]) => `${k}: ${v}`).join("\n")}> · {fmt(r.count - r.included)} skipped</span>}
                </span>
              </div>
              {!open &&
                overridden.map((t) => (
                  <div key={t.name} className="flow-row flow-sub">
                    <span className="flow-from">
                      <span className="flow-caret" aria-hidden>└</span>
                      <span className="truncate" title={t.name}>{t.name}</span>
                      <span className="n">{fmt(t.count)}</span>
                    </span>
                    <span className="flow-arrow" aria-hidden>→</span>
                    <span className="flow-to"><span className="tag">{typeClass(config.ifc, t.name)}</span></span>
                    <span className="flow-rule muted">type override</span>
                  </div>
                ))}
              {open && (
                <div className="flow-detail">
                  <label className="check">
                    <input type="checkbox" checked={!excludedCategory(r.from)} onChange={(e) => toggleCategory(r.from, e.target.checked)} />
                    Include {r.from} in the export
                  </label>
                  {r.status === "excluded" && !excludedCategory(r.from) && <p className="muted">Excluded by a general rule: {reason}.</p>}
                  {r.types.length > 0 && (
                    <>
                      <h3>Types</h3>
                      <ul className="flow-types">
                        {r.types.map((t) => (
                          <li key={t.name} className="flow-row flow-sub">
                            <span className="flow-from">
                              <span className="truncate" title={t.name}>{t.name}</span>
                              <span className="n">{fmt(t.count)}</span>
                            </span>
                            <span className="flow-arrow" aria-hidden>{t.to ? "→" : "✕"}</span>
                            <span className="flow-to">
                              {ifc && t.name !== "(none)" ? (
                                <select className="select" aria-label={`IFC class for type ${t.name}`} value={typeClass(config.ifc, t.name) ?? ""} onChange={(e) => setTypeClass(t.name, e.target.value)}>
                                  <option value="">Same as category ({r.to})</option>
                                  {schema.ifcClasses.map((name) => (
                                    <option key={name}>{name}</option>
                                  ))}
                                </select>
                              ) : (
                                <span className="truncate flow-path" title={t.to ?? undefined}>{t.to ?? <span className="muted">Not exported</span>}</span>
                              )}
                            </span>
                            <span className="flow-rule muted">{ifc && typeClass(config.ifc, t.name) ? "type override" : ""}</span>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {ifc && (
                    <>
                      <h3>Properties for {r.from}</h3>
                      <IfcProperties config={config.ifc} schema={schema} facets={loaded.facets} scope={{ category: r.from }} onChange={changeIfc} />
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
        {shown.length === 0 && <li className="center">No matches</li>}
      </ul>
      <details className="flow-general" open={general} onToggle={(e) => setGeneral(e.currentTarget.open)}>
        <summary>
          General rules <span className="muted">{ifc ? "project, geometry, property defaults, filters, naming" : "content, hierarchy, names, parameters, filters"}</span>
        </summary>
        {general && (
          <MapperPanel config={config} defaults={defaults} schema={schema} facets={loaded.facets} counts={loaded.file.counts ?? NO_COUNTS} format={format} issues={preview?.issues ?? []} example={preview?.rows[0] ?? null} onChange={onChange} />
        )}
      </details>
    </section>
  );
}
