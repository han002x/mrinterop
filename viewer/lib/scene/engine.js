// @ts-check
import * as THREE from 'three';
import { bindViewerBackground } from './background.js';
import { bindPanes } from '../panes.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { hiddenByView, isKept, orthographicFraming, parseTriple, perspectiveFraming, viewClipping, viewHiding } from './revitView.js';

export function mountScene(root, documentScene) {
let animation;
let toastTimer;
function showToast(message) { toastEl.textContent = message; toastEl.classList.remove("hidden"); clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.add("hidden"), 5000); }
const listeners = new AbortController();
const listen = (target, type, listener) => target.addEventListener(type, listener, {signal: listeners.signal});
// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------
const canvas = root.querySelector('#viewport');
const leftPanel = root.querySelector('#left-panel');
const rightPanel = root.querySelector('#right-panel');
const appEl = root.querySelector('#app');
const modelNameEl = root.querySelector('#model-name');
const sceneStatsEl = root.querySelector('#scene-stats');
const meshListEl = root.querySelector('#mesh-list');
const meshCountEl = root.querySelector('#mesh-count');
const geometryDetailEl = root.querySelector('#geometry-detail');
const selectionEmptyEl = root.querySelector('#selection-empty');
const nodeExtrasPanel = root.querySelector('#node-extras-panel');
const nodeExtrasEl = root.querySelector('#node-extras');
const nodeExtrasCountEl = root.querySelector('#node-extras-count');
const docMetaEl = root.querySelector('#doc-meta');
const docNodesListEl = root.querySelector('#doc-nodes-list');
const docNodesCountEl = root.querySelector('#doc-nodes-count');
const metaSearchEl = root.querySelector('#meta-search');
const toastEl = root.querySelector('#toast');
const paramsPanel = root.querySelector('#params-panel');
const paramsListEl = root.querySelector('#params-list');
const paramsCountEl = root.querySelector('#params-count');
const paramsSearchEl = root.querySelector('#params-search');
const tabsEl = root.querySelector('#tabs');
const phaseRowEl = root.querySelector('#phase-row');
const phaseSelectEl = root.querySelector('#phase-select');
const linesRowEl = root.querySelector('#lines-row');
const linesToggleEl = root.querySelector('#lines-toggle');
const linesCountEl = root.querySelector('#lines-count');
const relationsPanel = root.querySelector('#relations-panel');
const relationsCountEl = root.querySelector('#relations-count');
const relationsOutEl = root.querySelector('#relations-out');
const relationsInEl = root.querySelector('#relations-in');
const selNavEl = root.querySelector('#sel-nav');
const selBackBtn = root.querySelector('#sel-back');
const selTitleEl = root.querySelector('#sel-title');
const showAllBtn = root.querySelector('#show-all');
const selHideBtn = root.querySelector('#sel-hide');
const viewsPanel = root.querySelector('#views-panel');
const viewsListEl = root.querySelector('#views-list');
const viewsCountEl = root.querySelector('#views-count');
const linksPanel = root.querySelector('#links-panel');
const linksListEl = root.querySelector('#links-list');
const linksCountEl = root.querySelector('#links-count');

// ---------------------------------------------------------------------------
// Three.js setup
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.localClippingEnabled = true; // a stepped section's further front

const scene = new THREE.Scene();
const unbindBackground = bindViewerBackground(root, scene, THREE.Color);

const perspCamera = new THREE.PerspectiveCamera(50, 1, 0.01, 10000);
perspCamera.position.set(3, 2, 4);
// Orthographic Revit views (plans, sections, elevations, orthographic 3D).
const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1000);
/** @type {THREE.PerspectiveCamera | THREE.OrthographicCamera} */
let camera = perspCamera;

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;

function switchCamera(c) {
  camera = c;
  controls.object = c;
}

// While showing a Revit view, the scene is seen as the view shows it: its
// camera and exact framing (a perspective view's off-centre crop, an
// orthographic view's crop with a true orthographic camera), its clip
// planes and section box, and its hidden elements and categories. Panning
// and zooming keep the view; the first orbit returns to free navigation.
const DEFAULT_FOV = 50;
/**
 * @type {null | { near: number, far: number, fov: number, frame: () => void,
 *   hiding: ReturnType<typeof viewHiding>, clipping: ReturnType<typeof viewClipping> }}
 */
let viewMode = null;
// OrbitControls states that rotate (mouse, one finger, two-finger rotate);
// `state` is public at run time but missing from the type definitions.
const ROTATE_STATES = new Set([0, 3, 6]);
const lastPointer = { x: 0, y: 0 };
let rotateDrag = null; // where an orbit drag started, in client pixels
// Capture phase: runs before OrbitControls' own pointerdown, which emits 'start'.
canvas.addEventListener('pointerdown', (e) => { lastPointer.x = e.clientX; lastPointer.y = e.clientY; }, { capture: true, signal: listeners.signal });
controls.addEventListener('start', () => {
  rotateDrag = ROTATE_STATES.has(/** @type {any} */ (controls).state) ? { ...lastPointer } : null;
});
controls.addEventListener('end', () => { rotateDrag = null; });
// Leave on the drag's first few pixels, not on a click (which picks): looking
// straight down a plan, a sideways orbit would otherwise change nothing.
listen(canvas, 'pointermove', (e) => {
  if (viewMode && rotateDrag && Math.hypot(e.clientX - rotateDrag.x, e.clientY - rotateDrag.y) > 3) leaveViewMode();
});

/** Clip every model material by `planes` (their intersection), or stop. */
function setLocalClipping(planes) {
  const mats = new Set([highlightMaterial, highlightLineMaterial, highlightPointMaterial]);
  for (const m of originalMaterials.values()) (Array.isArray(m) ? m : [m]).forEach((x) => x && mats.add(x));
  currentModel?.traverse((o) => {
    if (!o.material) return;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach((x) => x && mats.add(x));
  });
  for (const m of mats) {
    m.clippingPlanes = planes;
    m.clipIntersection = !!planes;
    m.needsUpdate = true;
  }
}

// Drop the inertia an earlier drag left in the controls; otherwise it keeps
// turning a camera that was just placed.
function stopInertia() {
  controls.enableDamping = false;
  controls.update();
  controls.enableDamping = true;
}

function leaveViewMode() {
  if (!viewMode) return;
  const vm = viewMode;
  viewMode = null;
  renderer.clippingPlanes = [];
  if (vm.clipping.local) setLocalClipping(null);
  grid.visible = true;
  if (camera === orthoCamera) {
    // Carry on in perspective from the same direction and visible extent.
    const dir = orthoCamera.getWorldDirection(new THREE.Vector3());
    const halfH = orthoCamera.top / orthoCamera.zoom;
    const dist = halfH / Math.tan((DEFAULT_FOV * Math.PI) / 360);
    perspCamera.fov = DEFAULT_FOV;
    perspCamera.position.copy(controls.target).addScaledVector(dir, -dist);
    perspCamera.near = Math.max(dist / 100, 0.01);
    perspCamera.far = Math.max(dist * 100, vm.far);
    switchCamera(perspCamera);
  } else {
    perspCamera.clearViewOffset();
    perspCamera.fov = vm.fov;
    perspCamera.near = vm.near;
    perspCamera.far = vm.far;
  }
  perspCamera.aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
  perspCamera.up.set(0, 1, 0);
  perspCamera.updateProjectionMatrix();
  for (const li of viewsListEl.querySelectorAll('li.item.selected')) li.classList.remove('selected');
  applyVisibility();
}

// Lighting: hemisphere + key/fill directional + soft ambient fill.
scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.1));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
keyLight.position.set(5, 10, 7.5);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0xaac4ff, 0.6);
fillLight.position.set(-6, 3, -4);
scene.add(fillLight);

// Reference grid.
const grid = new THREE.GridHelper(20, 20, 0x3a4060, 0x262a3a);
grid.material.transparent = true;
grid.material.opacity = 0.5;
scene.add(grid);

// Holds the currently loaded model so we can swap it out.
let currentModel = null;
// The selected item: one element (all of its meshes) or a lone mesh.
let selectedItem = null;
// The selected element (drawn or not) and the trail of earlier selections.
let selectedEl = null;
const selectionHistory = [];
// Drawn items currently shown with the highlight material.
let highlighted = [];
// Every Revit element node by id, and who refers to each id.
const elementIndex = new Map(); // id → { id, name, cls, params, relations, layers, nonGraphic, item }
const incoming = new Map(); // id → [{ source, relation }]
let currentStats = null;
let currentAssetExtras = null;
const originalMaterials = new Map();
// Map from a mesh Object3D back to its selectable item, and item → list <li>.
const meshInfoByObject = new Map();
const listItemByObject = new Map();
let ensureObjectListed = null;
const highlightMaterial = new THREE.MeshStandardMaterial({
  color: 0x5b8cff,
  emissive: 0x1b2d5a,
  metalness: 0.1,
  roughness: 0.6,
});
const highlightLineMaterial = new THREE.LineBasicMaterial({ color: 0x5b8cff });
const highlightPointMaterial = new THREE.PointsMaterial({ color: 0x5b8cff, size: 3, sizeAttenuation: false });

