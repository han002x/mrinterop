"use client";
import { useEffect, useRef } from "react";
import { mountScene } from "@/lib/scene/engine.js";
import { sceneMarkup } from "@/lib/scene/markup.js";
import type { openScene } from "@/lib/scene/load.js";
export type SceneDocumentData = Awaited<ReturnType<typeof openScene>>;
export default function SceneDocument({ document }: { document: SceneDocumentData }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    element.innerHTML = sceneMarkup;
    const dispose = mountScene(element, document);
    return () => { dispose(); element.replaceChildren(); };
  }, [document]);
  return <div className="scene-host" ref={host} />;
}
