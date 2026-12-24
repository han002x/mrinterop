// Revit view framing, clipping and hiding (lib/scene/revitView.js) on the
// converter's output for the RVT sample in MRINTEROP_SAMPLE_DIR.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleGlb } from './sample.mjs';
import {
  hiddenByView,
  isKept,
  orthographicFraming,
  parseTriple,
  perspectiveFraming,
  viewClipping,
  viewHiding,
} from '../lib/scene/revitView.js';

const glb = sampleGlb('racbasicsampleproject.rvt');
if (!glb) process.exit(0);
const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8'));
/** View node extras by view name (3D, plan, section, … — not renderings). */
const views = new Map(
  json.nodes
    .filter((n) => n.extras?.['rvt:kind'] === 'view' && n.camera !== undefined)
    .map((n) => [n.name, n.extras]),
);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

test('a plan keeps what lies below its cut plane', () => {
  const c = viewClipping(views.get('Level 1'));
  assert.equal(c.global.length, 1); // cut; the view depth is "Unlimited"
  assert.equal(c.local, null);
  assert.ok(isKept(c, [0, 1.19, 0]));
  assert.ok(!isKept(c, [0, 1.21, 0]));
  // Level 2 also keeps what lies above its view depth.
  const c2 = viewClipping(views.get('Level 2'));
  const depth = parseTriple(views.get('Level 2')['rvt:clipPlanes'][1].point)[1];
  assert.ok(isKept(c2, [0, depth + 0.01, 0]));
  assert.ok(!isKept(c2, [0, depth - 0.01, 0]));
});

test('a stepped section keeps, per front, what lies beyond it across its span', () => {
  const extras = views.get('Building Section');
  const planes = extras['rvt:clipPlanes'];
  assert.deepEqual(planes.map((p) => p.role), ['front', 'jog', 'front']);
  const c = viewClipping(extras);
  assert.ok(c.local && !c.approximate);
  // Depth along the view (the fronts' shared normal) and the span axis.
  const n = parseTriple(planes[0].normal);
  const fronts = [planes[0], planes[2]]
    .map((p) => ({ depth: n.reduce((s, v, i) => s + v * parseTriple(p.point)[i], 0), min: parseTriple(p.min), max: parseTriple(p.max) }))
    .sort((a, b) => a.depth - b.depth);
  assert.ok(fronts[1].depth > fronts[0].depth + 0.1, 'the fronts are at different depths');
  const h = [-n[2], 0, n[0]];
  const at = (front, d) => {
    // The middle of a front's span, at depth `d` along the view.
    const mid = [0, 1, 2].map((i) => (front.min[i] + front.max[i]) / 2);
    const s = h.reduce((acc, v, i) => acc + v * mid[i], 0);
    const base = [h[0] * s, mid[1], h[2] * s];
    return [base[0] + n[0] * d, base[1], base[2] + n[2] * d];
  };
  const between = (fronts[0].depth + fronts[1].depth) / 2;
  // Between the two fronts: kept across the nearer front's span, clipped
  // across the further one's.
  assert.ok(isKept(c, at(fronts[0], between)));
  assert.ok(!isKept(c, at(fronts[1], between)));
  // Before both: clipped everywhere; beyond both: kept everywhere.
  assert.ok(!isKept(c, at(fronts[0], fronts[0].depth - 0.1)));
  assert.ok(isKept(c, at(fronts[1], fronts[1].depth + 0.1)));
});

test('a section box keeps its inside', () => {
  const extras = views.get('{3D}');
  const [centre, ax, , , half] = extras['rvt:sectionBox'].split(';').map(parseTriple);
  const c = viewClipping(extras);
  assert.equal(c.global.length, 6);
  assert.ok(isKept(c, centre));
  const out = (k) => centre.map((v, i) => v + ax[i] * half[0] * k);
  assert.ok(isKept(c, out(0.99)));
  assert.ok(!isKept(c, out(1.01)));
  assert.ok(!isKept(c, out(-1.01)));
});

test("a perspective view is framed exactly to Revit's off-centre crop", () => {
  const extras = views.get('From Yard');
  const [l, r, b, t] = extras['rvt:frustum'].split(' ').map(Number);
  // On a canvas of the crop's own aspect, the offset window is the crop.
  const f = perspectiveFraming(extras['rvt:frustum'], 60, 1.18, (r - l) / (t - b));
  const [fw, fh, x, y, w, h] = f.offset;
  const halfH = Math.tan((f.fov * Math.PI) / 360);
  assert.ok(near(fh, 2 * halfH) && near(fw, 2 * halfH * f.aspect));
  assert.ok(near(x - fw / 2, l) && near(x + w - fw / 2, r));
  assert.ok(near(fh / 2 - y, t) && near(fh / 2 - y - h, b));
  // A wider canvas widens the window about the crop's centre, unstretched.
  const g = perspectiveFraming(extras['rvt:frustum'], 60, 1.18, 3);
  const [gw, , gx, gy, ww, wh] = g.offset;
  assert.ok(near(ww / wh, 3));
  assert.ok(near(gx + ww / 2 - gw / 2, (l + r) / 2));
  assert.ok(near(wh, t - b) && gy >= 0);
});

test('an orthographic crop fits the canvas without stretching', () => {
  assert.deepEqual(orthographicFraming(2, 1, 1), { left: -2, right: 2, top: 2, bottom: -2 });
  assert.deepEqual(orthographicFraming(2, 1, 4), { left: -4, right: 4, top: 1, bottom: -1 });
});

test("a view hides its own hidden elements and categories", () => {
  const extras = views.get('Level 1');
  const hiding = viewHiding(extras);
  assert.equal(hiding.elements.size, 18);
  assert.equal(hiding.categories.size, 69);
  const [id] = hiding.elements;
  const [category] = hiding.categories;
  assert.ok(hiddenByView(hiding, { 'rvt:elementId': id }));
  assert.ok(hiddenByView(hiding, { 'rvt:elementId': '1', 'rvt:category': category }));
  assert.ok(!hiddenByView(hiding, { 'rvt:elementId': '1', 'rvt:category': '-1' }));
  assert.ok(!hiddenByView(null, { 'rvt:elementId': id }));
  // Every hidden element is a node of the file.
  const ids = new Set(json.nodes.map((n) => n.extras?.['rvt:elementId']));
  assert.ok([...hiding.elements].every((x) => ids.has(x)));
});
