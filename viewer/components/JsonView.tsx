"use client";

import { useState } from "react";

/** Read-only JSON with light highlighting; long arrays fold behind a toggle. */
export default function JsonView({ value, collapseArraysOver = 20 }: { value: unknown; collapseArraysOver?: number }) {
  return (
    <pre className="json">
      <Value v={value} indent={0} max={collapseArraysOver} />
    </pre>
  );
}

function Value({ v, indent, max }: { v: unknown; indent: number; max: number }) {
  const pad = "  ".repeat(indent + 1);
  const end = "  ".repeat(indent);
  if (v === null || v === undefined) return <span className="p">null</span>;
  if (typeof v === "string") return <span className="s">{JSON.stringify(v)}</span>;
  if (typeof v !== "object") return <span>{String(v)}</span>;
  if (Array.isArray(v)) return <Arr v={v} indent={indent} max={max} />;
  const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
  if (!entries.length) return <span className="p">{"{}"}</span>;
  return (
    <>
      <span className="p">{"{"}</span>
      {"\n"}
      {entries.map(([k, x], i) => (
        <span key={k}>
          {pad}
          <span className="k">{JSON.stringify(k)}</span>
          <span className="p">: </span>
          <Value v={x} indent={indent + 1} max={max} />
          {i < entries.length - 1 ? <span className="p">,</span> : null}
          {"\n"}
        </span>
      ))}
      {end}
      <span className="p">{"}"}</span>
    </>
  );
}

function Arr({ v, indent, max }: { v: unknown[]; indent: number; max: number }) {
  const [open, setOpen] = useState(v.length <= max);
  const pad = "  ".repeat(indent + 1);
  const end = "  ".repeat(indent);
  if (!v.length) return <span className="p">[]</span>;
  if (!open) {
    return (
      <button className="link" onClick={() => setOpen(true)} style={{ fontFamily: "inherit", fontSize: "inherit" }}>
        [ {v.length} items… ]
      </button>
    );
  }
  // Short scalar arrays stay on one line.
  if (v.every((x) => typeof x !== "object" || x === null) && JSON.stringify(v).length < 80) {
    return <span>{JSON.stringify(v)}</span>;
  }
  return (
    <>
      <span className="p">[</span>
      {"\n"}
      {v.map((x, i) => (
        <span key={i}>
          {pad}
          <Value v={x} indent={indent + 1} max={max} />
          {i < v.length - 1 ? <span className="p">,</span> : null}
          {"\n"}
        </span>
      ))}
      {end}
      <span className="p">]</span>
    </>
  );
}