// Picking.
const raycaster = new THREE.Raycaster();
raycaster.params.Line.threshold = 0.1; // metres: how near a click must fall to pick a line
const pointer = new THREE.Vector2();
const pointerDown = new THREE.Vector2();

// ---------------------------------------------------------------------------
// Loader setup (with Draco support for compressed meshes)
// ---------------------------------------------------------------------------
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('/draco/');


// ---------------------------------------------------------------------------
// Resize handling
// ---------------------------------------------------------------------------
const drawSize = new THREE.Vector2();
function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  renderer.getSize(drawSize);
  if (drawSize.x !== w || drawSize.y !== h) {
    renderer.setSize(w, h, false);
    perspCamera.aspect = w / h;
    perspCamera.updateProjectionMatrix();
    viewMode?.frame();
  }
}
listen(window, 'resize', resize);

// ---------------------------------------------------------------------------
// Render loop
// ---------------------------------------------------------------------------
function animate() {
  animation = requestAnimationFrame(animate);
  resize();
  controls.update();
  renderer.render(scene, camera);
}
animate();

// ---------------------------------------------------------------------------
// File loading
// ---------------------------------------------------------------------------
function clearCurrentModel() {
  ensureObjectListed = null;
  if (!currentModel) return;
  clearSelection(); // restore original materials before disposing them
  scene.remove(currentModel);
  currentModel.traverse((obj) => {
    if (obj.isMesh || isLines(obj) || obj.isPoints) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => m?.dispose());
    }
  });
  currentModel = null;
  leaveViewMode();
  perspCamera.fov = DEFAULT_FOV;
  perspCamera.updateProjectionMatrix();
  selectedItem = null;
  currentStats = null;
  currentAssetExtras = null;
  originalMaterials.clear();
  meshInfoByObject.clear();
  listItemByObject.clear();
  meshListEl.replaceChildren();
  elementIndex.clear();
  incoming.clear();
  selectionHistory.length = 0;
}

function onModelLoaded(gltf, fileName) {
  clearCurrentModel();
  currentModel = gltf.scene;
  scene.add(currentModel);

  currentAssetExtras = gltf.parser?.json?.asset?.extras ?? {};
  const stats = computeStats(currentModel);
  currentStats = stats;
  indexElements(gltf, stats);
  styleRooms(stats);
  renderSidebar(fileName, stats);
  renderObjectLists(currentModel);
  frameObject(currentModel);
  renderDocumentTab(gltf);

  leftPanel.classList.remove('hidden');
  rightPanel.classList.remove('hidden');
  canvas.classList.add('pickable');
  activateTab('model');
}

// RVT framing excludes optional contours. DWG wireframes include line geometry.
function meshBox(object) {
  const box = new THREE.Box3();
  const includeLines = isDwgModel() || !object.getObjectByProperty('isMesh', true);
  object.updateWorldMatrix(true, true);
  object.traverse((o) => {
    if (o.isMesh || o.isPoints || (includeLines && isLines(o))) box.expandByObject(o, false);
  });
  return box;
}

// Fit the camera to the bounding box of the loaded object.
function frameObject(object) {
  leaveViewMode();
  stopInertia();
  const box = meshBox(object);
  if (box.isEmpty()) return;

  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const fitDist = maxDim / (2 * Math.tan((Math.PI * perspCamera.fov) / 360));
  const dist = fitDist * 1.6;

  const dir = new THREE.Vector3(1, 0.6, 1).normalize();
  perspCamera.position.copy(center).addScaledVector(dir, dist);
  perspCamera.near = dist / 100;
  perspCamera.far = dist * 100;
  perspCamera.updateProjectionMatrix();

  controls.target.copy(center);
  controls.update();

  // Rescale grid roughly to model footprint.
  const gridSpan = Math.ceil(maxDim * 1.5);
  grid.scale.setScalar(gridSpan / 20 || 1);
  grid.position.set(center.x, box.min.y, center.z);
}

// ---------------------------------------------------------------------------
// Views and linked files
// ---------------------------------------------------------------------------

// The converter's "Views" tree (project-browser groups of view nodes; a
// spatial view's node is a glTF camera) and "Linked files" tree (link types
// with a placed node per instance).
function renderObjectLists(root) {
  const find = (kind) => {
    let hit = null;
    root.traverse((o) => { if (!hit && o.userData?.['rvt:kind'] === kind) hit = o; });
    return hit;
  };
  const views = find('views');
  const links = find('links');
  const item = (label, title, extra, onClick) => {
    const li = document.createElement('li');
    li.className = 'item';
    const name = document.createElement('span');
    name.textContent = label;
    name.title = title;
    name.style.overflow = 'hidden';
    name.style.textOverflow = 'ellipsis';
    name.style.whiteSpace = 'nowrap';
    li.append(name);
    if (extra) li.append(extra);
    li.addEventListener('click', () => onClick(li));
    return li;
  };
  const tag = (cls, text) => {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = text;
    return s;
  };
  const group = (list, name, count) => {
    const li = document.createElement('li');
    li.className = 'group';
    const head = document.createElement('div');
    head.className = 'group-head';
    head.innerHTML = '<span class="caret">▸</span><span class="group-name"></span><span class="count"></span>';
    head.querySelector('.group-name').textContent = name;
    head.querySelector('.count').textContent = String(count);
    const ul = document.createElement('ul');
    ul.className = 'group-items';
    ul.hidden = true;
    head.addEventListener('click', () => {
      ul.hidden = !ul.hidden;
      head.querySelector('.caret').textContent = ul.hidden ? '▸' : '▾';
    });
    li.append(head, ul);
    list.appendChild(li);
    return ul;
  };

  viewsListEl.innerHTML = '';
  let nViews = 0;
  for (const g of views?.children ?? []) {
    const ul = group(viewsListEl, displayName(g, 'Views').replace(/ \(\d+\)$/, ''), g.children.length);
    for (const v of g.children) {
      nViews++;
      const id = v.userData['rvt:elementId'];
      const cam = v.isCamera ? v : null;
      const extra = cam ? tag('cam', cam.isPerspectiveCamera ? '◉ camera' : '▭ camera') : null;
      ul.appendChild(item(displayName(v, `View ${id}`), v.userData['rvt:viewKind'] || '', extra, (li) => {
        selectElement(id);
        if (cam) {
          goToView(cam);
          for (const x of viewsListEl.querySelectorAll('li.item.selected')) x.classList.remove('selected');
          li.classList.add('selected');
        }
      }));
    }
  }
  viewsCountEl.textContent = String(nViews);
  viewsPanel.hidden = nViews === 0;

  linksListEl.innerHTML = '';
  let nLinks = 0;
  for (const t of links?.children ?? []) {
    nLinks++;
    const state = t.userData['rvt:linkLoadState'];
    const kind = [t.userData['rvt:linkKind'], state].filter(Boolean).join(' · ');
    const tid = t.userData['rvt:elementId'];
    linksListEl.appendChild(item(displayName(t, `Link ${tid}`), t.userData['rvt:linkPath'] || '', tag('kind', kind), () => selectElement(tid)));
    for (const i of t.children) {
      const iid = i.userData['rvt:elementId'];
      const li = item(`↳ ${displayName(i, `Placement ${iid}`)}`, '', tag('kind', 'placement'), () => selectElement(iid));
      li.style.marginLeft = '14px';
      linksListEl.appendChild(li);
    }
  }
  linksCountEl.textContent = String(nLinks);
  linksPanel.hidden = nLinks === 0;
}

