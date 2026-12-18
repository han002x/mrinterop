"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { bindViewerBackground } from "@/lib/scene/background.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

interface Props {
  nodeIds?: Map<number, number>;
  url: string;
  selected: number | null;
  onPick: (id: number | null) => void;
  /** Shown over the canvas for the selection. */
  label: string | null;
}

interface Ctx {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  model: THREE.Object3D | null;
  byId: Map<number, THREE.Object3D>;
  objectIds: Map<THREE.Object3D, number>;
  saved: Map<
    THREE.Mesh | THREE.Line | THREE.Points,
    THREE.Material | THREE.Material[]
  >;
  render: () => void;
}

const ELEMENT_ID = "rvt:elementId";

/** Drawable geometry of `o`, skipping the converter's origin marker. */
function meshes(o: THREE.Object3D): (THREE.Mesh | THREE.Line | THREE.Points)[] {
  const out: (THREE.Mesh | THREE.Line | THREE.Points)[] = [];
  o.traverse((c) => {
    if (
      (c instanceof THREE.Mesh ||
        c instanceof THREE.Line ||
        c instanceof THREE.Points) &&
      !c.name.startsWith("origin-marker")
    )
      out.push(c);
  });
  return out;
}

function disposeModel(model: THREE.Object3D) {
  const materials = new Set<THREE.Material>();
  for (const object of meshes(model)) {
    object.geometry.dispose();
    for (const material of Array.isArray(object.material)
      ? object.material
      : [object.material])
      materials.add(material);
  }
  materials.forEach((material) => material.dispose());
}

function boxOf(o: THREE.Object3D): THREE.Box3 {
  const box = new THREE.Box3();
  for (const m of meshes(o)) box.expandByObject(m);
  return box;
}

function frame(ctx: Ctx, o: THREE.Object3D, tight = false) {
  const box = boxOf(o);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const dist =
    (maxDim / (2 * Math.tan((Math.PI * ctx.camera.fov) / 360))) *
    (tight ? 2.2 : 1.5);
  const dir = tight
    ? ctx.camera.position.clone().sub(ctx.controls.target).normalize()
    : new THREE.Vector3(1, 0.6, 1).normalize();
  ctx.camera.position.copy(center).addScaledVector(dir, dist);
  ctx.camera.near = Math.max(dist / 200, 0.01);
  ctx.camera.far = dist * 200;
  ctx.camera.updateProjectionMatrix();
  ctx.controls.target.copy(center);
  ctx.controls.update();
}

/** Swap the selected element's materials for a highlight; restore the last. */
function highlight(ctx: Ctx, selected: number | null) {
  for (const [m, mat] of ctx.saved) {
    const highlights = Array.isArray(m.material) ? m.material : [m.material];
    highlights.forEach((material) => material.dispose());
    m.material = mat;
  }
  ctx.saved.clear();
  const o = selected != null ? ctx.byId.get(selected) : undefined;
  for (const m of o ? meshes(o) : []) {
    ctx.saved.set(m, m.material);
    const hl = (
      Array.isArray(m.material) ? m.material[0] : m.material
    ).clone() as THREE.MeshStandardMaterial;
    hl.color.set(0x2c4d78);
    hl.emissive?.set(0x1d3a63);
    hl.emissiveIntensity = 0.6;
    hl.transparent = false;
    hl.opacity = 1;
    m.material = hl;
  }
  ctx.render();
}

