"use client";
import { useCallback, useMemo, useSyncExternalStore } from "react";

/** An unsaved edit of a configuration, kept in this browser until saved or discarded. */
export interface ConfigDraft<T> {
  /** The saved revision the draft started from; undefined for a default configuration. */
  baseRevision?: number;
  mapping: T;
}

const EVENT = "mrinterop:draft";
const storageKey = (projectId: string, base: string) => `mrinterop:project:${projectId}:draft:${base}`;

// Drafts in this tab, for when storage is unavailable or full.
const memory = new Map<string, string>();

function read(key: string): string | null {
  try {
    return memory.get(key) ?? localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function subscribe(change: () => void) {
  window.addEventListener("storage", change);
  window.addEventListener(EVENT, change);
  return () => {
    window.removeEventListener("storage", change);
    window.removeEventListener(EVENT, change);
  };
}

/**
 * The draft of configuration `base` (a saved configuration id or a default
 * conversion kind) in project `projectId`. A draft whose base revision is not
 * `revision` is `stale`: someone saved a newer revision since it was started.
 */
export function useConfigDraft<T>(projectId: string, base: string, revision?: number) {
  const key = storageKey(projectId, base);
  const raw = useSyncExternalStore(subscribe, () => read(key), () => null);
  const draft = useMemo(() => {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as ConfigDraft<T>;
    } catch {
      return null;
    }
  }, [raw]);
  const write = useCallback(
    (value: ConfigDraft<T> | null) => {
      const text = value ? JSON.stringify(value) : null;
      if (text) memory.set(key, text);
      else memory.delete(key);
      try {
        if (text) localStorage.setItem(key, text);
        else localStorage.removeItem(key);
      } catch {
        /* Storage may be unavailable or full: the draft then lasts until reload. */
      }
      window.dispatchEvent(new Event(EVENT));
    },
    [key],
  );
  const setMapping = useCallback((mapping: T) => write({ baseRevision: revision, mapping }), [write, revision]);
  const discard = useCallback(() => write(null), [write]);
  return {
    draft: draft?.mapping ?? null,
    stale: !!draft && draft.baseRevision !== revision,
    setMapping,
    discard,
  };
}