// Look through a view's camera (a glTF camera node placed by the converter)
// and show the scene as the view does (see `viewMode`).
function goToView(vc) {
  leaveViewMode();
  stopInertia();
  vc.updateWorldMatrix(true, false);
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  vc.matrixWorld.decompose(pos, quat, new THREE.Vector3());
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(quat);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat);
  const ud = vc.userData ?? {};
  const aspect = () => canvas.clientWidth / Math.max(canvas.clientHeight, 1);
  const saved = { near: perspCamera.near, far: perspCamera.far, fov: vc.isPerspectiveCamera ? vc.fov : perspCamera.fov };
  // Orbit about a point on the view axis: as deep as the view's saved
  // target, else the model's centre, else halfway through an orthographic
  // view's depth.
  const target = parseTriple(ud['rvt:target']);
  const box = meshBox(currentModel);
  let depth = target
    ? new THREE.Vector3(...target).sub(pos).dot(dir)
    : box.isEmpty() ? 10 : box.getCenter(new THREE.Vector3()).sub(pos).dot(dir);
  if (!(depth > 0)) depth = 10;
  let frame;
  if (vc.isPerspectiveCamera) {
    switchCamera(perspCamera);
    perspCamera.near = Math.max(vc.near, 0.01);
    perspCamera.far = Number.isFinite(vc.far) && vc.far < 1e5 ? vc.far : saved.far;
    frame = () => {
      const f = perspectiveFraming(ud['rvt:frustum'], vc.fov, vc.aspect, aspect());
      perspCamera.fov = f.fov;
      perspCamera.aspect = f.aspect;
      const [fw, fh, x, y, w, h] = f.offset;
      perspCamera.setViewOffset(fw, fh, x, y, w, h);
      perspCamera.updateProjectionMatrix();
    };
  } else {
    switchCamera(orthoCamera);
    orthoCamera.near = vc.near;
    orthoCamera.far = vc.far;
    orthoCamera.zoom = 1;
    if (!target) depth = (vc.near + vc.far) / 2;
    depth = Math.min(Math.max(depth, vc.near), vc.far);
    frame = () => {
      Object.assign(orthoCamera, orthographicFraming(vc.right, vc.top, aspect()));
      orthoCamera.updateProjectionMatrix();
    };
  }
  camera.position.copy(pos);
  camera.quaternion.copy(quat);
  camera.up.copy(up);
  camera.updateMatrixWorld();
  const clipping = viewClipping(ud);
  viewMode = { ...saved, frame, hiding: viewHiding(ud), clipping };
  frame();
  renderer.clippingPlanes = clipping.global.map((p) => new THREE.Plane(new THREE.Vector3(...p.normal), p.constant));
  if (clipping.local) setLocalClipping(clipping.local.map((p) => new THREE.Plane(new THREE.Vector3(...p.normal), p.constant)));
  grid.visible = false;
  applyVisibility();
  controls.target.copy(pos).addScaledVector(dir, Math.max(depth, 1e-3));
  controls.update();

  const hidden = currentStats ? currentStats.items.filter((i) => hiddenByView(viewMode.hiding, i.extras, i.isRoom)).length : 0;
  const notes = [
    clipping.global.length || clipping.local ? `${clipping.global.length + (clipping.local ? 1 : 0)} clip planes` : '',
    ud['rvt:sectionBox'] ? 'section box' : '',
    hidden ? `${fmt(hidden)} elements hidden` : '',
    clipping.approximate ? 'stepped section shown at its nearest front' : '',
  ].filter(Boolean);
  if (notes.length) showToast(`${displayName(vc, 'View')}: ${notes.join(' · ')}`);
}

// ---------------------------------------------------------------------------
// Metadata extraction
// ---------------------------------------------------------------------------

// GLTFLoader copies each node's glTF `extras` object onto `object.userData`.
// Metadata is sometimes attached to a parent/group node rather than the mesh
// itself, so walk up the ancestry and merge, nearest node winning on conflict.
function collectExtras(obj) {
  const merged = {};
  const chain = [];
  let cur = obj;
  while (cur) {
    chain.push(cur);
    cur = cur.parent;
  }
  // Apply from the outermost ancestor inward so nearer nodes override.
  for (let i = chain.length - 1; i >= 0; i--) {
    const ud = chain[i].userData;
    if (ud && typeof ud === 'object') {
      for (const [k, v] of Object.entries(ud)) {
        merged[k] = v;
      }
    }
  }
  return merged;
}

function appendPropertyValue(container, value) {
  if (value === null || typeof value !== 'object') {
    const text = document.createElement('span');
    text.textContent = value === '' ? '(empty)' : String(value);
    container.appendChild(text);
    return;
  }
  const entries = Object.entries(value);
  const details = document.createElement('details');
  details.className = 'structured-property';
  const summary = document.createElement('summary');
  summary.textContent = Array.isArray(value) ? `${entries.length} items` : `${entries.length} properties`;
  details.appendChild(summary);
  details.addEventListener('toggle', () => {
    if (!details.open || details.children.length > 1) return;
    const dl = document.createElement('dl');
    let offset = 0;
    const more = document.createElement('button');
    more.textContent = 'Show more';
    more.type = 'button';
    function batch() {
      const end = Math.min(offset + 100, entries.length);
      for (; offset < end; offset++) {
        const [key, child] = entries[offset];
        const dt = document.createElement('dt'); dt.textContent = key;
        const dd = document.createElement('dd'); appendPropertyValue(dd, child);
        dl.append(dt, dd);
      }
      more.hidden = offset >= entries.length;
    }
    more.addEventListener('click', batch);
    details.append(dl, more);
    batch();
  });
  container.appendChild(details);
}

function renderValueRows(container, rows) {
  container.replaceChildren();
  for (const [key, value] of rows) {
    const dt = document.createElement('dt'); dt.textContent = key;
    const dd = document.createElement('dd'); appendPropertyValue(dd, value);
    container.append(dt, dd);
  }
}

// An element's parameters: the `extras.parameters` record array of the
// nearest ancestor carrying one (the converter puts it on the element node).
function collectParameters(obj) {
  for (let cur = obj; cur; cur = cur.parent) {
    const p = cur.userData?.parameters;
    if (Array.isArray(p) && p.length) return p;
    let sets = cur.userData?.property_sets;
    if (typeof sets === 'string') { try { sets = JSON.parse(sets); } catch { sets = null; } }
    if (sets && typeof sets === 'object' && Object.keys(sets).length) {
      return Object.entries(sets).flatMap(([group, values]) => Object.entries(values).map(([name, value]) => ({group, name, value, source: 'instance'})));
    }
  }
  return null;
}

// An element's layer build-up (`extras.layers` records), if any.
function collectLayers(obj) {
  const l = obj.userData?.layers;
  return Array.isArray(l) && l.length ? l : null;
}

// What a click selects: the nearest ancestor that is a Revit element (it
// carries parameters or an element id), else the mesh itself.
function selectionRoot(obj) {
  for (let cur = obj; cur; cur = cur.parent) {
    const ud = cur.userData;
    if (ud && (Array.isArray(ud.parameters) || ud['rvt:elementId'] !== undefined || ud['dwg:handle'] !== undefined)) return cur;
  }
  return obj;
}

function displayName(obj, fallback) {
  return obj.userData?.name || obj.name || fallback;
}

// Objects-list label: `{class}-{type}`, the type from `rvt:type` or else the
// element's Type parameter; elements without a type keep their node name.
function listLabel(obj, fallback) {
  const ud = obj.userData || {};
  const cls = ud['rvt:class'];
  const params = Array.isArray(ud.parameters) ? ud.parameters : [];
  const type = (ud['rvt:type'] || '').trim()
    || params.find((p) => p.name === 'Type' && String(p.value ?? '').trim())?.value.trim();
  return cls && type ? `${cls}-${type}` : fallback;
}

// The converter's bare curves (`rvt:geometry` = `lines` nodes), drawn as
// line segments.
function isLines(obj) {
  return obj.isLineSegments && !!obj.geometry;
}

function isDwgModel() {
  return currentAssetExtras?.['viewer.format'] === 'dwg'
    || currentAssetExtras?.['dwg:version'] !== undefined;
}

