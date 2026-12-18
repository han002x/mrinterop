// Mirrors of the Rust types (serde, camelCase) in src/mapping.rs and the
// mrinterop-server responses. Keep in step with those.

export type GroupKey = "storey" | "category" | "class" | "family" | "type";
export type ParamMode = "all" | "none" | "filtered";
export type ParamFormat = "records" | "flat";

export interface Sections {
  elements: boolean;
  rooms: boolean;
  views: boolean;
  links: boolean;
  referenced: boolean;
  lines: boolean;
  pages: boolean;
  documentMetadata: boolean;
}

export interface Filter {
  includeCategories: string[];
  excludeCategories: string[];
  includeClasses: string[];
  excludeClasses: string[];
  includeLevels: string[];
  excludeLevels: string[];
  phases: string[];
}

export interface ParameterConfig {
  mode: ParamMode;
  includeGroups: string[];
  excludeGroups: string[];
  includeNames: string[];
  excludeNames: string[];
  sources: string[];
  rename: Record<string, string>;
  format: ParamFormat;
}

export interface MappingConfig {
  ifc: IfcMapping;
  sections: Sections;
  filter: Filter;
  hierarchy: { groupBy: GroupKey[] };
  naming: { element: string; group: string };
  extras: {
    identity: string[];
    parameters: ParameterConfig;
    layers: boolean;
    relations: boolean;
  };
}

export type OutputFormat = "glb" | "ifc";
export type MappingValidation = { valid: true; issues: ConfigIssue[]; mapping: MappingConfig } | { valid: false; issues: ConfigIssue[] };
export interface ConfigurationVersion {
  id: string;
  name: string;
  format: OutputFormat;
  revision: number;
  createdAt: number;
}
export interface ConfigurationDocument extends ConfigurationVersion {
  schemaVersion: 1;
  mapping: MappingConfig;
}
export interface ConfigurationHistory {
  latest: ConfigurationDocument;
  versions: ConfigurationVersion[];
}
export interface ImportedConfiguration {
  name: string;
  format: OutputFormat;
  sourceRevision: number | null;
  mapping: MappingConfig;
}
export interface IfcPropertyMapping {
  category?: string;
  elementType?: string;
  parameter: string;
  source: "Any" | "Element" | "Instance" | "Type";
  propertySet: string;
  property: string;
}
export interface IfcMapping {
  projectName: string;
  includeGeometry: boolean;
  materialColors: boolean;
  categoryClasses: Record<string, string>;
  typeClasses: Record<string, string>;
  fallbackClass: string;
  propertyMappings: IfcPropertyMapping[];
  includeUnmappedProperties: boolean;
}

export interface ConfigIssue {
  path: string;
  message: string;
}

export interface Facet {
  value: string;
  count: number;
  detail?: string;
}

export interface Facets {
  categories: Facet[];
  classes: Facet[];
  families: Facet[];
  types: Facet[];
  levels: Facet[];
  phases: Facet[];
  paramGroups: Facet[];
  paramNames: Facet[];
}

export interface Summary {
  elementsTotal: number;
  elementsIncluded: number;
  roomsTotal: number;
  roomsIncluded: number;
  facesIncluded: number;
  groups: number;
  views: number;
  links: number;
  referenced: number;
  excludedBy: Record<string, number>;
}

export interface FileInfo {
  fileId: string;
  name: string;
  size: number;
  revitVersion: number | null;
  build: string | null;
  author: string | null;
  metadata: Record<string, string>;
  counts: {
    elements: number;
    faces: number;
    lines: number;
    rooms: number;
    levels: number;
    views: number;
    links: number;
  };
  loadMs: number;
}

export interface LoadedFile {
  file: FileInfo;
  facets: Facets;
  summary: Summary;
}

export interface MappedRow {
  ifcClass?: string;
  ifcPropertyCount?: number;
  handle?: string;
  layer?: string;
  instancePath?: unknown;
  kind: "element" | "room";
  id: number;
  uniqueId: string | null;
  ifcGlobalId: string | null;
  name: string | null;
  category: string | null;
  categoryId: number | null;
  class: string;
  type: string | null;
  family: string | null;
  levelId: number | null;
  level: string | null;
  phaseCreated: string | null;
  included: boolean;
  excludedBy: string | null;
  targetPath: string[];
  nodeName: string;
  faces: number;
  lines: number;
  materials: number;
}

export interface TreeNode {
  name: string;
  kind: "section" | "group";
  count: number;
  children: TreeNode[];
}

/** Where included elements go: an IFC class, or a glTF parent path joined with " / ". */
export interface FlowTarget {
  to: string;
  count: number;
}

/** One Revit category under a mapping, over every element rather than one page. */
export interface FlowRow {
  from: string;
  count: number;
  included: number;
  targets: FlowTarget[];
  /** Excluded elements by reason. */
  excluded: Record<string, number>;
  types: { name: string; count: number; to: string | null }[];
}

export interface Preview {
  summary: Summary;
  tree: TreeNode[];
  issues: ConfigIssue[];
  /** Per category, most elements first. */
  flow?: FlowRow[];
  /** Included elements per target, most first. */
  outcome?: FlowTarget[];
  total: number;
  offset: number;
  limit: number;
  rows: MappedRow[];
  ms: number;
}

export interface NodeExtras {
  name: string;
  extras: Record<string, unknown>;
}

export interface ConvertResult {
  jobId: string;
  fileId: string;
  sourceName: string;
  bytes: number;
  ms: number;
  url: string;
  stats: Record<string, number>;
}

export interface MappingSchema {
  revitCategories: { id: number; value: string; enumName: string }[];
  ifcClasses: string[];
  groupKeys: GroupKey[];
  elementTokens: string[];
  groupTokens: string[];
  identityKeys: string[];
  paramSources: string[];
  noLevel: string;
}
