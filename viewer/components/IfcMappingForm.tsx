"use client";

import { useState } from "react";
import type { Facet, Facets, IfcMapping, IfcPropertyMapping, MappingSchema } from "@/lib/types";
import MappingRow from "./MappingRow";

interface Props {
  scope?: { category?: string; elementType?: string };
  config: IfcMapping;
  schema: MappingSchema;
  facets: Facets;
  onChange: (config: IfcMapping) => void;
}

export function IfcSettings({ config, schema, onChange }: Props) {
  return (
    <div className="form">
      <label className="field">
        IFC project name
        <input className="input" value={config.projectName} onChange={(e) => onChange({ ...config, projectName: e.target.value })} />
      </label>
      <label className="check">
        <input type="checkbox" checked={config.includeGeometry} onChange={(e) => onChange({ ...config, includeGeometry: e.target.checked })} />
        Geometry
      </label>
      <label className="check">
        <input type="checkbox" checked={config.materialColors} disabled={!config.includeGeometry} onChange={(e) => onChange({ ...config, materialColors: e.target.checked })} />
        Material colours
      </label>
      <label className="field">
        Fallback IFC class
        <select className="select" value={config.fallbackClass} onChange={(e) => onChange({ ...config, fallbackClass: e.target.value })}>
          {schema.ifcClasses.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

type CategoryProps = { facet: Facet; config: IfcMapping; schema: MappingSchema; onChange: (config: IfcMapping) => void };

/** The IFC class a Revit category becomes. */
export function CategoryClassSelect({ facet, config, schema, onChange }: CategoryProps) {
  const current =
    Object.entries(config.categoryClasses).find(([name]) => name.toLowerCase() === facet.value.toLowerCase())?.[1] ??
    (facet.detail ? config.categoryClasses[facet.detail] : undefined) ??
    config.fallbackClass;
  return (
        <select
          className="select"
          aria-label={`IFC class for ${facet.value}`}
          value={current}
          onChange={(e) => {
            const categoryClasses = { ...config.categoryClasses };
            for (const key of Object.keys(categoryClasses)) {
              if (key.toLowerCase() === facet.value.toLowerCase() || key === facet.detail) delete categoryClasses[key];
            }
            categoryClasses[facet.value] = e.target.value;
            onChange({ ...config, categoryClasses });
          }}
        >
          {schema.ifcClasses.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
  );
}

/** One Revit category and the IFC class it becomes. */
export function CategoryClass(props: CategoryProps) {
  return (
    <MappingRow
      label={`Category mapping for ${props.facet.value}`}
      from={
        <span title={props.facet.value}>
          <strong>{props.facet.value}</strong> {props.facet.count > 0 && <span className="n">{props.facet.count}</span>}
        </span>
      }
      to={<CategoryClassSelect {...props} />}
    />
  );
}

export function IfcCategories({ config, schema, facets, onChange }: Props) {
  const [query, setQuery] = useState("");
  const categories = facets.categories.filter((f) => f.value !== "Rooms" && f.value.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="stack">
      <input className="input" type="search" aria-label="Search category mappings" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="ifc-category-list">
        {categories.map((facet) => (
          <CategoryClass key={facet.value} facet={facet} config={config} schema={schema} onChange={onChange} />
        ))}
      </div>
      {categories.length === 0 && <span className="muted">No matches</span>}
    </div>
  );
}

const SOURCES = ["Any", "Element", "Instance", "Type"] as const;

export function IfcProperties({ config, facets, onChange, scope }: Props) {
  const visible = config.propertyMappings
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => (rule.category ?? undefined) === scope?.category && (rule.elementType ?? undefined) === scope?.elementType);
  const update = (index: number, changes: Partial<IfcPropertyMapping>) =>
    onChange({ ...config, propertyMappings: config.propertyMappings.map((rule, i) => (i === index ? { ...rule, ...changes } : rule)) });
  const add = () => {
    const parameter =
      ["Element Id", ...facets.paramNames.map((f) => f.value)].find((name) => !visible.some(({ rule }) => rule.parameter === name && rule.source === "Any")) ?? "Parameter";
    onChange({ ...config, propertyMappings: [...config.propertyMappings, { ...scope, parameter, source: "Any", propertySet: "Custom_Revit", property: parameter }] });
  };
  return (
    <div className="stack property-mapping">
      {!scope && (
        <label className="check">
          <input type="checkbox" checked={config.includeUnmappedProperties} onChange={(e) => onChange({ ...config, includeUnmappedProperties: e.target.checked })} />
          Keep unmapped parameters
        </label>
      )}
      <datalist id="ifc-parameter-names">
        {facets.paramNames.map((f) => (
          <option key={f.value} value={f.value} />
        ))}
      </datalist>
      {visible.length > 0 && (
        <div className="property-rules">
          {visible.map(({ rule, index }, visibleIndex) => (
            <fieldset className="property-rule" key={index} aria-label={`Property mapping ${visibleIndex + 1}`}>
              <div className="property-rule-header">
                <span>Mapping {visibleIndex + 1}</span>
                <button type="button" className="property-rule-remove" aria-label={`Remove mapping ${visibleIndex + 1}`} onClick={() => onChange({ ...config, propertyMappings: config.propertyMappings.filter((_, i) => i !== index) })}>
                  Remove
                </button>
              </div>
              <div className="property-rule-fields">
                <label className="property-rule-field">
                  <span>Revit parameter</span>
                  <input className="input" list="ifc-parameter-names" aria-label={`Revit parameter ${visibleIndex + 1}`} value={rule.parameter} onChange={(e) => update(index, { parameter: e.target.value })} />
                </label>
                <label className="property-rule-field">
                  <span>Source</span>
                  <select
                    className="select"
                    aria-label={`Parameter source ${visibleIndex + 1}`}
                    value={rule.source}
                    onChange={(e) => {
                      const source = SOURCES.find((s) => s === e.target.value);
                      if (source) update(index, { source });
                    }}
                  >
                    {SOURCES.map((source) => (
                      <option key={source}>{source}</option>
                    ))}
                  </select>
                </label>
                <label className="property-rule-field">
                  <span>IFC property set</span>
                  <input className="input" aria-label={`IFC property set ${visibleIndex + 1}`} value={rule.propertySet} onChange={(e) => update(index, { propertySet: e.target.value })} />
                </label>
                <label className="property-rule-field">
                  <span>IFC property</span>
                  <input className="input" aria-label={`IFC property ${visibleIndex + 1}`} value={rule.property} onChange={(e) => update(index, { property: e.target.value })} />
                </label>
              </div>
            </fieldset>
          ))}
        </div>
      )}
      {visible.length === 0 && <p className="property-empty">No property mappings yet.</p>}
      <button type="button" className="btn" onClick={add}>
        <span aria-hidden="true">+</span> Add property mapping
      </button>
    </div>
  );
}
