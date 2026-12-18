"use client";
import { useState, type DragEvent } from "react";
import { openScene } from "@/lib/scene/load.js";
import type { SceneDocumentData } from "../SceneDocument";
import { Alert, Empty, Header, Icon, message } from "./Common";
import { Scene, SceneDocument } from "./Inspector";

const ACCEPT = ".glb,.gltf,.json";

/** Open an exported GLB, self-contained glTF or drawing JSON in the browser, or the model at `url`. */
export default function Viewer({ url }: { url?: string }) {
  const [doc, setDoc] = useState<SceneDocumentData | null>(null);
  const [error, setError] = useState("");
  const [opening, setOpening] = useState(false);
  async function open(file?: File) {
    if (!file) return;
    setOpening(true);
    try {
      setDoc(await openScene(file));
      setError("");
    } catch (e) {
      setError(message(e));
    } finally {
      setOpening(false);
    }
  }
  const drop = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    if (e.type === "drop") void open(e.dataTransfer.files[0]);
  };
  const picker = (label: string, primary = false) => (
    <label className={`btn file-button${primary ? " btn-primary btn-lg" : ""}`} aria-busy={opening}>
      {opening ? <span className="spinner" aria-hidden /> : <Icon name="upload" />}
      {label}
      <input type="file" accept={ACCEPT} aria-label="Local model file" onChange={(e) => void open(e.target.files?.[0])} />
    </label>
  );
  return (
    <div className="page app" onDragOver={drop} onDrop={drop}>
      <Header title="Viewer" actions={(doc || url) && picker("Open")} />
      {error && <Alert message={error} />}
      {doc ? (
        <SceneDocument key={doc.id} document={doc} />
      ) : url ? (
        <Scene url={url} name="model.glb" />
      ) : (
        <Empty>{picker("Open model", true)}</Empty>
      )}
    </div>
  );
}
