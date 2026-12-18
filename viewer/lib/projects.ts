import type { LoadedFile, MappingConfig } from "./types";
import type { DwgMapping } from "./dwg";
export { request, RequestError } from "./api";
export type ConversionKind = "rvt-glb" | "rvt-ifc" | "dwg-glb";
export const kinds: Record<ConversionKind, string> = {
  "rvt-glb": "Revit → glTF",
  "rvt-ifc": "Revit → IFC4",
  "dwg-glb": "DWG → glTF",
};
export type Configuration = {
  id: string;
  name: string;
  revision: number;
  revisions: {
    revision: number;
    mapping: MappingConfig | DwgMapping;
    createdAt: number;
  }[];
} & (
  | { kind: "dwg-glb"; mapping: DwgMapping }
  | { kind: "rvt-glb" | "rvt-ifc"; mapping: MappingConfig }
);
export interface SourceFile {
  id: string;
  name: string;
  source: "rvt" | "dwg";
  size: number;
  status: "queued" | "running" | "ready" | "failed";
  error?: string;
  inspection?: LoadedFile;
}
export interface Conversion {
  id: string;
  fileId: string;
  sourceName: string;
  kind: ConversionKind;
  mapping: MappingConfig | DwgMapping;
  configuration: { name: string; revision?: number };
  status: "queued" | "running" | "succeeded" | "failed";
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  result?: {
    jobId: string;
    url: string;
    bytes: number;
    stats: Record<string, number>;
  };
}
export interface Project {
  id: string;
  name: string;
  createdAt: number;
  files: SourceFile[];
  configurations: Configuration[];
  conversions: Conversion[];
}
/** The name a new project starts with, until it is renamed on its page. */
export const NEW_PROJECT_NAME = "Untitled project";
/** Source files a project accepts. */
export const SOURCE_EXTENSIONS = ".rvt,.rfa,.rte,.rft,.dwg";
export const projectApi = (id: string) =>
  `/api/projects/${encodeURIComponent(id)}`;
export const projectHref = (id: string) => `/projects/${encodeURIComponent(id)}`;
export const dateLabel = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
