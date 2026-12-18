"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import type { Facets, LoadedFile, MappingConfig, MappingSchema, OutputFormat } from "@/lib/types";
import MapperPanel from "./MapperPanel";
import Panes from "./Panes";
import { CategoryClassSelect, IfcProperties } from "./IfcMappingForm";

const NO_FACETS: Facets = { categories: [], types: [], classes: [], families: [], levels: [], phases: [], paramGroups: [], paramNames: [] };
const NO_COUNTS = { elements: 0, faces: 0, rooms: 0, lines: 0, levels: 0, views: 0, links: 0 };

/**
 * A Revit mapping: a catalog of categories (and, for IFC, element types) beside the
 * mapping of the one selected in the URL (?category=, ?type=), or the general rules (?section=general).
 * `source` is a control for choosing which loaded model the catalog lists.
 */
export default function ConfigurationEditor({ config, defaults, schema, loaded, format, onChange, basePath, source }: {
  basePath: string;
  config: MappingConfig;
  defaults: MappingConfig;
  schema: MappingSchema;
  loaded: LoadedFile | null;
  format: OutputFormat;
  onChange: (cfg: MappingConfig) => void;
  source?: ReactNode;
}) {
  const params = useSearchParams();
  const ifc = format === "ifc";
  const category = params.get("category");
  const elementType = ifc ? params.get("type") : null;
  const section = elementType ? "types" : category ? "categories" : params.get("section") === "general" ? "general" : ifc && params.get("section") === "types" ? "types" : "categories";
  const [searches, setSearches] = useState({ categories: "", types: "" });
  const [allKnown, setAllKnown] = useState(false);
  const facets = loaded?.facets ?? NO_FACETS;
  const categories = useMemo(() => {
    const values = new Map(facets.categories.map((f) => [f.value, { ...f }]));
    if (!loaded || allKnown) for (const item of schema.revitCategories) {
      if (!values.has(item.value)) values.set(item.value, { value: item.value, detail: String(item.id), count: 0 });
    }
    for (const name of Object.keys(config.ifc.categoryClasses)) if (!values.has(name)) values.set(name, { value: name, count: 0 });
    return [...values.values()].sort((a, b) => a.value.localeCompare(b.value));
  }, [facets.categories, loaded, allKnown, schema.revitCategories, config.ifc.categoryClasses]);
  const kind = section === "types" ? "types" : "categories";
  const search = searches[kind];
  const catalog = kind === "types" ? facets.types : categories;
  const shown = catalog.filter((f) => f.value.toLowerCase().includes(search.toLowerCase()));
  const selected = category ?? elementType;
  const changeIfc = (next: MappingConfig["ifc"]) => onChange({ ...config, ifc: next });
  // Only explicit IFC classes: everything else falls back to one class.
  const target = (name: string) => (kind === "types" ? config.ifc.typeClasses[name] : name === "Rooms" ? "IfcSpace" : config.ifc.categoryClasses[name]);

  const list = (
    <div className="catalog">
      {source}
      <nav className="segmented" aria-label="Configuration sections">
        <Link scroll={false} aria-current={section === "categories" ? "page" : undefined} href={basePath}>
          Categories <span className="n">{categories.length}</span>
        </Link>
        {ifc && (
          <Link scroll={false} aria-current={section === "types" ? "page" : undefined} href={`${basePath}?section=types`}>
            Types <span className="n">{facets.types.length}</span>
          </Link>
        )}
        <Link aria-current={section === "general" ? "page" : undefined} href={`${basePath}?section=general`}>
          General
        </Link>
      </nav>
      <input
        className="input"
        type="search"
        placeholder="Search"
        aria-label="Search configuration catalog"
        value={search}
        onChange={(e) => setSearches({ ...searches, [kind]: e.target.value })}
      />
      {loaded && kind === "categories" && (
        <label className="check">
          <input type="checkbox" checked={allKnown} onChange={(e) => setAllKnown(e.target.checked)} />
          All Revit categories
        </label>
      )}
      <div className="catalog-list" role="list" aria-label={kind === "types" ? "Element type catalog" : "Category catalog"}>
        {shown.map((facet) => (
          <Link
            role="listitem"
            className="catalog-item"
            key={facet.value}
            scroll={false}
            aria-current={selected === facet.value && section !== "general" ? "page" : undefined}
            href={`${basePath}?${kind === "types" ? "type" : "category"}=${encodeURIComponent(facet.value)}`}
          >
            <span className="truncate" title={facet.value}>{facet.value}</span>
            {ifc && <span className="muted truncate">{target(facet.value) ?? ""}</span>}
            {loaded && <span className="n">{facet.count}</span>}
          </Link>
        ))}
        {shown.length === 0 && <div className="center">{kind === "types" && !loaded ? "Choose a source model" : "No matches"}</div>}
      </div>
    </div>
  );

  return (
    <Panes id="catalog" left={list}>
      <section className="scroll mapping-detail" aria-label="Selected mapping" key={`${section}:${selected ?? ""}`}>
        {section === "general" ? (
          <MapperPanel config={config} defaults={defaults} schema={schema} facets={facets} counts={loaded?.file.counts ?? NO_COUNTS} format={format} issues={[]} example={null} onChange={onChange} />
        ) : !selected ? (
          <div className="center">Select a {kind === "types" ? "type" : "category"}</div>
        ) : (
          <>
            <h2>{selected}</h2>
            {ifc ? (
              <>
                {elementType ? (
                  <label className="field">
                    IFC class
                      <select
                        className="select"
                        aria-label={`IFC class for type ${elementType}`}
                        value={config.ifc.typeClasses[elementType] ?? ""}
                        onChange={(e) => {
                          const typeClasses = { ...config.ifc.typeClasses };
                          delete typeClasses[elementType];
                          if (e.target.value) typeClasses[elementType] = e.target.value;
                          changeIfc({ ...config.ifc, typeClasses });
                        }}
                      >
                        <option value="">Inherit category mapping</option>
                        {schema.ifcClasses.map((name) => (
                          <option key={name}>{name}</option>
                        ))}
                      </select>
                  </label>
                ) : category === "Rooms" ? (
                  <label className="field">
                    IFC class
                    <input className="input" value="IfcSpace" readOnly />
                  </label>
                ) : (
                  <label className="field">
                    IFC class
                    <CategoryClassSelect config={config.ifc} schema={schema} facet={categories.find((f) => f.value === category) ?? { value: selected, count: 0 }} onChange={changeIfc} />
                  </label>
                )}
                <h3>Properties</h3>
                <IfcProperties config={config.ifc} schema={schema} facets={facets} scope={elementType ? { elementType } : { category: selected }} onChange={changeIfc} />
              </>
            ) : (
              <>
                <label className="check">
                  <input
                    type="checkbox"
                    aria-label="Include category"
                    checked={!config.filter.excludeCategories.includes(selected)}
                    onChange={(e) =>
                      onChange({
                        ...config,
                        filter: {
                          ...config.filter,
                          excludeCategories: e.target.checked ? config.filter.excludeCategories.filter((c) => c !== selected) : [...config.filter.excludeCategories, selected],
                        },
                      })
                    }
                  />
                  Include in export
                </label>
                <Link href={`${basePath}?section=general`} className="btn">
                  General rules
                </Link>
              </>
            )}
          </>
        )}
      </section>
    </Panes>
  );
}
