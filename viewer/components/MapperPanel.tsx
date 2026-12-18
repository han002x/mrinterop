"use client";

import { useRef, useState } from "react";
import type { ConfigIssue, Facets, FileInfo, GroupKey, MappedRow, MappingConfig, MappingSchema, OutputFormat, ParamFormat, ParamMode, Sections } from "@/lib/types";
import { IfcSettings, IfcCategories, IfcProperties } from "./IfcMappingForm";
import MappingRow from "./MappingRow";
import FacetPicker from "./FacetPicker";
import Path from "./Path";

interface Props {
  format?: OutputFormat;
  config: MappingConfig;
  defaults: MappingConfig;
  schema: MappingSchema;
  facets: Facets;
  counts: FileInfo["counts"];
  issues: ConfigIssue[];
  /** The element whose resulting path and name the hierarchy section shows. */
  example: MappedRow | null;
  onChange: (c: MappingConfig) => void;
}

type Edit = (fn: (d: MappingConfig) => void) => void;

export default function MapperPanel(props: Props) {
  const { config, facets, onChange, issues, format = "glb" } = props;
  const edit: Edit = (fn) => {
    const d = structuredClone(config);
    fn(d);
    onChange(d);
  };
  const f = config.filter;
  const ifcProps = { config: config.ifc, facets, schema: props.schema, onChange: (ifc: MappingConfig["ifc"]) => edit((d) => { d.ifc = ifc; }) };
  const filter = (title: string, inc: keyof MappingConfig["filter"], exc: keyof MappingConfig["filter"] | null, values: Facets[keyof Facets], showDetail = false) => (
    <Group
      title={title}
      value={<Rules include={f[inc].length} exclude={exc ? f[exc].length : 0} />}
      onClear={f[inc].length || (exc && f[exc].length) ? () => edit((d) => ((d.filter[inc] = []), exc && (d.filter[exc] = []))) : undefined}
    >
      <FacetPicker
        facets={values}
        include={f[inc]}
        exclude={exc ? f[exc] : []}
        excludable={exc != null}
        showDetail={showDetail}
        onChange={(i, x) => edit((d) => ((d.filter[inc] = i), exc && (d.filter[exc] = x)))}
      />
    </Group>
  );

  return (
    <div className="mapper">
      {issues.length > 0 && <Issues issues={issues} />}
      <div className="groups">
        {format === "ifc" && <>
          <Group title="Categories" open clearLabel="Reset" onClear={() => edit((d) => { d.ifc.categoryClasses = structuredClone(props.defaults.ifc.categoryClasses); })}><IfcCategories {...ifcProps} /></Group>
          <Group title="Properties" value={config.ifc.propertyMappings.length || undefined} open><IfcProperties {...ifcProps} /></Group>
          <Group title="Element names"><Template label="Element name" value={config.naming.element} tokens={props.schema.elementTokens} defaultValue={props.defaults.naming.element} onChange={(v) => edit((d) => { d.naming.element = v; })} /></Group>
          <Group title="Project"><IfcSettings {...ifcProps} /></Group>
        </>}
        <Group title="Content" open={format === "glb"}>
          <SectionsForm {...props} edit={edit} />
        </Group>
        {format === "glb" && <Group title="Hierarchy and names" open value={config.hierarchy.groupBy.map((k) => KEY_LABEL[k]).join(" › ") || "Flat"}>
          <HierarchyForm {...props} edit={edit} />
        </Group>}
        <Group title="Parameters" open={format === "glb"} value={MODE_LABEL[config.extras.parameters.mode]}>
          <ParametersForm {...props} edit={edit} />
        </Group>
        {format === "glb" && <Group title="Identity and fields">
          <ExtrasForm {...props} edit={edit} />
        </Group>}
        <div className="mapping-options-label">Filters</div>
        {filter("Categories", "includeCategories", "excludeCategories", facets.categories)}
        {filter("Levels", "includeLevels", "excludeLevels", facets.levels, true)}
        {filter("Classes", "includeClasses", "excludeClasses", facets.classes)}
        {facets.phases.length > 1 && filter("Phase", "phases", null, facets.phases)}
      </div>
    </div>
  );
}

