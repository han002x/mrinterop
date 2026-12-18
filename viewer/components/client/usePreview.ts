"use client";
import { useEffect, useRef, useState } from "react";
import { projectApi, request } from "@/lib/projects";
import { api } from "@/lib/api";
import type { OutputFormat, Preview } from "@/lib/types";
import { message } from "./Common";

/**
 * The preview of a Revit file under `mapping` (the defaults when null). The first
 * request goes at once; later mapping edits wait `delay` ms so typing does not
 * send a request per key. `fileId` null skips fetching.
 */
export function usePreview(projectId: string, fileId: string | null, format: OutputFormat, mapping: unknown, delay = 400) {
  const mappingJson = JSON.stringify(mapping ?? null);
  const key = `${fileId}:${format}:${mappingJson}`;
  const [state, setState] = useState<{ key: string; preview?: Preview; error?: string } | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (!fileId) return;
    let live = true;
    const wait = first.current ? 0 : delay;
    first.current = false;
    const timer = window.setTimeout(async () => {
      try {
        const body = JSON.parse(mappingJson) ?? (await api.defaultMapping());
        const preview = await request<Preview>(`${projectApi(projectId)}/files/${fileId}/preview?format=${format}`, body);
        if (live) setState({ key, preview });
      } catch (e) {
        if (live) setState({ key, error: message(e) });
      }
    }, wait);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [projectId, fileId, format, mappingJson, key, delay]);
  const current = state?.key === key ? state : null;
  // While a newer preview loads, keep showing the last one so counts do not flash.
  return {
    preview: current?.preview ?? (state?.preview && state.key.startsWith(`${fileId}:${format}:`) ? state.preview : null),
    error: current?.error ?? "",
    loading: !!fileId && !current,
  };
}