/** One viewer per GLB URL (the parent keys it by URL). */
export default function GlbViewer({
  url,
  selected,
  onPick,
  label,
  nodeIds,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const ctxRef = useRef<Ctx | null>(null);
  const pickRef = useRef(onPick);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState("");
  const [ids, setIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    pickRef.current = onPick;
  }, [onPick]);

  // Renderer, camera, controls, lights.
  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(
      getComputedStyle(el).getPropertyValue("--viewer-bg").trim() || "#efefed",
    );
    scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.0);
    key.position.set(5, 10, 7.5);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xaac4ff, 0.6);
    fill.position.set(-6, 3, -4);
    scene.add(fill);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
    camera.position.set(30, 20, 30);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    const render = () => renderer.render(scene, camera);
    controls.addEventListener("change", render);
    const ctx: Ctx = {
      renderer,
      scene,
      camera,
      controls,
      model: null,
      byId: new Map(),
      objectIds: new Map(),
      saved: new Map(),
      render,
    };
    ctxRef.current = ctx;
    const unbindBackground = bindViewerBackground(
      el,
      scene,
      THREE.Color,
      render,
    );

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // Click (not drag) picks the nearest object.
    const ray = new THREE.Raycaster();
    ray.params.Line.threshold = 0.1;
    ray.params.Points.threshold = 0.1;
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (
        !down ||
        Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 ||
        !ctx.model
      )
        return;
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(
        new THREE.Vector2(
          ((e.clientX - r.left) / r.width) * 2 - 1,
          -((e.clientY - r.top) / r.height) * 2 + 1,
        ),
        camera,
      );
      const hit = ray
        .intersectObjects(meshes(ctx.model), false)
        .find((h) => h.object.visible);
      let o: THREE.Object3D | null = hit?.object ?? null;
      while (o && !ctx.objectIds.has(o)) o = o.parent;
      pickRef.current(o ? (ctx.objectIds.get(o) ?? null) : null);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);

    return () => {
      unbindBackground();
      ro.disconnect();
      if (ctx.model) { highlight(ctx, null); disposeModel(ctx.model); }
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      ctxRef.current = null;
    };
  }, []);

  // Load (and replace) the model.
  useEffect(() => {
    const ctx = ctxRef.current!;
    let live = true;
    const decoder = new DRACOLoader().setDecoderPath("/draco/");
    new GLTFLoader()
      .setDRACOLoader(decoder)
      .loadAsync(url)
      .then((gltf) => {
        if (!live) {
          disposeModel(gltf.scene);
          return;
        }
        if (ctx.model) {
          ctx.scene.remove(ctx.model);
          ctx.model.traverse((o) => {
            const m = o as THREE.Mesh;
            m.geometry?.dispose();
          });
        }
        ctx.saved.clear();
        ctx.byId.clear();
        ctx.objectIds.clear();
        const model = gltf.scene;
        model.traverse((o) => {
          const index = gltf.parser.associations.get(o)?.nodes;
          const id = nodeIds
            ? index == null
              ? undefined
              : nodeIds.get(index)
            : o.userData[ELEMENT_ID];
          // The first node carrying an id with geometry under it is the element.
          if (id != null && !ctx.byId.has(Number(id)) && meshes(o).length) {
            ctx.byId.set(Number(id), o);
            ctx.objectIds.set(o, Number(id));
          }
          if (o.name.startsWith("origin-marker")) o.visible = false;
        });
        ctx.model = model;
        ctx.scene.add(model);
        frame(ctx, model);
        ctx.render();
        setIds(new Set(ctx.byId.keys()));
        setState("ready");
      })
      .catch((e) => {
        if (!live) return;
        setErr(String(e?.message ?? e));
        setState("error");
      });
    return () => {
      live = false;
      decoder.dispose();
    };
  }, [url, nodeIds]);

  // Highlight the selection.
  useEffect(() => {
    const ctx = ctxRef.current;
    if (ctx && state === "ready") highlight(ctx, selected);
  }, [selected, state]);

  const frameSelection = () => {
    const ctx = ctxRef.current;
    const o = ctx && selected != null ? ctx.byId.get(selected) : undefined;
    if (ctx && o) {
      frame(ctx, o, true);
      ctx.render();
    }
  };
  const frameAll = () => {
    const ctx = ctxRef.current;
    if (ctx?.model) {
      frame(ctx, ctx.model);
      ctx.render();
    }
  };
  const inGlb = selected != null && ids.has(selected);

  return (
    <div className="viewer" ref={host}>
      {state === "loading" && (
        <div className="center">
          <span className="spinner" aria-hidden />
        </div>
      )}
      {state === "error" && (
        <div className="center">Could not load the GLB: {err}</div>
      )}
      {state === "ready" && (
        <div className="overlay">
          {label && <span className="caption">{label}</span>}
          {inGlb && (
            <button className="btn btn-sm" onClick={frameSelection}>
              Frame
            </button>
          )}
          <button className="btn btn-sm" onClick={frameAll}>
            Fit all
          </button>
        </div>
      )}
    </div>
  );
}
