import type {
  LoadedFile,
  MappedRow,
  NodeExtras,
  Preview,
  TreeNode,
} from "./types";

interface Primitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
}
interface Node {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  extras?: Record<string, unknown>;
}
interface Glb {
  asset: { version: string; extras?: Record<string, unknown> };
  nodes: Node[];
  scenes: { nodes?: number[] }[];
  scene?: number;
  meshes?: { primitives: Primitive[] }[];
  materials?: unknown[];
  accessors?: { bufferView?: number; count: number; [key: string]: unknown }[];
  bufferViews?: {
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    [key: string]: unknown;
  }[];
  buffers?: { byteLength: number }[];
  extensionsUsed?: string[];
}
export interface DwgMapping {
  meshes: boolean;
  lines: boolean;
  points: boolean;
  records: boolean;
  documentMetadata: boolean;
  includeLayers: string[];
  excludeLayers: string[];
  includeClasses: string[];
  excludeClasses: string[];
  groupBy: ("layer" | "class")[];
  name: string;
  parameters: "all" | "none" | "filtered";
  parameterNames: string[];
  rename: Record<string, string>;
  identity: boolean;
  appearance: boolean;
}
export const dwgDefaults: DwgMapping = {
  meshes: true,
  lines: true,
  points: true,
  records: true,
  documentMetadata: true,
  includeLayers: [],
  excludeLayers: [],
  includeClasses: [],
  excludeClasses: [],
  groupBy: ["layer"],
  name: "{name}",
  parameters: "all",
  parameterNames: [],
  rename: {},
  identity: true,
  appearance: true,
};
export function mappingIssues(value: unknown): string[] {
  if (!value || typeof value !== "object") return ["Expected a mapping object"];
  const v = value as Record<string, unknown>;
  if (
    [
      "meshes",
      "lines",
      "points",
      "records",
      "documentMetadata",
      "identity",
      "appearance",
    ].some((k) => typeof v[k] !== "boolean") ||
    [
      "includeLayers",
      "excludeLayers",
      "includeClasses",
      "excludeClasses",
      "parameterNames",
      "groupBy",
    ].some(
      (k) =>
        !Array.isArray(v[k]) ||
        !v[k].every((s: unknown) => typeof s === "string"),
    )
  )
    return ["Invalid mapping fields"];
  if (
    !Array.isArray(v.groupBy) ||
    v.groupBy.some((k) => k !== "layer" && k !== "class") ||
    new Set(v.groupBy).size !== v.groupBy.length
  )
    return ["Hierarchy accepts layer and class once each"];
  if (
    typeof v.name !== "string" ||
    !v.name.trim() ||
    /\{(?!name\}|handle\}|layer\}|class\})[^}]*\}/.test(v.name) ||
    /[{}]/.test(v.name.replace(/\{(name|handle|layer|class)\}/g, ""))
  )
    return ["Use {name}, {handle}, {layer}, or {class} in names"];
  if (
    !["all", "none", "filtered"].includes(String(v.parameters)) ||
    !v.rename ||
    typeof v.rename !== "object" ||
    Array.isArray(v.rename) ||
    Object.values(v.rename).some((s) => typeof s !== "string")
  )
    return ["Invalid parameter settings"];
  return [];
}
export function readMapping(value: unknown): DwgMapping {
  const issues = mappingIssues(value);
  if (issues.length) throw new Error(issues.join(". "));
  return value as DwgMapping;
}
export function readDwg(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  if (
    buffer.byteLength < 20 ||
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== buffer.byteLength
  )
    throw new Error("Invalid DWG GLB");
  const length = view.getUint32(12, true);
  if (
    view.getUint32(16, true) !== 0x4e4f534a ||
    20 + length > buffer.byteLength
  )
    throw new Error("Invalid GLB JSON chunk");
  const value = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 20, length)),
  );
  if (
    value?.asset?.version !== "2.0" ||
    (value.nodes != null && !Array.isArray(value.nodes)) ||
    !Array.isArray(value.scenes) ||
    !(value.nodes ?? []).every(
      (n: Node) => n && typeof n === "object" && !n.children?.length,
    )
  )
    throw new Error("Expected a native DWG conversion");
  const json: Glb = { ...value, nodes: value.nodes ?? [] };
  const offset = 20 + length;
  let binary = new Uint8Array();
  if (offset < buffer.byteLength) {
    if (
      offset + 8 > buffer.byteLength ||
      view.getUint32(offset + 4, true) !== 0x004e4942 ||
      offset + 8 + view.getUint32(offset, true) !== buffer.byteLength
    )
      throw new Error("Invalid GLB binary chunk");
    binary = new Uint8Array(buffer, offset + 8, view.getUint32(offset, true));
  }
  return { json, binary };
}
export type DwgSource = ReturnType<typeof readDwg>;
const text = (value: unknown) => (typeof value === "string" ? value : "");
export function projectDwg(source: DwgSource, config: DwgMapping) {
  const rows: MappedRow[] = [];
  const nodes = new Map<number, NodeExtras>();
  const primitives = new Map<number, Primitive[]>();
  const tree: TreeNode[] = [
    { name: "Drawing", kind: "section", count: 0, children: [] },
  ];
  const groups = new Map<string, TreeNode>();
  source.json.nodes.forEach((node, id) => {
    const extras = node.extras ?? {};
    const handle = text(extras["dwg:handle"]);
    const layer = text(extras["dwg:layer"]);
    const cls = text(extras["dwg:class"]);
    const original =
      node.mesh == null
        ? []
        : (source.json.meshes?.[node.mesh]?.primitives ?? []);
    const kept = original.filter((p) =>
      (p.mode ?? 4) === 4
        ? config.meshes
        : (p.mode ?? 4) === 0
          ? config.points
          : config.lines,
    );
    const allowed = (inc: string[], exc: string[], v: string) =>
      (!inc.length || inc.some((s) => s.toLowerCase() === v.toLowerCase())) &&
      !exc.some((s) => s.toLowerCase() === v.toLowerCase());
    const reason = !allowed(config.includeLayers, config.excludeLayers, layer)
      ? "Layer filter"
      : !allowed(config.includeClasses, config.excludeClasses, cls)
        ? "Class filter"
        : original.length && !kept.length
          ? "Geometry disabled"
          : !original.length && !config.records
            ? "Metadata records disabled"
            : null;
    const path = [
      "Drawing",
      ...config.groupBy.map((k) =>
        k === "layer" ? layer || "(no layer)" : cls || "(no class)",
      ),
    ];
    const name = config.name.replace(
      /\{(name|handle|layer|class)\}/g,
      (_, k: string) =>
        ({ name: node.name ?? "", handle, layer, class: cls })[k] ?? "",
    );
    const count = (mode: number) =>
      kept
        .filter((p) => (p.mode ?? 4) === mode)
        .reduce(
          (n, p) =>
            n +
            (source.json.accessors?.[p.indices ?? p.attributes.POSITION]
              ?.count ?? 0),
          0,
        );
    rows.push({
      id,
      kind: "element",
      handle,
      layer,
      instancePath: extras["dwg:instancePath"],
      uniqueId: null,
      ifcGlobalId: null,
      name: node.name ?? null,
      category: null,
      categoryId: null,
      class: cls,
      type: null,
      family: null,
      levelId: null,
      level: null,
      phaseCreated: null,
      included: reason === null,
      excludedBy: reason,
      targetPath: path,
      nodeName: name,
      faces: count(4) / 3,
      lines: count(1) / 2,
      materials: new Set(kept.map((p) => p.material)).size,
    });
    const mapped = structuredClone(extras);
    if (!config.identity)
      for (const key of [
        "dwg:handle",
        "dwg:layer",
        "dwg:class",
        "dwg:instancePath",
        "dwg:status",
      ])
        delete mapped[key];
    if (!config.appearance) delete mapped["dwg:appearance"];
    const sets = extras.property_sets;
    const mappedSets: Record<string, Record<string, unknown>> = Object.create(
      null,
    );
    if (config.parameters !== "none" && sets && typeof sets === "object")
      for (const [group, values] of Object.entries(sets)) {
        if (!values || typeof values !== "object") continue;
        for (const [key, value] of Object.entries(values))
          if (
            config.parameters === "all" ||
            config.parameterNames.includes(key)
          )
            (mappedSets[group] ??= Object.create(null))[
              config.rename[key] ?? key
            ] = value;
      }
    if (Object.keys(mappedSets).length) {
      mapped.property_sets = mappedSets;
      mapped.parameters = Object.entries(mappedSets).flatMap(
        ([group, values]) =>
          Object.entries(values).map(([name, value]) => ({
            group,
            name,
            value,
            source: "instance",
          })),
      );
    } else {
      delete mapped.property_sets;
      delete mapped.parameters;
    }
    nodes.set(id, { name, extras: mapped });
    primitives.set(id, kept);
    if (!reason) {
      let parent = tree[0];
      parent.count++;
      path.slice(1).forEach((part, i) => {
        const key = JSON.stringify(path.slice(0, i + 2));
        let group = groups.get(key);
        if (!group) {
          group = { name: part, kind: "group", count: 0, children: [] };
          groups.set(key, group);
          parent.children.push(group);
        }
        group.count++;
        parent = group;
      });
    }
  });
  const included = rows.filter((r) => r.included);
  const summary = {
    elementsTotal: rows.length,
    elementsIncluded: included.length,
    facesIncluded: included.reduce((n, r) => n + r.faces, 0),
    roomsTotal: 0,
    roomsIncluded: 0,
    groups: groups.size,
    views: 0,
    links: 0,
    referenced: 0,
    excludedBy: {},
  };
  const preview: Preview = {
    summary,
    tree,
    issues: [],
    rows,
    total: rows.length,
    offset: 0,
    limit: rows.length,
    ms: 0,
  };
  return { preview, nodes, primitives };
}
export function dwgFile(
  name: string,
  size: number,
  source: DwgSource,
  preview: Preview,
): LoadedFile {
  const facets = (key: "layer" | "class") =>
    [
      ...new Set(
        preview.rows.map((r) => (key === "layer" ? (r.layer ?? "") : r.class)),
      ),
    ]
      .sort()
      .map((value) => ({
        value,
        count: preview.rows.filter(
          (r) => (key === "layer" ? r.layer : r.class) === value,
        ).length,
      }));
  return {
    file: {
      fileId: name,
      name,
      size,
      revitVersion: null,
      build: null,
      author: null,
      metadata: { version: text(source.json.asset.extras?.["dwg:version"]) },
      counts: {
        elements: preview.rows.length,
        faces: preview.summary.facesIncluded,
        lines: preview.rows.reduce((n, r) => n + r.lines, 0),
        rooms: 0,
        levels: 0,
        views: 0,
        links: 0,
      },
      loadMs: 0,
    },
    facets: {
      categories: facets("layer"),
      classes: facets("class"),
      families: [],
      types: [],
      levels: [],
      phases: [],
      paramGroups: [],
      paramNames: [],
    },
    summary: preview.summary,
  };
}
export function exportDwg(source: DwgSource, config: DwgMapping) {
  const projection = projectDwg(source, config);
  const json = structuredClone(source.json);
  json.nodes = [];
  json.scenes = [{ nodes: [] }];
  json.scene = 0;
  json.meshes = [];
  json.accessors = [];
  json.bufferViews = [];
  json.materials = [];
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  const views = new Map<number, number>(),
    accessors = new Map<number, number>(),
    materials = new Map<number, number>();
  const accessor = (index: number): number => {
    const cached = accessors.get(index);
    if (cached != null) return cached;
    const a = structuredClone(source.json.accessors?.[index]);
    if (!a) throw new Error("Missing DWG accessor");
    if (a.bufferView != null) {
      const old = a.bufferView;
      if (!views.has(old)) {
        const v = source.json.bufferViews?.[old];
        if (!v) throw new Error("Missing DWG buffer view");
        const offset = v.byteOffset ?? 0;
        if (offset + v.byteLength > source.binary.length)
          throw new Error("Invalid DWG buffer range");
        views.set(old, json.bufferViews!.length);
        json.bufferViews!.push({ ...v, buffer: 0, byteOffset: byteLength });
        const bytes = source.binary.slice(offset, offset + v.byteLength);
        chunks.push(bytes);
        byteLength += bytes.length;
        const pad = (4 - (byteLength % 4)) % 4;
        if (pad) {
          chunks.push(new Uint8Array(pad));
          byteLength += pad;
        }
      }
      a.bufferView = views.get(old);
    }
    const next = json.accessors!.length;
    json.accessors!.push(a);
    accessors.set(index, next);
    return next;
  };
  const selection = new Map<number, number>();
  const groups = new Map<string, number>();
  for (const row of projection.preview.rows.filter((r) => r.included)) {
    let children = json.scenes[0].nodes!;
    for (let i = 0; i < row.targetPath.length; i++) {
      const key = JSON.stringify(row.targetPath.slice(0, i + 1));
      let idx = groups.get(key);
      if (idx == null) {
        idx = json.nodes.length;
        groups.set(key, idx);
        children.push(idx);
        json.nodes.push({ name: row.targetPath[i], children: [] });
      }
      children = json.nodes[idx].children!;
    }
    const node = structuredClone(source.json.nodes[row.id]);
    node.name = row.nodeName;
    node.extras = projection.nodes.get(row.id)!.extras;
    delete node.mesh;
    const primitives = projection.primitives.get(row.id)!.map((p) => {
      const next = structuredClone(p);
      next.attributes = Object.fromEntries(
        Object.entries(p.attributes).map(([k, v]) => [k, accessor(v)]),
      );
      if (p.indices != null) next.indices = accessor(p.indices);
      if (p.material != null) {
        if (!materials.has(p.material)) {
          materials.set(p.material, json.materials!.length);
          json.materials!.push(source.json.materials![p.material]);
        }
        next.material = materials.get(p.material);
      }
      return next;
    });
    if (primitives.length) {
      node.mesh = json.meshes.length;
      json.meshes.push({ primitives });
    }
    selection.set(json.nodes.length, row.id);
    children.push(json.nodes.length);
    json.nodes.push(node);
  }
  if (!json.nodes.length) {
    json.nodes.push({ name: "Drawing" });
    json.scenes[0].nodes = [0];
  }
  if (!config.documentMetadata && json.asset.extras)
    for (const key of Object.keys(json.asset.extras))
      if (
        ![
          "dwg:version",
          "dwg:units",
          "dwg:sourceOrigin",
          "dwg:metersPerUnit",
          "dwg:axisMapping",
        ].includes(key)
      )
        delete json.asset.extras[key];
  if (!json.meshes.length) {
    delete json.meshes;
    delete json.materials;
    delete json.accessors;
    delete json.bufferViews;
    delete json.buffers;
    delete json.extensionsUsed;
  } else json.buffers = [{ byteLength }];
  const encoded = new TextEncoder().encode(JSON.stringify(json));
  const padded = (encoded.length + 3) & ~3;
  const result = new ArrayBuffer(
    20 + padded + (byteLength ? 8 + byteLength : 0),
  );
  const out = new DataView(result);
  out.setUint32(0, 0x46546c67, true);
  out.setUint32(4, 2, true);
  out.setUint32(8, result.byteLength, true);
  out.setUint32(12, padded, true);
  out.setUint32(16, 0x4e4f534a, true);
  const bytes = new Uint8Array(result);
  bytes.fill(32, 20, 20 + padded);
  bytes.set(encoded, 20);
  if (byteLength) {
    out.setUint32(20 + padded, byteLength, true);
    out.setUint32(24 + padded, 0x004e4942, true);
    let at = 28 + padded;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.length;
    }
  }
  return { buffer: result, selection, projection };
}