function Group({ title, value, open, onClear, clearLabel = "Clear", children }: { title: string; value?: React.ReactNode; open?: boolean; onClear?: () => void; clearLabel?: string; children: React.ReactNode }) {
  return (
    <details className="group" open={open}>
      <summary>
        <span className="grow">{title}</span>
        {onClear && (
          <button
            className="link"
            onClick={(e) => {
              e.preventDefault();
              onClear();
            }}
          >
            {clearLabel}
          </button>
        )}
        {value != null && <span className="value">{value}</span>}
      </summary>
      <div className="body">{children}</div>
    </details>
  );
}

function Rules({ include, exclude }: { include: number; exclude: number }) {
  if (!include && !exclude) return null;
  return (
    <>
      {include > 0 && <span className="tag">+{include}</span>}
      {exclude > 0 && <span className="tag tag-warn">−{exclude}</span>}
    </>
  );
}

function Issues({ issues }: { issues: ConfigIssue[] }) {
  return (
    <ul className="issues" role="alert">
      {issues.map((i, k) => (
        <li key={k}>
          {i.path && <code>{i.path}</code>} {i.message}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Export: which parts of the document become nodes or extras.
// ---------------------------------------------------------------------------

const SECTIONS: [keyof Sections, string, keyof FileInfo["counts"] | null, string?][] = [
  ["elements", "Elements", "elements"],
  ["lines", "Lines", "lines", "Model lines and contours"],
  ["rooms", "Rooms", "rooms"],
  ["views", "Views", "views", "Views and cameras"],
  ["links", "Linked files", "links"],
  ["referenced", "Referenced elements", null, "Types, levels and materials the exported elements refer to"],
  ["documentMetadata", "Document metadata", null, "Written to asset.extras"],
  ["pages", "Raw strings", null, "Partition strings; large"],
];
const GLTF_SECTION_TARGET: Record<keyof Sections, string> = {
  elements: "glTF element nodes", rooms: "glTF room nodes", lines: "glTF line primitives",
  views: "glTF views and cameras", links: "glTF link nodes", referenced: "glTF referenced nodes",
  documentMetadata: "asset.extras", pages: "Partition string extras",
};
const IFC_SECTION_TARGET: Partial<Record<keyof Sections, string>> = {
  elements: "IFC elements", rooms: "IfcSpace", lines: "IFC curves", documentMetadata: "RVT_Document property set",
};

function SectionsForm({ config, counts, edit, format = "glb" }: Props & { edit: Edit }) {
  return (
    <div className="stack tight">
      {SECTIONS.filter(([k]) => format === "glb" || ["elements", "rooms", "lines", "documentMetadata"].includes(k)).map(([k, label, count, title]) => (
        <label key={k} className="check" title={[title, format === "ifc" ? IFC_SECTION_TARGET[k] : GLTF_SECTION_TARGET[k]].filter(Boolean).join(" · ")}>
          <input type="checkbox" aria-label={label} checked={config.sections[k]} onChange={(e) => edit((d) => void (d.sections[k] = e.target.checked))} />
          <span className="grow">{label}</span>
          {count && counts[count] > 0 && <span className="n">{counts[count]}</span>}
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Hierarchy and node names
// ---------------------------------------------------------------------------

const KEY_LABEL: Record<GroupKey, string> = { storey: "Storey", category: "Category", class: "Class", family: "Family", type: "Type" };
const TOKEN_TITLE: Record<string, string> = {
  label: "Type or name [id]",
  auto: "“Level 2 (3000 mm)” for storeys, “value (count)” otherwise",
};

function HierarchyForm({ config, defaults, schema, example, edit }: Props & { edit: Edit }) {
  const keys = config.hierarchy.groupBy;
  const unused = schema.groupKeys.filter((k) => !keys.includes(k));
  const move = (i: number, by: number) =>
    edit((d) => {
      const g = d.hierarchy.groupBy;
      [g[i], g[i + by]] = [g[i + by], g[i]];
    });

  return (
    <>
      {keys.length > 0 && (
        <ol className="mapping-hierarchy">
          {keys.map((k, i) => (
            <li key={k} className="row">
              <span className="grow">
                {KEY_LABEL[k]} {example && <span className="muted">{k === "storey" ? example.level : example[k]}</span>}
              </span>
              <button className="btn btn-icon" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${KEY_LABEL[k]} up`}>
                ↑
              </button>
              <button className="btn btn-icon" disabled={i === keys.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${KEY_LABEL[k]} down`}>
                ↓
              </button>
              <button className="btn btn-icon" onClick={() => edit((d) => void (d.hierarchy.groupBy = keys.filter((x) => x !== k)))} aria-label={`Remove ${KEY_LABEL[k]}`}>
                ✕
              </button>
            </li>
          ))}
        </ol>
      )}
      {unused.length > 0 && (
        <div className="row wrap">
          {unused.map((k) => (
            <button key={k} className="btn btn-sm" onClick={() => edit((d) => void d.hierarchy.groupBy.push(k))}>
              + {KEY_LABEL[k]}
            </button>
          ))}
        </div>
      )}
      <Template label="Element name" value={config.naming.element} tokens={schema.elementTokens} defaultValue={defaults.naming.element} onChange={(v) => edit((d) => void (d.naming.element = v))} />
      <Template label="Group name" value={config.naming.group} tokens={schema.groupTokens} defaultValue={defaults.naming.group} onChange={(v) => edit((d) => void (d.naming.group = v))} />
      {example && (
        <div className="example" aria-label={`Result for element ${example.id}`}>
          <Path parts={example.targetPath} leaf={example.nodeName} />
        </div>
      )}
    </>
  );
}

function Template({ label, value, tokens, defaultValue, onChange }: { label: string; value: string; tokens: string[]; defaultValue: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const insert = (t: string) => {
    const el = ref.current;
    const tok = `{${t}}`;
    if (!el) return onChange(value + tok);
    const [a, b] = [el.selectionStart ?? value.length, el.selectionEnd ?? value.length];
    onChange(value.slice(0, a) + tok + value.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + tok.length, a + tok.length);
    });
  };
  return (
    <div className="stack tight">
      <div className="row">
        <span className="label grow">{label}</span>
        {value !== defaultValue && (
          <button className="link" onClick={() => onChange(defaultValue)}>
            Reset
          </button>
        )}
      </div>
      <input ref={ref} className="input mono" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      <div className="tokens">
        {tokens.map((t) => (
          <button key={t} type="button" onClick={() => insert(t)} title={TOKEN_TITLE[t] ?? `Insert {${t}}`}>
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

const MODE_LABEL: Record<ParamMode, string> = { all: "All", filtered: "Selected", none: "None" };
const FORMAT: [ParamFormat, string, string][] = [
  ["records", "Records", "parameters: [{group, name, value, source, id}], read by the bundled viewer"],
  ["flat", "Flat keys", "One p:<name> key per parameter, for tools that read flat extras"],
];

function ParametersForm({ config, schema, facets, edit, format = "glb" }: Props & { edit: Edit }) {
  const p = config.extras.parameters;
  const [pattern, setPattern] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const addPattern = (list: "includeNames" | "excludeNames") => {
    edit((d) => void d.extras.parameters[list].push(pattern.trim()));
    setPattern("");
  };

  return (
    <>
      <Segmented label="Parameters" options={(["all", "filtered", "none"] as ParamMode[]).map((m) => [m, MODE_LABEL[m]])} value={p.mode} onChange={(m) => edit((d) => void (d.extras.parameters.mode = m))} />
      {p.mode === "filtered" && (
        <>
          <span className="label">Groups</span>
          <FacetPicker facets={facets.paramGroups} include={p.includeGroups} exclude={p.excludeGroups} onChange={(i, x) => edit((d) => ((d.extras.parameters.includeGroups = i), (d.extras.parameters.excludeGroups = x)))} />
          <span className="label">Names</span>
          <FacetPicker facets={facets.paramNames} include={p.includeNames} exclude={p.excludeNames} initial={18} onChange={(i, x) => edit((d) => ((d.extras.parameters.includeNames = i), (d.extras.parameters.excludeNames = x)))} />
          <form className="row" onSubmit={(e) => e.preventDefault()}>
            <input className="input mono grow" placeholder="*Offset*" aria-label="Name pattern" value={pattern} onChange={(e) => setPattern(e.target.value)} />
            <button className="btn btn-sm" disabled={!pattern.trim()} onClick={() => addPattern("includeNames")}>
              + Include
            </button>
            <button className="btn btn-sm" disabled={!pattern.trim()} onClick={() => addPattern("excludeNames")}>
              − Exclude
            </button>
          </form>
          <span className="label">Sources</span>
          <div className="row wrap">
            {schema.paramSources.map((s) => (
              <label key={s} className="check">
                <input
                  type="checkbox"
                  checked={p.sources.length === 0 || p.sources.includes(s)}
                  onChange={(e) =>
                    edit((d) => {
                      const cur = d.extras.parameters.sources.length ? d.extras.parameters.sources : [...schema.paramSources];
                      const next = e.target.checked ? [...cur, s] : cur.filter((c) => c !== s);
                      d.extras.parameters.sources = next.length === schema.paramSources.length ? [] : next;
                    })
                  }
                />
                {s}
              </label>
            ))}
          </div>
        </>
      )}
      {p.mode !== "none" && (
        <>
          <span className="label">Rename</span>
          <div className="stack tight">
            {Object.entries(p.rename).map(([a, b]) => (
              <MappingRow key={a} label={`Parameter mapping for ${a}`} from={<span className="mono" title={a}>
                  {a}
                </span>} to={<div className="row">
                <input className="input" aria-label={`New name for ${a}`} value={b} onChange={(e) => edit((d) => void (d.extras.parameters.rename[a] = e.target.value))} />
                <button className="btn btn-icon" aria-label={`Stop renaming ${a}`} onClick={() => edit((d) => void delete d.extras.parameters.rename[a])}>
                  ✕
                </button>
              </div>} />
            ))}
            <form
              className="mapping-rename-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!from.trim() || !to.trim()) return;
                edit((d) => void (d.extras.parameters.rename[from.trim()] = to.trim()));
                setFrom("");
                setTo("");
              }}
            >
              <MappingRow label="New parameter mapping" from={<input className="input" list="param-names" placeholder="Revit parameter" aria-label="Parameter to rename" value={from} onChange={(e) => setFrom(e.target.value)} />} to={<div className="row">
              <input className="input" placeholder="Destination name" aria-label="New name" value={to} onChange={(e) => setTo(e.target.value)} />
              <button className="btn btn-icon" type="submit" disabled={!from.trim() || !to.trim()} aria-label="Add rename">
                +
              </button>
              </div>} />
            </form>
            <datalist id="param-names">
              {facets.paramNames.map((f) => (
                <option key={f.value} value={f.value} />
              ))}
            </datalist>
          </div>
          {format === "glb" && <><span className="label">Format</span>
          <Segmented label="Parameter format" options={FORMAT.map(([k, l, t]) => [k, l, t])} value={p.format} onChange={(m) => edit((d) => void (d.extras.parameters.format = m))} /></>}
        </>
      )}
    </>
  );
}

function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: [T, string, string?][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([k, l, title]) => (
        <button key={k} type="button" aria-pressed={value === k} title={title} onClick={() => onChange(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Extras
// ---------------------------------------------------------------------------

function ExtrasForm({ config, schema, edit }: Props & { edit: Edit }) {
  const x = config.extras;
  const sourceLabels: Record<string, string> = { uniqueId: "UniqueId", ifcGlobalId: "IFC GlobalId", class: "Native class", type: "Element type", category: "Category ID", categoryName: "Category name", level: "Level name", levelId: "Level ID", hostId: "Host ID", phaseCreated: "Created phase", phaseDemolished: "Demolished phase", elevation: "Elevation" };
  return (
    <div className="stack tight">
      <MappingRow label="Element ID field mapping" from={<strong>Element ID</strong>} to={<label className="check" title="Always kept: relations and viewers resolve nodes by it">
        <input type="checkbox" checked disabled />
        <span className="mono">rvt:elementId</span>
      </label>} />
      {schema.identityKeys.map((k) => (
        <MappingRow key={k} label={`Identity field mapping for ${k}`} from={<strong>{sourceLabels[k] ?? k}</strong>} to={<label className="check">
          <input
            type="checkbox"
            checked={x.identity.includes(k)}
            onChange={(e) => edit((d) => void (d.extras.identity = e.target.checked ? schema.identityKeys.filter((i) => i === k || d.extras.identity.includes(i)) : d.extras.identity.filter((i) => i !== k)))}
          />
          <span className="mono">rvt:{k}</span>
        </label>} />
      ))}
      <MappingRow label="Reference field mapping" from={<strong>Element references</strong>} to={<label className="check" title="Type, host, level, materials and other references">
        <input type="checkbox" checked={x.relations} onChange={(e) => edit((d) => void (d.extras.relations = e.target.checked))} />
        <span className="mono">extras.relations</span>
      </label>} />
      <MappingRow label="Layer field mapping" from={<strong>Type compound layers</strong>} to={<label className="check" title="Wall, floor and roof layers">
        <input type="checkbox" checked={x.layers} onChange={(e) => edit((d) => void (d.extras.layers = e.target.checked))} />
        <span className="mono">extras.layers</span>
      </label>} />
    </div>
  );
}
