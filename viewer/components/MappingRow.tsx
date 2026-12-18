import type { ReactNode } from "react";

/** Keep a source and its destination in the same editable mapping row. */
export default function MappingRow({ label, from, to }: { label: string; from: ReactNode; to: ReactNode }) {
  return <div className="mapping-pair" role="group" aria-label={label}>
    <div className="mapping-pair-source" data-mapping-side="from">{from}</div>
    <span className="mapping-pair-arrow" aria-hidden="true">→</span>
    <div className="mapping-pair-target" data-mapping-side="to">{to}</div>
  </div>;
}
