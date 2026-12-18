/** A node's group path, root first, with an optional leaf. */
export default function Path({ parts, leaf }: { parts: string[]; leaf?: string }) {
  return (
    <div className="path">
      {parts.map((p, i) => (
        <span key={i}>
          {p}
          <span className="sep">›</span>
        </span>
      ))}
      {leaf && <strong>{leaf}</strong>}
    </div>
  );
}
