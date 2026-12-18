// @ts-check
// How a Revit view shows the model, read from the converter's `rvt:*` extras
// on the view's glTF camera node (glTF axes, metres). Pure functions over
// plain arrays, so the scene engine and tests share them.

/** @typedef {[number, number, number]} Vec3 */
/** A plane keeping the points p with `normal · p + constant ≥ 0`, as THREE.Plane. */
/** @typedef {{ normal: Vec3, constant: number }} Plane */

/** @param {unknown} text @returns {Vec3 | null} */
export function parseTriple(text) {
  if (typeof text !== 'string') return null;
  const v = text.split(',').map(Number);
  return v.length === 3 && v.every(Number.isFinite) ? /** @type {Vec3} */ (v) : null;
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** @param {Vec3} normal @param {Vec3} point @returns {Plane} */
const through = (normal, point) => ({ normal, constant: -dot(normal, point) });

/**
 * The planes that clip a view's model geometry.
 *
 * `global` planes each keep one half-space (all must pass). A stepped
 * section keeps, per front, what lies beyond that front across the front's
 * own span: the nearest front clips everywhere, and one further front clips
 * only inside its span, as the planes of `local`, which clip a point only
 * when it is outside all of them (three.js `clipIntersection`). A section
 * with three or more fronts at different depths cannot be expressed that
 * way; it keeps the nearest front only and is reported as `approximate`.
 * A section box adds six global planes.
 *
 * @param {Record<string, any>} extras the camera node's `userData`
 * @returns {{ global: Plane[], local: Plane[] | null, approximate: boolean }}
 */
export function viewClipping(extras) {
  /** @type {Plane[]} */
  const global = [];
  /** @type {{ plane: Plane, depth: number, min: Vec3, max: Vec3 }[]} */
  const fronts = [];
  for (const record of Array.isArray(extras['rvt:clipPlanes']) ? extras['rvt:clipPlanes'] : []) {
    const point = parseTriple(record?.point);
    const normal = parseTriple(record?.normal);
    if (!point || !normal) continue;
    if (record.role === 'jog') continue; // only separates two fronts' spans
    const plane = through(normal, point);
    if (record.role === 'front') {
      const min = parseTriple(record.min);
      const max = parseTriple(record.max);
      if (min && max) fronts.push({ plane, depth: dot(normal, point), min, max });
      continue;
    }
    global.push(plane);
  }
  let local = null;
  let approximate = false;
  if (fronts.length) {
    fronts.sort((a, b) => a.depth - b.depth);
    global.push(fronts[0].plane);
    const further = fronts.filter((f) => f.depth > fronts[0].depth + 1e-6);
    if (further.length === 1) {
      const f = further[0];
      // The front's span runs horizontally across the view: along the
      // horizontal direction perpendicular to its normal.
      const n = f.plane.normal;
      const len = Math.hypot(n[0], n[2]) || 1;
      /** @type {Vec3} */
      const h = [-n[2] / len, 0, n[0] / len];
      let lo = Infinity;
      let hi = -Infinity;
      for (const x of [f.min[0], f.max[0]]) {
        for (const z of [f.min[2], f.max[2]]) {
          const s = h[0] * x + h[2] * z;
          lo = Math.min(lo, s);
          hi = Math.max(hi, s);
        }
      }
      // Clipped where the point is before the front *and* within its span.
      /** @type {Vec3} */
      const back = [-h[0], 0, -h[2]];
      local = [f.plane, { normal: back, constant: lo }, { normal: h, constant: -hi }];
    } else if (further.length > 1) {
      approximate = true;
    }
  }
  global.push(...sectionBoxPlanes(extras['rvt:sectionBox']));
  return { global, local, approximate };
}

/**
 * The six planes of `rvt:sectionBox` = "centre; axisX; axisY; axisZ;
 * halfExtents".
 * @param {unknown} text @returns {Plane[]}
 */
export function sectionBoxPlanes(text) {
  if (typeof text !== 'string') return [];
  const parts = text.split(';').map(parseTriple);
  if (parts.length !== 5 || parts.some((p) => !p)) return [];
  const [centre, ax, ay, az, half] = /** @type {Vec3[]} */ (parts);
  return [ax, ay, az].flatMap((a, i) => {
    const c = dot(a, centre);
    /** @type {Vec3} */
    const neg = [-a[0], -a[1], -a[2]];
    return [
      { normal: a, constant: half[i] - c },
      { normal: neg, constant: half[i] + c },
    ];
  });
}

/** True when a point passes the view's clipping, as the renderer draws it. */
export function isKept(clipping, p) {
  const d = (plane) => dot(plane.normal, p) + plane.constant;
  if (clipping.global.some((plane) => d(plane) < 0)) return false;
  return !(clipping.local && clipping.local.every((plane) => d(plane) < 0));
}

/**
 * Element ids, category ids and category groups a view hides.
 * @param {Record<string, any>} extras
 */
export function viewHiding(extras) {
  const ids = (key) => new Set(String(extras[key] ?? '').split(/\s+/).filter(Boolean));
  const groups = ids('rvt:excluded');
  return {
    elements: ids('rvt:hiddenElements'),
    categories: ids('rvt:hiddenCategories'),
    models: groups.has('models'),
  };
}

/** Whether a drawn item (its merged extras) is hidden by a view's settings. */
export function hiddenByView(hiding, extras, isRoom = false) {
  if (!hiding) return false;
  const id = extras['rvt:elementId'];
  const category = extras['rvt:category'];
  if (id != null && hiding.elements.has(String(id))) return true;
  if (category != null && hiding.categories.has(String(category))) return true;
  return hiding.models && category != null && !isRoom;
}

/**
 * A perspective view's exact framing: Revit's (often off-centre) crop as
 * `rvt:frustum` = "left right bottom top" tangents, widened about its
 * centre to the canvas aspect so nothing is stretched. Returns the camera's
 * vertical field of view (degrees), its aspect, and the arguments of
 * `PerspectiveCamera.setViewOffset` that crop the frustum to that window.
 *
 * @param {unknown} frustum
 * @param {number} fovDeg the glTF camera's field of view, when no frustum
 * @param {number} aspectGl the glTF camera's aspect, when no frustum
 * @param {number} canvasAspect
 */
export function perspectiveFraming(frustum, fovDeg, aspectGl, canvasAspect) {
  let [l, r, b, t] = typeof frustum === 'string' ? frustum.trim().split(/\s+/).map(Number) : [];
  if (![l, r, b, t].every(Number.isFinite) || !(r > l && t > b)) {
    t = Math.tan((fovDeg * Math.PI) / 360);
    b = -t;
    r = t * (aspectGl || 1);
    l = -r;
  }
  const [cx, cy] = [(l + r) / 2, (b + t) / 2];
  let [w, h] = [r - l, t - b];
  if (w / h < canvasAspect) w = h * canvasAspect;
  else h = w / canvasAspect;
  [l, r, b, t] = [cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2];
  const halfW = Math.max(Math.abs(l), Math.abs(r));
  const halfH = Math.max(Math.abs(b), Math.abs(t));
  return {
    fov: (2 * Math.atan(halfH) * 180) / Math.PI,
    aspect: halfW / halfH,
    // fullWidth, fullHeight, x, y (from the top), width, height
    offset: [2 * halfW, 2 * halfH, l + halfW, halfH - t, w, h],
  };
}

/**
 * An orthographic view's crop (`xmag` × `ymag` half extents) fitted to the
 * canvas without stretching.
 */
export function orthographicFraming(xmag, ymag, canvasAspect) {
  const halfW = Math.max(xmag, ymag * canvasAspect);
  const halfH = halfW / canvasAspect;
  return { left: -halfW, right: halfW, top: halfH, bottom: -halfH };
}