function trianglesForGeometry(geometry) {
  if (geometry.index) return geometry.index.count / 3;
  const pos = geometry.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

function computeStats(root) {
  const meshes = [];
  const materials = new Set();
  const textures = new Set();
  let totalTriangles = 0;
  let totalVertices = 0;
  let drawCalls = 0;

  root.updateWorldMatrix(true, true);

  root.traverse((obj) => {
    const lines = isLines(obj);
    const points = obj.isPoints && !!obj.geometry;
    if (!lines && !points && (!obj.isMesh || !obj.geometry)) return;

    const geometry = obj.geometry;
    const tris = lines || points ? 0 : trianglesForGeometry(geometry);
    const posAttr = geometry.getAttribute('position');
    const verts = posAttr ? posAttr.count : 0;

    totalTriangles += tris;
    totalVertices += verts;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    drawCalls += mats.length || 1;
    mats.forEach((m) => {
      if (!m) return;
      materials.add(m);
      for (const key in m) {
        const val = m[key];
        if (val && val.isTexture) textures.add(val);
      }
    });

    meshes.push({
      object: obj,
      name: obj.name || `mesh_${meshes.length}`,
      triangles: tris,
      vertices: verts,
      indexed: !!geometry.index,
      attributes: Object.keys(geometry.attributes),
      material: mats[0],
      groups: geometry.groups.length,
      isLines: lines,
      isPoints: points,
      // Node `extras` are surfaced by GLTFLoader on userData; collect ancestor
      // extras too, since metadata often lives on parent/group nodes.
      extras: collectExtras(obj),
    });
  });

  // Group meshes into selectable items: one per element, else one per mesh.
  const itemsByRoot = new Map();
  for (const m of meshes) {
    const root = selectionRoot(m.object);
    let item = itemsByRoot.get(root);
    if (!item) {
      item = {
        object: root,
        // userData.name keeps the glTF node name; object.name is sanitized.
        name: displayName(root, m.name),
        label: listLabel(root, displayName(root, m.name)),
        meshes: [],
        triangles: 0,
        vertices: 0,
        extras: collectExtras(root),
        parameters: collectParameters(root),
        layers: collectLayers(root),
        isRoom: root.userData?.['rvt:kind'] === 'room',
        hidden: false, // element-level toggle, on top of storey / phase
      };
      itemsByRoot.set(root, item);
    }
    item.meshes.push(m);
    item.triangles += m.triangles;
    item.vertices += m.vertices;
  }
  const items = [...itemsByRoot.values()];

  const groups = [];
  if (isDwgModel()) {
    const byLayer = new Map();
    for (const item of items) {
      const value = item.extras['dwg:layer'];
      const key = value == null || value === '' ? null : String(value);
      let group = byLayer.get(key);
      if (!group) {
        group = {name: key ?? '(No layer)', items: [], isLayer: true, visible: true};
        byLayer.set(key, group);
        groups.push(group);
      }
      group.items.push(item);
      item.group = group;
    }
    groups.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}));
    items.length = 0;
    for (const group of groups) for (const item of group.items) items.push(item);
  } else {
    // Storeys (converter nodes carrying `rvt:levelId`, in scene order) and the
    // rooms group, for the grouped Objects list.
    const groupOf = new Map();
    root.traverse((obj) => {
      const ud = obj.userData || {};
      const isStorey = ud['rvt:levelId'] !== undefined && !Array.isArray(ud.parameters);
      const isRooms = ud['rvt:kind'] === 'rooms';
      if (isStorey || isRooms) {
        const g = { object: obj, name: displayName(obj, isRooms ? 'Rooms' : 'Level'), items: [], isRooms, visible: !isRooms };
        groups.push(g);
        groupOf.set(obj, g);
      }
    });
    for (const item of items) {
      for (let cur = item.object.parent; cur; cur = cur.parent) {
        const g = groupOf.get(cur);
        if (g) { g.items.push(item); item.group = g; break; }
      }
    }
    // Rooms groups first in the list would bury the building: put them last.
    groups.sort((a, b) => Number(a.isRooms) - Number(b.isRooms));

  }

  const box = meshBox(root);
  const size = box.isEmpty()
    ? new THREE.Vector3()
    : box.getSize(new THREE.Vector3());

  return {
    meshes,
    items,
    groups: groups.filter((g) => g.items.length),
    materialCount: materials.size,
    textureCount: textures.size,
    totalTriangles,
    totalVertices,
    drawCalls,
    size,
  };
}

// Index every element node by its Revit id or DWG handle
// and invert their `extras.relations` so each element knows what refers to it.
function indexElements(gltf, stats) {
  elementIndex.clear();
  incoming.clear();
  for (const node of gltf.parser?.json?.nodes ?? []) {
    const ex = node.extras;
    const id = ex?.['rvt:elementId'] ?? ex?.['dwg:handle'];
    if (id === undefined) continue;
    elementIndex.set(String(id), {
      id: String(id),
      name: node.name || `Element ${id}`,
      cls: ex['rvt:class'] || ex['dwg:class'] || 'Element',
      params: Array.isArray(ex.parameters) ? ex.parameters : null,
      relations: Array.isArray(ex.relations) ? ex.relations : [],
      layers: Array.isArray(ex.layers) && ex.layers.length ? ex.layers : null,
      nonGraphic: ex['rvt:nonGraphic'] === 'true',
      item: null,
    });
  }
  for (const item of stats.items) {
    const id = item.object.userData?.['rvt:elementId'] ?? item.object.userData?.['dwg:handle'];
    const el = id !== undefined && elementIndex.get(String(id));
    if (el) {
      el.item = item;
      item.element = el;
    }
  }
  for (const el of elementIndex.values()) {
    for (const r of el.relations) {
      if (!incoming.has(r.target)) incoming.set(r.target, []);
      incoming.get(r.target).push({ source: el.id, relation: r.relation });
    }
  }
}

// ---------------------------------------------------------------------------
// Sidebar rendering
// ---------------------------------------------------------------------------
function fmt(n) {
  return Math.round(n).toLocaleString();
}

function dimStr(v) {
  const r = (x) => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(3).replace(/\.?0+$/, ''));
  // glTF units are metres (the converter writes Revit feet × 0.3048).
  const units = currentAssetExtras?.['viewer.format'] === 'dwg' ? 'drawing units' : 'm';
  return `${r(v.x)} × ${r(v.y)} × ${r(v.z)} ${units}`;
}

function buildDl(el, rows) {
  el.innerHTML = '';
  for (const [k, v, opts] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    dd.textContent = v;
    if (opts?.mono) dd.classList.add('mono');
    if (opts?.swatch) {
      const sw = document.createElement('span');
      sw.className = 'swatch';
      sw.style.background = opts.swatch;
      dd.appendChild(sw);
    }
    el.append(dt, dd);
  }
}

// Turn an `extras` key like "rvt.page.stringCount" into "page · stringCount".
function prettyKey(k) {
  return k.replace(/^rvt\./, '').replace(/\./g, ' · ');
}

function renderSidebar(fileName, stats) {
  modelNameEl.textContent = fileName;
  modelNameEl.title = fileName;

  buildDl(sceneStatsEl, [
    ['Meshes', fmt(stats.meshes.length)],
    ['Triangles', fmt(stats.totalTriangles)],
    ['Vertices', fmt(stats.totalVertices)],
    ['Draw calls', fmt(stats.drawCalls)],
    ['Materials', fmt(stats.materialCount)],
    ['Textures', fmt(stats.textureCount)],
    ['Bounds', dimStr(stats.size)],
  ]);

  meshCountEl.textContent = String(stats.items.length);
  meshListEl.setAttribute('aria-label', isDwgModel() ? 'DWG objects by layer' : 'Model objects');
  meshListEl.innerHTML = '';
  listItemByObject.clear();
  meshInfoByObject.clear();
  ensureObjectListed = null;
  for (const item of stats.items) {
    for (const mesh of item.meshes) meshInfoByObject.set(mesh.object, item);
  }
  const grouped = stats.groups.length > 0;
  for (const g of stats.groups) {
    const li = document.createElement('li');
    li.className = 'group';
    const head = document.createElement('div');
    head.className = 'group-head';
    head.innerHTML = `<span class="caret">▸</span><span class="group-name"></span><span class="count">${g.items.length}</span>`;
    head.querySelector('.group-name').textContent = g.name;
    head.querySelector('.group-name').setAttribute('title', g.name);
    const eye = document.createElement('button');
    eye.className = 'eye';
    eye.title = g.isLayer ? 'Show / hide this layer' : g.isRooms ? 'Show / hide room floor areas' : 'Show / hide this storey';
    eye.setAttribute('aria-label', `Show or hide ${g.name}`);
    head.appendChild(eye);
    const ul = document.createElement('ul');
    ul.className = 'group-items';
    ul.hidden = true;
    li.append(head, ul);
    meshListEl.appendChild(li);
    g.li = li;
    g.ul = ul;
    g.eye = eye;
    head.addEventListener('click', (e) => {
      if (e.target === eye) return;
      setGroupOpen(g, ul.hidden);
    });
    eye.addEventListener('click', () => {
      g.visible = !g.visible;
      applyVisibility();
    });
  }
  function appendItem(m, i) {
    const li = document.createElement('li');
    li.className = 'item';
    li.dataset.index = String(i);
    li.classList.toggle('hidden-item', m.hidden);
    li.classList.toggle('selected', m === selectedItem);

    const nameSpan = document.createElement('span');
    nameSpan.textContent = m.label;
    nameSpan.title = m.name;
    nameSpan.style.overflow = 'hidden';
    nameSpan.style.textOverflow = 'ellipsis';
    nameSpan.style.whiteSpace = 'nowrap';

    const triSpan = document.createElement('span');
    triSpan.className = 'tri-count';
    triSpan.textContent = `${fmt(m.triangles)} △`;

    const eye = document.createElement('button');
    eye.className = 'item-eye';
    eye.title = 'Show / hide this element';
    eye.innerHTML = EYE_SVG;
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      setItemsHidden([m], !m.hidden);
    });

    li.append(nameSpan, triSpan, eye);
    li.addEventListener('click', () => selectMesh(m, { scrollList: false }));
    (grouped && m.group?.ul ? m.group.ul : meshListEl).appendChild(li);

    listItemByObject.set(m, li);
  }

  const pageSize = 500;
  if (isDwgModel()) {
    setupDwgLayerList(stats, appendItem, pageSize);
  } else if (stats.items.length <= pageSize) {
    stats.items.forEach(appendItem);
  } else {
    const controls = document.createElement('li');
    controls.className = 'object-list-controls';
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'search';
    search.placeholder = 'Search objects by name or handle';
    search.setAttribute('aria-label', 'Search objects by name or handle');
    const pager = document.createElement('div');
    pager.className = 'object-list-pager';
    const previous = document.createElement('button');
    previous.type = 'button';
    previous.className = 'head-btn';
    previous.textContent = 'Previous';
    const status = document.createElement('span');
    status.setAttribute('aria-live', 'polite');
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'head-btn';
    next.textContent = 'Next';
    pager.append(previous, status, next);
    controls.append(search, pager);
    meshListEl.prepend(controls);

    let page = 0;
    let query = '';
    let matches = stats.items;
    function renderPage() {
      for (const li of listItemByObject.values()) li.remove();
      listItemByObject.clear();
      const start = page * pageSize;
      const end = Math.min(start + pageSize, matches.length);
      for (let i = start; i < end; i++) {
        const item = matches[i];
        appendItem(item, i);
        if (query && item.group) setGroupOpen(item.group, true);
      }
      status.textContent = matches.length ? `${fmt(start + 1)}-${fmt(end)} of ${fmt(matches.length)}` : 'No matching objects';
      previous.disabled = page === 0;
      next.disabled = end >= matches.length;
    }
    search.addEventListener('input', () => {
      query = search.value.trim().toLowerCase();
      matches = query ? stats.items.filter((item) =>
        item.label.toLowerCase().includes(query)
        || item.name.toLowerCase().includes(query)
        || String(item.extras?.['dwg:handle'] ?? '').toLowerCase().includes(query)
        || String(item.element?.id ?? '').toLowerCase().includes(query)
      ) : stats.items;
      page = 0;
      renderPage();
    });
    previous.addEventListener('click', () => {
      if (page > 0) { page--; renderPage(); }
    });
    next.addEventListener('click', () => {
      if ((page + 1) * pageSize < matches.length) { page++; renderPage(); }
    });
    ensureObjectListed = (item) => {
      if (listItemByObject.has(item)) return;
      let index = matches.indexOf(item);
      if (index < 0) {
        search.value = '';
        query = '';
        matches = stats.items;
        index = matches.indexOf(item);
      }
      if (index < 0) return;
      page = Math.floor(index / pageSize);
      renderPage();
    };
    renderPage();
  }

  setupPhases(stats);
  setupLines(stats);
  applyVisibility();
  clearSelection();
}

