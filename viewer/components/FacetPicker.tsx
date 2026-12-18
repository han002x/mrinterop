"use client";

import { useMemo, useState } from "react";
import type { Facet } from "@/lib/types";

interface Props {
  facets: Facet[];
  include: string[];
  exclude?: string[];
  /** Off: a click toggles inclusion only (e.g. phases). */
  excludable?: boolean;
  onChange: (include: string[], exclude: string[]) => void;
  /** Show each value's detail (e.g. a level's elevation) on the chip, not only on hover. */
  showDetail?: boolean;
  /** Show at most this many chips until "Show all". */
  initial?: number;
}

const has = (list: string[], v: string) => list.some((x) => x.toLowerCase() === v.toLowerCase());
const without = (list: string[], v: string) => list.filter((x) => x.toLowerCase() !== v.toLowerCase());
const SEARCH_ABOVE = 14;

/** Chips that cycle: no rule → include (+) → exclude (−) → no rule. Exclusions win. */
export default function FacetPicker({ facets, include, exclude = [], excludable = true, showDetail = false, onChange, initial = 24 }: Props) {
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? facets.filter((f) => f.value.toLowerCase().includes(n)) : facets;
  }, [facets, q]);
  const visible = all || q ? shown : shown.slice(0, initial);

  const cycle = (v: string) => {
    const i = without(include, v);
    const x = without(exclude, v);
    if (has(include, v)) onChange(i, excludable ? [...x, v] : x);
    else if (has(exclude, v)) onChange(i, x);
    else onChange([...i, v], x);
  };

  // Rules naming values this file does not have (from a preset) stay visible.
  const orphans = [...include, ...exclude].filter((v) => !facets.some((f) => f.value.toLowerCase() === v.toLowerCase()));
  const state = (v: string) => (has(include, v) ? "include" : has(exclude, v) ? "exclude" : undefined);

  return (
    <div className="stack">
      {facets.length > SEARCH_ABOVE && <input className="input" type="search" placeholder={`Search ${facets.length}`} aria-label="Search values" value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="chips">
        {[...visible.map((f) => ({ ...f, orphan: false })), ...orphans.map((v) => ({ value: v, count: 0, detail: undefined, orphan: true }))].map((f) => {
          const st = state(f.value);
          return (
            <button
              key={f.value}
              type="button"
              className="chip"
              data-state={st}
              aria-pressed={st != null}
              aria-label={`${f.value}: ${st === "include" ? "included" : st === "exclude" ? "excluded" : "no rule"}`}
              title={f.detail ? `${f.value} · ${f.detail}` : f.value}
              onClick={() => (f.orphan ? onChange(without(include, f.value), without(exclude, f.value)) : cycle(f.value))}
            >
              {st && <span className="mark">{st === "include" ? "+" : "−"}</span>}
              <span className="name">{f.value}</span>
              {showDetail && f.detail && <span className="n">{f.detail}</span>}
              <span className="n">{f.count}</span>
            </button>
          );
        })}
      </div>
      {!q && shown.length > initial && (
        <button type="button" className="link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${shown.length}`}
        </button>
      )}
    </div>
  );
}
