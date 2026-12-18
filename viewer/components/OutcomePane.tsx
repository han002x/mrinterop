"use client";
import type { OutputFormat, Preview, TreeNode } from "@/lib/types";

const fmt = (n: number) => n.toLocaleString();
const BARS = 12;

/** Bars, longest first, scaled to the largest. */
function Bars({ items, label }: { items: { name: string; count: number }[]; label: string }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  const shown = items.slice(0, BARS);
  const rest = items.slice(BARS).reduce((n, i) => n + i.count, 0);
  return (
    <ul className="outcome-bars" aria-label={label}>
      {shown.map((i) => (
        <li key={i.name} title={`${i.name}: ${fmt(i.count)}`}>
          <span className="truncate">{i.name}</span>
          <span className="n">{fmt(i.count)}</span>
          <span className="outcome-bar" style={{ width: `${(i.count / max) * 100}%` }} />
        </li>
      ))}
      {rest > 0 && (
        <li className="muted">
          <span className="truncate">{items.length - BARS} more</span>
          <span className="n">{fmt(rest)}</span>
        </li>
      )}
    </ul>
  );
}

/** The groups one level under the glTF scene's sections, where elements are placed. */
const topGroups = (tree: TreeNode[]) =>
  tree.flatMap((n) => (n.kind === "section" && n.children.length ? n.children : [n])).map((n) => ({ name: n.name, count: n.count }));

/**
 * What a conversion with the current mapping will produce: how many elements go in
 * and how many are skipped (and why), where they go, and any problems with the mapping.
 */
export default function OutcomePane({ format, fileName, preview, loading, error }: {
  format: OutputFormat;
  fileName: string;
  preview: Preview | null;
  loading: boolean;
  error: string;
}) {
  const ifc = format === "ifc";
  const output = `${fileName.replace(/\.[^.]+$/, "")}.${ifc ? "ifc" : "glb"}`;
  const s = preview?.summary;
  const skipped = s ? s.elementsTotal - s.elementsIncluded : 0;
  const reasons = s ? Object.entries(s.excludedBy).sort((a, b) => b[1] - a[1]) : [];
  const classes = (preview?.outcome ?? []).map((t) => ({ name: t.to, count: t.count }));
  return (
    <section className="outcome" aria-label="Expected outcome" aria-busy={loading}>
      <div className="pane-head">
        <strong className="grow">Outcome</strong>
        {loading && <span className="spinner" role="status" aria-label="Updating outcome" />}
      </div>
      <div className="pane-content outcome-body">
        <p className="outcome-file truncate" title={output}>{output}</p>
        {error && <p className="issues">{error}</p>}
        {s && (
          <>
            <dl className="outcome-totals">
              <div>
                <dt>Elements</dt>
                <dd>
                  {fmt(s.elementsIncluded)} <span className="muted">of {fmt(s.elementsTotal)}</span>
                </dd>
              </div>
              {s.roomsTotal > 0 && (
                <div>
                  <dt>{ifc ? "Spaces" : "Rooms"}</dt>
                  <dd>
                    {fmt(s.roomsIncluded)} <span className="muted">of {fmt(s.roomsTotal)}</span>
                  </dd>
                </div>
              )}
              {ifc ? (
                <div>
                  <dt>IFC classes</dt>
                  <dd>{fmt(classes.length)}</dd>
                </div>
              ) : (
                <div>
                  <dt>Groups</dt>
                  <dd>{fmt(s.groups)}</dd>
                </div>
              )}
              <div>
                <dt>Faces</dt>
                <dd>{fmt(s.facesIncluded)}</dd>
              </div>
            </dl>
            {skipped > 0 && (
              <details className="outcome-skipped">
                <summary>
                  {fmt(skipped)} skipped
                </summary>
                <ul>
                  {reasons.map(([reason, n]) => (
                    <li key={reason}>
                      <span className="truncate">{reason}</span>
                      <span className="n">{fmt(n)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <h3>{ifc ? "By IFC class" : "Top-level nodes"}</h3>
            <Bars items={ifc ? classes : topGroups(preview.tree)} label={ifc ? "Elements by IFC class" : "Elements by top-level node"} />
            {preview.issues.length > 0 && (
              <>
                <h3>Issues</h3>
                <ul className="issues">
                  {preview.issues.map((i) => (
                    <li key={`${i.path}:${i.message}`}>
                      <code>{i.path}</code> {i.message}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
