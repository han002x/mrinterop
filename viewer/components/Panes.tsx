"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { bindPanes } from "@/lib/panes.js";

function Handle({ side }: { side: "left" | "right" }) {
  return <div className="pane-handle" role="separator" aria-orientation="vertical" tabIndex={0} aria-label={`Resize ${side} panel`} />;
}

/** Up to three columns: an optional left pane, the main area and an optional right pane. Side panes resize and remember their width under `id`. */
export default function Panes({ id, left, right, children }: { id: string; left?: ReactNode; right?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? bindPanes(ref.current, id) : undefined), [id]);
  return (
    <div ref={ref} className="panes">
      {left && (
        <aside className="pane" data-side="left">
          <div className="pane-body">{left}</div>
          <Handle side="left" />
        </aside>
      )}
      <div className="pane-main">{children}</div>
      {right && (
        <aside className="pane" data-side="right">
          <Handle side="right" />
          <div className="pane-body">{right}</div>
        </aside>
      )}
    </div>
  );
}
