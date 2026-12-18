import * as THREE from 'three';

const TAU = 2 * Math.PI;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const point = (v, z = 0) => {
  if (!isObject(v) || !Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z ?? z)) {
    throw new Error('Invalid DWG coordinate');
  }
  return new THREE.Vector3(v.x, v.y, v.z ?? z);
};

// AutoCAD's arbitrary-axis algorithm maps OCS coordinates to WCS.
function basis(normal) {
  const z = point(normal ?? { x: 0, y: 0, z: 1 }).normalize();
  if (!z.lengthSq()) throw new Error('Invalid DWG normal');
  const seed = Math.abs(z.x) < 1 / 64 && Math.abs(z.y) < 1 / 64
    ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
  const x = seed.cross(z).normalize();
  return new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z);
}

function arc(center, radius, start, sweep) {
  if (![radius, start, sweep].every(Number.isFinite) || radius <= 0) throw new Error('Invalid DWG arc');
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / TAU * 128));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = start + sweep * i / steps;
    return new THREE.Vector3(center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle), center.z);
  });
}

function polyline(fields) {
  const vertices = fields.vertices;
  if (!Array.isArray(vertices) || vertices.length < 2) return [];
  const points = [];
  const closed = fields.is_closed || (fields.flags?.bits & 1);
  const count = closed ? vertices.length : vertices.length - 1;
  for (let i = 0; i < count; i++) {
    const a = point(vertices[i].location, fields.elevation ?? 0);
    const b = point(vertices[(i + 1) % vertices.length].location, fields.elevation ?? 0);
    const bulge = vertices[i].bulge ?? 0;
    if (!Number.isFinite(bulge)) throw new Error('Invalid DWG bulge');
    if (!bulge || a.distanceToSquared(b) === 0) {
      points.push(a, b);
      continue;
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const offset = (1 - bulge * bulge) / (4 * bulge);
    const center = new THREE.Vector3((a.x + b.x) / 2 - dy * offset, (a.y + b.y) / 2 + dx * offset, a.z);
    const curve = arc(center, center.distanceTo(a), Math.atan2(a.y - center.y, a.x - center.x), 4 * Math.atan(bulge));
    for (let j = 1; j < curve.length; j++) points.push(curve[j - 1], curve[j]);
  }
  return points;
}

function segments(record) {
  const f = record.fields;
  if (record.class === 'Line') return [point(f.start), point(f.end)];
  const transform = basis(f.normal);
  if (record.class === 'LwPolyline' || record.class === 'Polyline2D') {
    return polyline(f).map((p) => p.applyMatrix4(transform));
  }
  if (record.class === 'Circle' || record.class === 'Arc') {
    const start = record.class === 'Circle' ? 0 : f.start_angle;
    const sweep = record.class === 'Circle' ? TAU : ((f.end_angle - start) % TAU + TAU) % TAU;
    const curve = arc(point(f.center), f.radius, start, sweep || TAU);
    const points = [];
    for (let i = 1; i < curve.length; i++) points.push(curve[i - 1].clone(), curve[i].clone());
    return points.map((p) => p.applyMatrix4(transform));
  }
  if (record.class === 'Polyline3D') {
    const vertices = f.vertices?.map((v) => point(v.location));
    if (!vertices || vertices.length < 2) return [];
    if (f.flags?.bits & 1) vertices.push(vertices[0]);
    return vertices.slice(1).flatMap((p, i) => [vertices[i], p]);
  }
  return [];
}

/** Adapt mrinterop-dwg's versioned drawing graph to the viewer's scene and metadata. */
export function loadDwgDrawing(drawing) {
  if (!isObject(drawing) || drawing.schema_version !== 1 || !isObject(drawing.records)
    || !isObject(drawing.coverage) || typeof drawing.version !== 'string') {
    throw new Error('Expected schema_version 1 JSON from mrinterop-dwg parse');
  }
  const records = Object.values(drawing.records);
  if (!records.every((r) => isObject(r) && typeof r.handle === 'string'
    && typeof r.class === 'string' && isObject(r.fields))) {
    throw new Error('Invalid DWG record');
  }
  const root = new THREE.Group();
  // DWG is Z-up; keep source coordinates in metadata and display Y-up.
  root.rotation.x = -Math.PI / 2;
  const nodes = [];
  let rendered = 0;
  let omitted = 0;
  const modelSpace = records.find((r) => r.class === 'block_records' && r.fields.name?.toLowerCase() === '*model_space');
  const modelHandles = new Set((modelSpace?.fields.entity_handles ?? []).map((h) => h.toString(16).toUpperCase()));
  for (const r of records) {
    const parameters = Object.entries(r.property_sets ?? {}).flatMap(([group, values]) =>
      Object.entries(values).map(([name, value]) => ({ group, name, value, source: 'instance' })));
    const extras = {
      'dwg:handle': r.handle,
      'dwg:class': r.class,
      'dwg:status': r.status,
      'dwg:layer': r.fields.common?.layer ?? '',
      fields: JSON.stringify(r.fields),
      property_sets: JSON.stringify(r.property_sets ?? {}),
      parameters,
      relations: r.owner ? [{ relation: 'Owner', field: 'owner', target: r.owner }] : [],
    };
    const name = `${r.class} [${r.handle}]`;
    nodes.push({ name, extras });
    if (r.kind !== 'entity') continue;
    // Never draw unplaced block definitions or paper-space entities at the origin.
    if (modelSpace ? !modelHandles.has(r.handle) : r.owner !== null) continue;
    let points = [];
    try {
      if (r.status === 'decoded' && !r.fields.common?.invisible) points = segments(r);
    } catch {
      // Retain malformed/unsupported geometry as an inspectable metadata record.
    }
    if (!points.length) { omitted++; continue; }
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const object = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0xc6d5ed }));
    object.name = name;
    object.userData = extras;
    root.add(object);
    rendered++;
  }
  return {
    scene: root,
    parser: { json: { nodes, asset: { extras: {
      'viewer.format': 'dwg',
      'dwg.version': drawing.version,
      'dwg.renderedEntities': rendered,
      'dwg.omittedModelEntities': omitted,
      'dwg.preview': 'Wireframe preview. Blocks, text, hatches, solids, line widths and CAD styles are not rendered. All records remain in Document metadata.',
      'dwg.coverage': JSON.stringify(drawing.coverage),
      'dwg.metadata': JSON.stringify(drawing.metadata),
      'dwg.diagnostics': JSON.stringify(drawing.diagnostics),
    } } } },
  };
}
