"use client";
import { useRef } from "react";
import type { DwgMapping } from "@/lib/dwg";

const CONTENT = {
  meshes: "Meshes",
  lines: "Lines",
  points: "Points",
  records: "Records",
  documentMetadata: "Document metadata",
  identity: "Object identity",
  appearance: "Appearance",
} as const;
const FILTERS = {
  includeLayers: "Include layers",
  excludeLayers: "Exclude layers",
  includeClasses: "Include classes",
  excludeClasses: "Exclude classes",
} as const;
const GROUPS: Record<string, DwgMapping["groupBy"]> = {
  "": [],
  layer: ["layer"],
  class: ["class"],
  "layer,class": ["layer", "class"],
};
const NAME_TOKENS = ["name", "layer", "class", "handle"];

/** DWG → glTF mapping: content, layer and class filters, hierarchy, names and parameters. */
export default function DwgMappingForm({ value, onChange }: { value: DwgMapping; onChange: (v: DwgMapping) => void }) {
  const nameInput = useRef<HTMLInputElement>(null);
  const insert = (token: string) => {
    const el = nameInput.current;
    const [a, b] = [el?.selectionStart ?? value.name.length, el?.selectionEnd ?? value.name.length];
    onChange({ ...value, name: value.name.slice(0, a) + `{${token}}` + value.name.slice(b) });
    el?.focus();
  };
  const lines = (key: keyof typeof FILTERS | "parameterNames", label: string) => (
    <label className="field" key={key}>
      {label}
      <textarea
        className="textarea"
        placeholder="One per line"
        value={value[key].join("\n")}
        onChange={(e) => onChange({ ...value, [key]: e.target.value ? e.target.value.split("\n") : [] })}
      />
    </label>
  );
  return (
    <div className="dwg-form">
      <fieldset className="form">
        <legend>Content</legend>
        {(Object.keys(CONTENT) as (keyof typeof CONTENT)[]).map((key) => (
          <label className="check" key={key}>
            <input type="checkbox" checked={value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.checked })} />
            {CONTENT[key]}
          </label>
        ))}
      </fieldset>
      <div className="form">
        {(Object.keys(FILTERS) as (keyof typeof FILTERS)[]).map((key) => lines(key, FILTERS[key]))}
      </div>
      <div className="form">
        <label className="field">
          Object name
          <input ref={nameInput} className="input mono" value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} />
        </label>
        <div className="tokens">
          {NAME_TOKENS.map((t) => (
            <button key={t} type="button" onClick={() => insert(t)} aria-label={`Insert {${t}}`}>
              {t}
            </button>
          ))}
        </div>
        <label className="field">
          Group by
          <select className="select" value={value.groupBy.join(",")} onChange={(e) => onChange({ ...value, groupBy: GROUPS[e.target.value] ?? [] })}>
            <option value="">No grouping</option>
            <option value="layer">Layer</option>
            <option value="class">Class</option>
            <option value="layer,class">Layer, then class</option>
          </select>
        </label>
        <label className="field">
          Parameters
          <select
            className="select"
            value={value.parameters}
            onChange={(e) => {
              const p = e.target.value;
              if (p === "all" || p === "none" || p === "filtered") onChange({ ...value, parameters: p });
            }}
          >
            <option value="all">All</option>
            <option value="none">None</option>
            <option value="filtered">Selected names</option>
          </select>
        </label>
        {value.parameters === "filtered" && lines("parameterNames", "Parameter names")}
        <label className="field">
          Rename parameters
          <textarea
            className="textarea"
            placeholder="Source=Name"
            key={JSON.stringify(value.rename)}
            defaultValue={Object.entries(value.rename)
              .map(([a, b]) => `${a}=${b}`)
              .join("\n")}
            onBlur={(e) =>
              onChange({
                ...value,
                rename: Object.fromEntries(
                  e.target.value
                    .split("\n")
                    .filter((s) => s.includes("="))
                    .map((s) => {
                      const i = s.indexOf("=");
                      return [s.slice(0, i), s.slice(i + 1)];
                    }),
                ),
              })
            }
          />
        </label>
      </div>
    </div>
  );
}