function setupDwgLayerList(stats, appendItem, pageSize) {
  const controls = document.createElement('li');
  controls.className = 'object-list-controls';
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'search';
  search.placeholder = 'Search layers, objects or handles';
  search.setAttribute('aria-label', search.placeholder);
  controls.appendChild(search);
  meshListEl.prepend(controls);
  let query = '';
  const empty = document.createElement('li');
  empty.className = 'muted small'; empty.textContent = 'No matching layers or objects.'; empty.hidden = true;
  meshListEl.appendChild(empty);
  for (const group of stats.groups) {
    group.page = 0;
    group.matches = group.items;
    group.listed = [];
    group.clearRows = () => {
      for (const item of group.listed) listItemByObject.delete(item);
      group.listed = [];
      group.ul.replaceChildren();
    };
    group.renderPage = () => {
      group.clearRows();
      const start = group.page * pageSize;
      const end = Math.min(start + pageSize, group.matches.length);
      for (let i = start; i < end; i++) {
        const item = group.matches[i];
        appendItem(item, i);
        group.listed.push(item);
      }
      if (group.matches.length > pageSize) {
        const row = document.createElement('li');
        row.className = 'object-list-pager';
        const previous = document.createElement('button');
        previous.type = 'button'; previous.className = 'head-btn'; previous.textContent = 'Previous';
        previous.disabled = group.page === 0;
        previous.addEventListener('click', () => { group.page--; group.renderPage(); });
        const status = document.createElement('span');
        status.setAttribute('aria-live', 'polite');
        status.textContent = `${fmt(start + 1)}-${fmt(end)} of ${fmt(group.matches.length)}`;
        const next = document.createElement('button');
        next.type = 'button'; next.className = 'head-btn'; next.textContent = 'Next';
        next.disabled = end >= group.matches.length;
        next.addEventListener('click', () => { group.page++; group.renderPage(); });
        row.append(previous, status, next);
        group.ul.appendChild(row);
      }
    };
  }
  function filterLayers() {
    for (const group of stats.groups) {
      setGroupOpen(group, false);
      group.page = 0;
      group.matches = !query || group.name.toLowerCase().includes(query) ? group.items : group.items.filter(item =>
        item.name.toLowerCase().includes(query) || item.label.toLowerCase().includes(query)
        || String(item.extras['dwg:handle'] ?? '').toLowerCase().includes(query));
      group.li.hidden = !group.matches.length;
      group.li.querySelector('.count').textContent = query && group.matches.length !== group.items.length
        ? `${fmt(group.matches.length)} / ${fmt(group.items.length)}` : fmt(group.items.length);
    }
    empty.hidden = stats.groups.some(group => group.matches.length);
    if (query) {
      const first = stats.groups.find(group => group.matches.length);
      if (first) setGroupOpen(first, true);
    }
  }
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); filterLayers(); });
  ensureObjectListed = item => {
    const group = item.group;
    if (!group) return;
    let index = group.matches.indexOf(item);
    if (index < 0) {
      search.value = ''; query = ''; filterLayers();
      index = group.items.indexOf(item);
    }
    group.page = Math.floor(index / pageSize);
    if (group.ul.hidden || !listItemByObject.has(item)) setGroupOpen(group, true);
  };
}

const EYE_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">'
  + '<path class="lid" d="M1 8s2.6-5 7-5 7 5 7 5-2.6 5-7 5-7-5-7-5z" fill="none" stroke="currentColor" stroke-width="1.3"/>'
  + '<circle class="pupil" cx="8" cy="8" r="2.2" fill="currentColor"/>'
  + '<path class="slash" d="M2.5 13.5l11-11" stroke="currentColor" stroke-width="1.3"/></svg>';

// Element-level visibility: hide / show individual items.
function setItemsHidden(items, hidden) {
  for (const item of items) item.hidden = hidden;
  applyVisibility();
}

function hiddenItems() {
  return currentStats ? currentStats.items.filter((i) => i.hidden) : [];
}

showAllBtn.addEventListener('click', () => setItemsHidden(hiddenItems(), false));
selHideBtn.addEventListener('click', () => {
  if (selectedItem) setItemsHidden([selectedItem], !selectedItem.hidden);
});

// H hides the selected element; Shift+H shows every hidden element.
listen(window, 'keydown', (e) => {
  if (!currentStats || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.('input, select, textarea')) return;
  if (e.key === 'Escape') clearSelection();
  else if (e.key === 'f' && selectedItem) frameObject(selectedItem.object);
  else if (e.key === 'h' && selectedItem) setItemsHidden([selectedItem], true);
  else if (e.key === 'H') setItemsHidden(hiddenItems(), false);
});

function setGroupOpen(g, open) {
  if (g.isLayer) {
    if (open) g.renderPage();
    else g.clearRows();
  }
  g.ul.hidden = !open;
  g.li.querySelector('.caret').textContent = open ? '▾' : '▸';
}

// Phase filter: shown only when elements were created in more than one
// phase. An element shows in phase P if created at or before P and not
// demolished at or before P.
let phaseOrder = [];
function setupPhases(stats) {
  const listed = (currentAssetExtras?.['rvt.phases'] || '').split(';').filter(Boolean);
  const used = new Set(stats.items.map((i) => i.extras['rvt:phaseCreated']).filter(Boolean));
  phaseOrder = listed.length ? listed : [...used];
  phaseSelectEl.innerHTML = '';
  if (used.size < 2) {
    phaseRowEl.hidden = true;
    return;
  }
  for (const p of phaseOrder) {
    const o = document.createElement('option');
    o.value = p;
    o.textContent = p;
    phaseSelectEl.appendChild(o);
  }
  phaseSelectEl.value = phaseOrder[phaseOrder.length - 1];
  phaseRowEl.hidden = false;
}
phaseSelectEl.addEventListener('change', () => applyVisibility());

// Lines toggle: shown when the model has bare curves; off by default, as a
// default Revit 3D view shows no model lines over the model.
function setupLines(stats) {
  const n = stats.items.filter((i) => i.meshes.some((m) => m.isLines)).length;
  linesRowEl.hidden = n === 0;
  linesToggleEl.checked = isDwgModel() || !stats.meshes.some(m => !m.isLines && !m.isPoints);
  linesCountEl.textContent = fmt(n);
}
linesToggleEl.addEventListener('change', () => applyVisibility());

function inPhase(item) {
  if (phaseRowEl.hidden) return true;
  const at = phaseOrder.indexOf(phaseSelectEl.value);
  const created = phaseOrder.indexOf(item.extras['rvt:phaseCreated']);
  const demolished = phaseOrder.indexOf(item.extras['rvt:phaseDemolished']);
  return (created < 0 || created <= at) && (demolished < 0 || demolished > at);
}

