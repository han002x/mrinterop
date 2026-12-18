"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { MappedRow, Preview, TreeNode } from "@/lib/types";

// The server's sections and groups, with each exported element and room
// attached as a leaf from its row's target path.

interface Item {
  key: string;
  name: string;
  kind: TreeNode["kind"] | MappedRow["kind"];
  count: number;
  id?: number;
  children: Item[];
}

const SEP = "\u0000";

function buildTree(preview: Preview): Item[] {
  const index = new Map<string, Item>();
  const conv = (n: TreeNode, parent: string): Item => {
    const key = parent ? parent + SEP + n.name : n.name;
    const item: Item = { key, name: n.name, kind: n.kind, count: n.count, children: [] };
    index.set(key, item);
    item.children = n.children.map((c) => conv(c, key));
    return item;
  };
  const roots = preview.tree.map((n) => conv(n, ""));
  for (const r of preview.rows) {
    const parent = r.included && r.targetPath.length ? index.get(r.targetPath.join(SEP)) : undefined;
    parent?.children.push({ key: `${parent.key}${SEP}#${r.id}`, name: r.nodeName, kind: r.kind, count: 0, id: r.id, children: [] });
  }
  for (const item of index.values()) {
    if (item.children.some((c) => c.id != null)) item.children.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }
  return roots;
}

export default function Tree({ preview, selected, onSelect }: { preview: Preview; selected: MappedRow | null; onSelect: (id: number) => void }) {
  const tree = useMemo(() => buildTree(preview), [preview]);
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  // The selected element's ancestors open, so the selection is always visible.
  const path = useMemo(() => {
    const keys = new Set<string>();
    if (selected?.included) selected.targetPath.forEach((_, i) => keys.add(selected.targetPath.slice(0, i + 1).join(SEP)));
    return keys;
  }, [selected]);
  const isOpen = (it: Item, depth: number) => toggled.get(it.key) ?? (depth < 2 || path.has(it.key));
  const toggle = (it: Item, depth: number) => setToggled((m) => new Map(m).set(it.key, !isOpen(it, depth)));

  return (
    <ul className="tree" aria-label="Scene graph">
      {tree.map((it) => (
        <TreeItem key={it.key} item={it} depth={0} isOpen={isOpen} toggle={toggle} selected={selected?.id ?? null} onSelect={onSelect} />
      ))}
    </ul>
  );
}

function TreeItem({
  item,
  depth,
  isOpen,
  toggle,
  selected,
  onSelect,
}: {
  item: Item;
  depth: number;
  isOpen: (it: Item, depth: number) => boolean;
  toggle: (it: Item, depth: number) => void;
  selected: number | null;
  onSelect: (id: number) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const leaf = item.id != null;
  const isSel = leaf && item.id === selected;
  const open = !leaf && item.children.length > 0 && isOpen(item, depth);
  useEffect(() => {
    if (isSel) ref.current?.scrollIntoView({ block: "nearest" });
  }, [isSel]);

  return (
    <li>
      <button
        ref={ref}
        className="node"
        data-kind={item.kind}
        aria-current={isSel || undefined}
        aria-expanded={!leaf && item.children.length ? open : undefined}
        onClick={() => (leaf ? onSelect(item.id!) : item.children.length && toggle(item, depth))}
      >
        <span className="caret">{leaf || !item.children.length ? "" : open ? "▾" : "▸"}</span>
        <span className="name">{item.name}</span>
        {item.kind === "group" && !item.name.endsWith(`(${item.count})`) && <span className="n">{item.count}</span>}
      </button>
      {open && (
        <ul>
          {item.children.map((c) => (
            <TreeItem key={c.key} item={c} depth={depth + 1} isOpen={isOpen} toggle={toggle} selected={selected} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}
