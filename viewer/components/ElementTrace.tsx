"use client";
import type { ReactNode } from "react";
import type { MappedRow, MappingConfig, NodeExtras } from "@/lib/types";
import { explicitClass, typeClass } from "./MappingFlow";

const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
const show = (v: unknown) => (v === undefined || v === null || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

function Line({ from, rule, to, off }: { from: ReactNode; rule: ReactNode; to: ReactNode; off?: boolean }) {
  return (
    <tr data-off={off || undefined}>
      <td>{from}</td>
      <td className="muted">{rule}</td>
      <td>{to}</td>
    </tr>
  );
}

/**
 * Why one element becomes what it does: its Revit facts, the mapping rule that applies
 * to each, and the result in the IFC or glTF output.
 */
export default function ElementTrace({ row, node, config, ifc }: { row: MappedRow; node: NodeExtras | null; config: MappingConfig | null; ifc: boolean }) {
  const type = row.type ?? undefined;
  const category = row.category ?? "(none)";
  const classRule = !ifc || !config
    ? null
    : row.kind === "room"
      ? "rooms become spaces"
      : type && typeClass(config.ifc, type)
        ? `type ${type}`
        : explicitClass(config.ifc, category, row.categoryId?.toString())
          ? `category ${category}`
          : "fallback class";
  const sets = ifc && node ? (node.extras as Record<string, Record<string, unknown>>) : {};
  const rules = ifc && config
    ? config.ifc.propertyMappings.filter((r) => (!r.category || same(r.category, row.category)) && (!r.elementType || same(r.elementType, type)))
    : [];
  const mapped = new Set(rules.map((r) => `${r.propertySet}.${r.property}`));
  const others = Object.entries(sets).flatMap(([set, values]) => Object.keys(values ?? {}).filter((p) => !mapped.has(`${set}.${p}`)).map((p) => `${set}.${p}`));
  return (
    <div className="trace">
      {!row.included && <p className="issues">Not exported: {row.excludedBy ?? "excluded"}.</p>}
      <table className="trace-table">
        <thead>
          <tr>
            <th>From Revit</th>
            <th>Rule</th>
            <th>To {ifc ? "IFC" : "glTF"}</th>
          </tr>
        </thead>
        <tbody>
          {ifc ? (
            <Line from={<>{category}{type && <><br /><span className="muted">{type}</span></>}</>} rule={classRule} to={<span className="tag">{row.ifcClass}</span>} />
          ) : (
            <Line from={<>{category}{type && <><br /><span className="muted">{type}</span></>}</>} rule={`group by ${config?.hierarchy.groupBy.join(" › ") || "none"}`} to={<span className="trace-path">{row.targetPath.join(" / ") || "—"}</span>} />
          )}
          <Line from={row.name ?? `#${row.id}`} rule={config ? `name ${config.naming.element}` : "name"} to={row.nodeName} />
          {ifc && <Line from={row.level ?? "No level"} rule="storey" to={row.level ? `IfcBuildingStorey ${row.level}` : "—"} />}
          {rules.map((r, i) => {
            const value = sets[r.propertySet]?.[r.property];
            return (
              <Line
                key={i}
                off={value === undefined}
                from={<>{r.parameter} <span className="muted">({r.source.toLowerCase()})</span></>}
                rule={r.category || r.elementType ? `rule for ${r.elementType ?? r.category}` : "rule for all"}
                to={<>{r.propertySet}.{r.property} = {value === undefined ? <span className="muted">no value</span> : show(value)}</>}
              />
            );
          })}
          {ifc && config && others.length > 0 && (
            <Line from={`${others.length} other parameters`} rule={config.ifc.includeUnmappedProperties ? "keep unmapped parameters" : "default property sets"} to={<span className="muted" title={others.join("\n")}>{Object.keys(sets).length} property sets</span>} />
          )}
          {!ifc && node && <Line from={`${Object.keys(node.extras).length} fields`} rule={`parameters ${config?.extras.parameters.mode ?? ""}`} to="node extras" />}
        </tbody>
      </table>
      {!node && <span className="spinner" role="status" aria-label="Loading properties" />}
    </div>
  );
}