// Apply storey / rooms toggles and the phase filter to the scene.
function applyVisibility() {
  if (!currentStats) return;
  for (const g of currentStats.groups) {
    g.eye.textContent = g.visible ? 'shown' : 'hidden';
    g.eye.classList.toggle('off', !g.visible);
    g.li.classList.toggle('hidden-group', !g.visible);
  }
  const linesOn = linesToggleEl.checked;
  for (const item of currentStats.items) {
    const on = !item.hidden && (item.group ? item.group.visible : true) && inPhase(item)
      && !hiddenByView(viewMode?.hiding, item.extras, item.isRoom);
    item.object.visible = on;
    for (const m of item.meshes) if (m.isLines) m.object.visible = linesOn && on;
    const li = listItemByObject.get(item);
    li?.classList.toggle('hidden-item', item.hidden);
  }
  const nHidden = hiddenItems().length;
  showAllBtn.hidden = nHidden === 0;
  showAllBtn.textContent = `show ${fmt(nHidden)} hidden`;
  if (selectedItem && !selectedItem.object.visible) clearSelection();
}

// Rooms are flat translucent floor areas: draw both sides, never occlude.
function styleRooms(stats) {
  for (const item of stats.items) {
    if (!item.isRoom) continue;
    for (const m of item.meshes) {
      const mat = m.object.material;
      if (!mat) continue;
      mat.side = THREE.DoubleSide;
      mat.depthWrite = false;
      mat.transparent = true;
    }
  }
}

function describeMaterial(mat) {
  if (!mat) return '—';
  return mat.name ? `${mat.name} (${mat.type})` : mat.type;
}

function colorHex(mat) {
  if (!mat || !mat.color) return null;
  return '#' + mat.color.getHexString();
}

// Show exactly `items` with the highlight material (restoring the rest).
function setHighlight(items) {
  for (const item of highlighted) {
    for (const m of item.meshes) {
      if (originalMaterials.has(m.object)) m.object.material = originalMaterials.get(m.object);
    }
  }
  highlighted = [...new Set(items)];
  for (const item of highlighted) {
    for (const m of item.meshes) {
      const obj = m.object;
      if (!originalMaterials.has(obj)) originalMaterials.set(obj, obj.material);
      obj.material = m.isLines ? highlightLineMaterial : m.isPoints ? highlightPointMaterial : highlightMaterial;
    }
  }
}

// Clear the current selection: restore material, drop highlight, empty panels.
function clearSelection() {
  setHighlight([]);
  selectedItem = null;
  selectedEl = null;
  meshListEl.querySelectorAll('li').forEach((el) => el.classList.remove('selected'));
  geometryDetailEl.innerHTML = '';
  nodeExtrasEl.innerHTML = '';
  nodeExtrasPanel.hidden = true;
  paramsPanel.hidden = true;
  paramsListEl.innerHTML = '';
  relationsPanel.hidden = true;
  relationsOutEl.innerHTML = '';
  relationsInEl.innerHTML = '';
  selectionEmptyEl.hidden = false;
  selHideBtn.hidden = true;
  updateNav();
}

// Entry point shared by the list and by 3D-viewport picking.
function selectByObject(obj, opts = {}) {
  const info = meshInfoByObject.get(obj);
  if (info) selectMesh(info, opts);
}

// Push the current selection onto the Back trail before moving away from it.
function remember(opts) {
  if (opts.fromHistory || !selectedEl) return;
  if (selectionHistory[selectionHistory.length - 1] !== selectedEl.id) {
    selectionHistory.push(selectedEl.id);
  }
}

function updateNav() {
  selBackBtn.disabled = selectionHistory.length === 0;
  selTitleEl.textContent = selectedEl ? selectedEl.name : '';
  selNavEl.hidden = !selectedEl && selectionHistory.length === 0;
}

// Select any element by Revit id: a drawn one as if clicked, a non-graphic
// one (level, type, material, phase …) by highlighting what refers to it.
function selectElement(id, opts = {}) {
  const el = elementIndex.get(String(id));
  if (!el) {
    showToast(`Element ${id} is not in this file.`);
    return;
  }
  if (el.item) {
    if (viewMode && hiddenByView(viewMode.hiding, el.item.extras, el.item.isRoom)) leaveViewMode();
    if ((el.item.group && !el.item.group.visible) || el.item.hidden) {
      if (el.item.group) el.item.group.visible = true;
      el.item.hidden = false;
      applyVisibility();
    }
    selectMesh(el.item, { ...opts, scrollList: true, noToggle: true });
    rightPanel.querySelector('.panel-body').scrollTop = 0;
    return;
  }
  remember(opts);
  clearSelection();
  selectedEl = el;
  const users = drawnSources(el.id);
  setHighlight(users);
  buildDl(geometryDetailEl, [
    ['Name', el.name],
    ['Class', el.cls],
    ['Drawn', 'no (non-graphic element)'],
    ['Highlighted', `${fmt(users.length)} drawn element${users.length === 1 ? '' : 's'} referring to it`],
  ]);
  selectionEmptyEl.hidden = true;
  if (el.params?.length) {
    paramsSearchEl.value = '';
    renderParameters(el.params, '', el.layers);
    paramsPanel.hidden = false;
  }
  renderRelations(el);
  updateNav();
  rightPanel.querySelector('.panel-body').scrollTop = 0;
}

// Drawn items among the elements that refer to `id` (optionally only
// through `relation`).
function drawnSources(id, relation) {
  const items = (incoming.get(id) ?? [])
    .filter((r) => !relation || r.relation === relation)
    .map((r) => elementIndex.get(r.source)?.item)
    .filter(Boolean);
  return [...new Set(items)];
}

function selectMesh(item, opts = {}) {
  ensureObjectListed?.(item);
  const li = listItemByObject.get(item);

  // Toggle off if re-selecting the same object.
  if (item === selectedItem) {
    if (!opts.noToggle) clearSelection();
    return;
  }

  remember(opts);
  clearSelection();

  if (item.group?.ul?.hidden) setGroupOpen(item.group, true);
  if (li) {
    li.classList.add('selected');
    if (opts.scrollList !== false) {
      li.scrollIntoView({ block: 'nearest' });
    }
  }

  // Highlight every mesh of the element.
  setHighlight([item]);
  const box = new THREE.Box3();
  const mats = [];
  for (const m of item.meshes) {
    mats.push(originalMaterials.get(m.object));
    box.expandByObject(m.object);
  }
  selectedItem = item;
  selectedEl = item.element ?? null;
  const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());

  const first = item.meshes[0];
  buildDl(geometryDetailEl, [
    ['Name', item.name],
    ['Meshes', fmt(item.meshes.length)],
    ['Triangles', fmt(item.triangles)],
    ['Vertices', fmt(item.vertices)],
    ['Indexed', first.indexed ? 'yes' : 'no'],
    ['Attributes', first.attributes.join(', ') || '—'],
    ...mats.map((mat, i) => [
      mats.length > 1 ? `Material ${i + 1}` : 'Material',
      describeMaterial(mat),
      { swatch: colorHex(mat) },
    ]),
    ['Bounds', dimStr(size)],
  ]);
  selectionEmptyEl.hidden = true;
  selHideBtn.hidden = false;
  selHideBtn.textContent = item.hidden ? 'show' : 'hide';

  // Revit element parameters (grouped, filterable).
  if (item.extras?.['dwg:handle'] !== undefined && !item.dwgPropertiesPrepared) {
    const fields = [['Handle', 'dwg:handle'], ['Class', 'dwg:class'], ['Layer', 'dwg:layer'], ['Decode status', 'dwg:status']];
    const identity = fields.filter(([, key]) => item.extras[key] !== undefined)
      .map(([name, key]) => ({group: 'Identity', name, value: item.extras[key]}));
    const appearance = Object.entries(item.extras['dwg:appearance'] ?? {})
      .filter(([, value]) => value !== null)
      .map(([name, value]) => ({group: 'Appearance', name, value}));
    item.parameters = [...identity, ...appearance, ...(item.parameters ?? [])];
    item.dwgPropertiesPrepared = true;
  }
  if (item.parameters?.length) {
    paramsSearchEl.value = '';
    renderParameters(item.parameters, '', item.layers);
    paramsPanel.hidden = false;
  }

  // Per-object metadata recovered from the glTF node `extras`.
  const extras = item.extras || {};
  const extraRows = Object.entries(extras)
    .filter(([k]) => k !== 'name')
    .map(([k, v]) => [prettyKey(k), v]);
  if (extraRows.length) {
    renderValueRows(nodeExtrasEl, extraRows);
    nodeExtrasCountEl.textContent = String(extraRows.length);
    nodeExtrasPanel.hidden = false;
  } else {
    nodeExtrasPanel.hidden = true;
  }

  if (selectedEl) renderRelations(selectedEl);
  updateNav();
}

// Relations panel: what the element refers to (its type, family, level,
// host, materials …) and, grouped by relation, what refers to it.
const PRIMARY_RELATIONS = ['Type', 'Family', 'Level', 'Host'];

function refLink(id, text) {
  const a = document.createElement('a');
  a.className = 'ref';
  a.href = '#';
  a.dataset.ref = id;
  a.textContent = text ?? elementIndex.get(id)?.name ?? `#${id}`;
  return a;
}

function renderRelations(el) {
  relationsOutEl.innerHTML = '';
  relationsInEl.innerHTML = '';

  // Outgoing, one row per relation (a relation may name several targets).
  const out = new Map();
  for (const r of el.relations) {
    if (!out.has(r.relation)) out.set(r.relation, []);
    out.get(r.relation).push(r.target);
  }
  const rank = (k) => {
    const i = PRIMARY_RELATIONS.indexOf(k);
    return i < 0 ? PRIMARY_RELATIONS.length : i;
  };
  const outKeys = [...out.keys()].sort((a, b) => rank(a) - rank(b));
  if (outKeys.length) {
    const h = document.createElement('h3');
    h.className = 'rel-head';
    h.textContent = 'Refers to';
    const dl = document.createElement('dl');
    dl.className = 'rel-out';
    for (const k of outKeys) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      out.get(k).forEach((t, i) => {
        if (i) dd.append(', ');
        dd.appendChild(refLink(t));
      });
      dl.append(dt, dd);
    }
    relationsOutEl.append(h, dl);
  }

  // Incoming, grouped by relation, biggest first.
  const inc = new Map();
  for (const r of incoming.get(el.id) ?? []) {
    if (!inc.has(r.relation)) inc.set(r.relation, []);
    inc.get(r.relation).push(r.source);
  }
  const inKeys = [...inc.keys()].sort((a, b) => inc.get(b).length - inc.get(a).length || a.localeCompare(b));
  if (inKeys.length) {
    const h = document.createElement('h3');
    h.className = 'rel-head';
    h.textContent = 'Referred to by';
    relationsInEl.appendChild(h);
  }
  const LIMIT = 200;
  for (const k of inKeys) {
    const sources = inc.get(k);
    const det = document.createElement('details');
    det.className = 'param-group rel-in';
    det.open = sources.length <= 12;
    const sum = document.createElement('summary');
    sum.innerHTML = `<span>${escapeHtml(k)} of</span><span class="count">${sources.length}</span>`;
    const drawn = drawnSources(el.id, k);
    if (drawn.length) {
      const btn = document.createElement('button');
      btn.className = 'rel-highlight';
      btn.textContent = 'highlight';
      btn.title = `Highlight the ${drawn.length} drawn element${drawn.length === 1 ? '' : 's'}`;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const base = selectedItem ? [selectedItem] : [];
        const on = btn.classList.toggle('on');
        relationsInEl.querySelectorAll('.rel-highlight.on').forEach((b) => b !== btn && b.classList.remove('on'));
        setHighlight(on ? [...base, ...drawn] : base.length ? base : drawnSources(el.id));
      });
      sum.appendChild(btn);
    }
    const ul = document.createElement('ul');
    ul.className = 'rel-list';
    const named = sources
      .map((s) => elementIndex.get(s))
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const s of named.slice(0, LIMIT)) {
      const li = document.createElement('li');
      li.appendChild(refLink(s.id, s.name));
      if (!s.item) {
        const tag = document.createElement('span');
        tag.className = 'param-src';
        tag.textContent = s.cls;
        li.appendChild(tag);
      }
      ul.appendChild(li);
    }
    if (named.length > LIMIT) {
      const li = document.createElement('li');
      li.className = 'muted small';
      li.textContent = `… ${named.length - LIMIT} more`;
      ul.appendChild(li);
    }
    det.append(sum, ul);
    relationsInEl.appendChild(det);
  }

  const total = el.relations.length + (incoming.get(el.id)?.length ?? 0);
  relationsCountEl.textContent = String(total);
  relationsPanel.hidden = total === 0;
}

// Any reference link in the right panel navigates to its element.
rightPanel.addEventListener('click', (e) => {
  const a = e.target.closest('a.ref');
  if (!a) return;
  e.preventDefault();
  selectElement(a.dataset.ref);
});

selBackBtn.addEventListener('click', () => {
  const id = selectionHistory.pop();
  if (id !== undefined) selectElement(id, { fromHistory: true });
  updateNav();
});

// Group order: identity first, the file's own parameter groups
// alphabetically, Revit built-in parameters last.
function groupRank(g) {
  if (g === 'Identity') return 0;
  if (g === 'References') return 1;
  if (g === 'Layers') return 2;
  if (g === 'Built-in') return 4;
  return 3;
}

function renderParameters(params, query, layers) {
  const q = query.trim().toLowerCase();
  const groups = new Map();
  for (const p of params) {
    const text = `${p.group} ${p.name} ${p.value}`.toLowerCase();
    if (q && !text.includes(q)) continue;
    if (!groups.has(p.group)) groups.set(p.group, []);
    groups.get(p.group).push(p);
  }
  const shown = [...groups.values()].reduce((n, g) => n + g.length, 0);
  paramsCountEl.textContent = q ? `${shown} / ${params.length}` : String(params.length);

  paramsListEl.innerHTML = '';
  const ordered = [...groups.entries()].sort(
    ([a], [b]) => groupRank(a) - groupRank(b) || a.localeCompare(b)
  );
  for (const [group, list] of ordered) {
    const det = document.createElement('details');
    det.className = 'param-group';
    det.open = true;
    const sum = document.createElement('summary');
    sum.innerHTML = `${highlight(group, q)}<span class="count">${list.length}</span>`;
    if (group === 'Layers' && layers && !q) {
      det.append(sum, layerTable(layers, list));
      paramsListEl.appendChild(det);
      continue;
    }
    const dl = document.createElement('dl');
    for (const p of list) {
      const dt = document.createElement('dt');
      dt.innerHTML = highlight(p.name, q);
      if (p.source === 'Type') {
        const src = document.createElement('span');
        src.className = 'param-src';
        src.textContent = 'type';
        src.title = "Value from the element's type";
        dt.appendChild(src);
      }
      const dd = document.createElement('dd');
      if (p.value === '' || p.value == null) {
        dd.textContent = p.value === '' ? '(empty)' : 'null';
        dd.classList.add('empty');
      } else if (typeof p.value === 'object') {
        appendPropertyValue(dd, p.value);
      } else if (p.target && elementIndex.has(p.target)) {
        const a = refLink(p.target);
        a.innerHTML = highlight(String(p.value), q);
        dd.appendChild(a);
      } else {
        dd.innerHTML = highlight(String(p.value), q);
      }
      dl.append(dt, dd);
    }
    det.append(sum, dl);
    paramsListEl.appendChild(det);
  }
  if (!ordered.length) {
    paramsListEl.innerHTML = `<p class="muted small">No properties match “${escapeHtml(query)}”.</p>`;
  }
}

// A type's layers, exterior / top first: colour, function, material,
// thickness; core layers in bold; the total from the Layers parameters.
function layerTable(layers, list) {
  const table = document.createElement('table');
  table.className = 'layer-table';
  for (const l of layers) {
    const tr = document.createElement('tr');
    if (l.core === 'yes') tr.className = 'core';
    tr.innerHTML = '<td><span class="swatch"></span></td><td class="fn"></td><td class="mat"></td><td class="th"></td>';
    const sw = /** @type {HTMLElement} */ (tr.querySelector('.swatch'));
    if (l.color) sw.style.background = l.color;
    else sw.style.visibility = 'hidden';
    tr.querySelector('.fn').textContent = l.function + (l.core === 'yes' ? ' · core' : '');
    tr.querySelector('.mat').textContent = l.material;
    tr.querySelector('.th').textContent = l.thickness;
    table.appendChild(tr);
  }
  const total = list.find((p) => p.name === 'Total thickness');
  if (total) {
    const tr = document.createElement('tr');
    tr.className = 'total';
    tr.innerHTML = '<td></td><td colspan="2">Total thickness</td><td class="th"></td>';
    tr.querySelector('.th').textContent = total.value;
    table.appendChild(tr);
  }
  return table;
}

paramsSearchEl.addEventListener('input', (e) => {
  if (selectedItem?.parameters) renderParameters(selectedItem.parameters, e.target.value, selectedItem.layers);
  else if (selectedEl?.params) renderParameters(selectedEl.params, e.target.value, selectedEl.layers);
});

// ---------------------------------------------------------------------------
// Document tab: asset.extras + all node extras (metadata records)
// ---------------------------------------------------------------------------
let metaRecords = []; // [{ name, extras, text: searchable }]

function renderDocumentTab(gltf) {
  const json = gltf.parser?.json ?? {};
  const assetExtras = json.asset?.extras ?? {};

  renderDocMeta(assetExtras);

  // --- Per-node extras: the recovered strings / page records ---
  metaRecords = [];
  const nodes = json.nodes ?? [];
  for (const node of nodes) {
    const ex = node.extras;
    if (!ex || typeof ex !== 'object') continue;
    const rows = Object.entries(ex).filter(([, v]) => v === null || typeof v !== 'object');
    if (!Object.keys(ex).length) continue;
    const name = node.name || '(unnamed node)';
    metaRecords.push({
      name,
      extras: ex,
      text: (name + ' ' + rows.map(([k, v]) => `${k} ${v}`).join(' ') + ' ' + (ex.property_sets ? JSON.stringify(ex.property_sets) : '')).toLowerCase(),
    });
  }

  docNodesCountEl.textContent = String(metaRecords.length);
  metaSearchEl.value = '';
  renderMetaRecords('');
}

// Document-level metadata (asset.extras), grouped by key prefix:
// "rvt.meta.Author" → group "meta", key "Author". Long delimited values
// (stream inventory, schema class sample) become collapsible lists.
const META_GROUP_TITLES = { '': 'General', meta: 'File info', schema: 'Schema' };

function renderDocMeta(assetExtras) {
  docMetaEl.innerHTML = '';
  const groups = new Map();
  for (const [k, v] of Object.entries(assetExtras)) {
    const parts = k.replace(/^rvt\./, '').split('.');
    const group = parts.length > 1 ? parts.shift() : '';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push([parts.join('.'), v]);
  }
  if (!groups.size) {
    docMetaEl.innerHTML = '<p class="muted small">No document metadata</p>';
    return;
  }

  const ordered = [...groups.entries()].sort(([a], [b]) =>
    (a === 'meta' ? -1 : b === 'meta' ? 1 : 0) || a.localeCompare(b)
  );
  for (const [group, rows] of ordered) {
    const sec = document.createElement('div');
    sec.className = 'meta-group';
    const h = document.createElement('h3');
    h.textContent = META_GROUP_TITLES[group] ?? group;
    const dl = document.createElement('dl');
    rows.sort(([a], [b]) => a.localeCompare(b));
    for (const [key, value] of rows) {
      const items = typeof value === 'string' ? splitList(value) : null;
      if (items) {
        dl.appendChild(metaListRow(key, items));
        continue;
      }
      const dt = document.createElement('dt');
      dt.textContent = key;
      const dd = document.createElement('dd');
      dd.className = 'mono';
      appendPropertyValue(dd, value);
      dl.append(dt, dd);
    }
    sec.append(h, dl);
    docMetaEl.appendChild(sec);
  }
}

// A long value made of ";"- or ","-separated items, else null.
function splitList(value) {
  if (/^\s*[\[{]/.test(value)) return null;
  if (value.length < 80) return null;
  for (const sep of [';', ',']) {
    const items = value.split(sep).filter(Boolean);
    if (items.length >= 3) return items;
  }
  return null;
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function metaListRow(key, items) {
  const det = document.createElement('details');
  det.className = 'meta-list';
  const sum = document.createElement('summary');
  sum.innerHTML = `<span class="key">${escapeHtml(key)}</span><span class="count">${items.length.toLocaleString()} items</span>`;
  const body = document.createElement('div');
  body.className = 'items';

  // "name=size" entries (the stream inventory) render as a two-column table.
  const pairs = items.map((it) => it.match(/^(.*)=(\d+)$/));
  if (pairs.every(Boolean)) {
    const dl = document.createElement('dl');
    for (const [, name, size] of pairs) {
      const dt = document.createElement('dt');
      dt.textContent = name;
      const dd = document.createElement('dd');
      dd.textContent = key === 'streams' ? fmtBytes(Number(size)) : Number(size).toLocaleString();
      dl.append(dt, dd);
    }
    body.appendChild(dl);
  } else {
    for (const it of items) {
      const line = document.createElement('div');
      line.textContent = it;
      body.appendChild(line);
    }
  }
  det.append(sum, body);
  return det;
}

function renderMetaRecords(query) {
  const q = query.trim().toLowerCase();
  docNodesListEl.innerHTML = '';

  const matches = q
    ? metaRecords.filter((r) => r.text.includes(q))
    : metaRecords;

  // Cap the DOM to keep large models responsive; note when truncated.
  const LIMIT = 300;
  const shown = matches.slice(0, LIMIT);

  for (const rec of shown) {
    const rows = Object.entries(rec.extras).filter(([key]) => key !== 'name');
    const li = document.createElement('li');

    const head = document.createElement('div');
    head.className = 'rec-head';
    const nameSpan = document.createElement('span');
    nameSpan.innerHTML = highlight(rec.name, q);
    const countSpan = document.createElement('span');
    countSpan.className = 'count';
    countSpan.textContent = `${rows.length}`;
    head.append(nameSpan, countSpan);

    const body = document.createElement('div');
    body.className = 'rec-body';
    body.hidden = !q; // auto-expand when filtering
    for (const [k, v] of rows) {
      const line = document.createElement('div');
      const key = document.createElement('span');
      key.innerHTML = `${highlight(prettyKey(k), q)}: `;
      line.appendChild(key);
      appendPropertyValue(line, v);
      body.appendChild(line);
    }
    head.addEventListener('click', () => { body.hidden = !body.hidden; });

    li.append(head, body);
    docNodesListEl.appendChild(li);
  }

  if (matches.length > LIMIT) {
    const note = document.createElement('li');
    note.className = 'rec-head';
    note.innerHTML = `<span class="muted small">Showing ${LIMIT} of ${matches.length.toLocaleString()} — refine your filter</span>`;
    docNodesListEl.appendChild(note);
  }
  if (!matches.length) {
    const note = document.createElement('li');
    note.className = 'rec-head';
    note.innerHTML = `<span class="muted small">No records match “${escapeHtml(query)}”.</span>`;
    docNodesListEl.appendChild(note);
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

function highlight(text, q) {
  const safe = escapeHtml(text);
  if (!q) return safe;
  const idx = safe.toLowerCase().indexOf(q);
  if (idx < 0) return safe;
  const end = idx + q.length;
  return safe.slice(0, idx) + '<mark>' + safe.slice(idx, end) + '</mark>' + safe.slice(end);
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------
function activateTab(name) {
  tabsEl.querySelectorAll('.tab').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === name)
  );
  leftPanel.querySelectorAll('.tab-page').forEach((p) =>
    p.classList.toggle('active', p.dataset.tabPage === name)
  );
}

tabsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.tab');
  if (btn) activateTab(btn.dataset.tab);
});

metaSearchEl.addEventListener('input', (e) => renderMetaRecords(e.target.value));

// Resizable side panes (lib/panes.js): drag or ←/→ a pane's inner edge, double-click to reset.
const unbindPanes = bindPanes(appEl, 'viewer');

// ---------------------------------------------------------------------------
// 3D viewport picking (raycast on click)
// ---------------------------------------------------------------------------
function setPointer(event) {
  const rect = canvas.getBoundingClientRect();
  return new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );
}

function isShown(obj) {
  for (let cur = obj; cur; cur = cur.parent) if (!cur.visible) return false;
  return true;
}

canvas.addEventListener('pointerdown', (e) => {
  pointerDown.copy(setPointer(e));
});

canvas.addEventListener('pointerup', (e) => {
  if (!currentModel) return;
  // Ignore clicks that were actually orbit/pan drags.
  pointer.copy(setPointer(e));
  if (pointer.distanceTo(pointerDown) > 0.01) return;

  raycaster.setFromCamera(pointer, camera);
  const pickables = [];
  currentModel.traverse((o) => { if ((o.isMesh || isLines(o) || o.isPoints) && isShown(o)) pickables.push(o); });
  const hits = raycaster.intersectObjects(pickables, false)
    .filter((h) => !viewMode || isKept(viewMode.clipping, h.point.toArray()));

  if (hits.length) {
    selectByObject(hits[0].object, { scrollList: true });
  } else {
    remember({});
    clearSelection();
  }
});

// ---------------------------------------------------------------------------

onModelLoaded(documentScene.gltf, documentScene.name);
root.querySelector('.scene-fit-all').addEventListener('click', () => frameObject(currentModel));
root.querySelector('.scene-fit-selection').addEventListener('click', () => { if (selectedItem) frameObject(selectedItem.object); });
return () => {
  unbindBackground();
  unbindPanes();
  cancelAnimationFrame(animation);
  clearTimeout(toastTimer);
  listeners.abort();
  clearCurrentModel();
  controls.dispose(); dracoLoader.dispose();
  grid.geometry.dispose(); grid.material.dispose();
  highlightMaterial.dispose(); highlightLineMaterial.dispose(); highlightPointMaterial.dispose();
  renderer.dispose();
};

}
