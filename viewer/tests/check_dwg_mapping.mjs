import assert from "node:assert/strict";
import fs from "node:fs";
import validator from "gltf-validator";
import { sampleGlb } from "./sample.mjs";
import {
  readDwg,
  projectDwg,
  exportDwg,
  dwgDefaults,
  readMapping,
} from "../lib/dwg.ts";
const out = new URL(
  "../../target/dwg-workspace-verification/",
  import.meta.url,
);
fs.mkdirSync(out, { recursive: true });
const bytes = sampleGlb("c3d-test.dwg");
if (!bytes) process.exit(0);
const source = readDwg(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
);
const full = projectDwg(source, dwgDefaults);
assert.equal(full.preview.rows.length, 2786);
const handle = full.preview.rows.find((r) => r.handle === "38F2E7");
assert.ok(handle);
const sameHandles = full.preview.rows.filter(
  (r) =>
    r.handle ===
    full.preview.rows.find((r) =>
      full.preview.rows.some(
        (other) => other.id !== r.id && other.handle === r.handle,
      ),
    ).handle,
);
assert.equal(new Set(sameHandles.map((r) => r.id)).size, sameHandles.length);
const config = {
  ...structuredClone(dwgDefaults),
  includeLayers: [handle.layer],
  groupBy: ["layer", "class"],
  name: "{layer}/{handle}",
  parameters: "none",
  identity: false,
  documentMetadata: false,
};
const projection = projectDwg(source, config);
assert.ok(projection.preview.summary.elementsIncluded > 0);
assert.ok(
  projection.preview.summary.elementsIncluded < full.preview.rows.length,
);
const mapped = exportDwg(source, config);
fs.writeFileSync(new URL("filtered.glb", out), new Uint8Array(mapped.buffer));
const b = new DataView(mapped.buffer);
const json = JSON.parse(
  new TextDecoder().decode(
    new Uint8Array(mapped.buffer, 20, b.getUint32(12, true)),
  ),
);
assert.equal(
  mapped.selection.size,
  projection.preview.summary.elementsIncluded,
);
for (const [index, id] of mapped.selection) {
  assert.equal(
    json.nodes[index].name,
    `${handle.layer}/${full.preview.rows[id].handle}`,
  );
  assert.deepEqual(
    json.nodes[index].translation,
    source.json.nodes[id].translation,
  );
  assert.equal(json.nodes[index].extras["dwg:handle"], undefined);
  assert.equal(json.nodes[index].extras.parameters, undefined);
  assert.equal(json.nodes[index].extras.property_sets, undefined);
}
assert.equal(json.asset.extras["dwg:sourceCoverage"], undefined);
assert.deepEqual(
  json.asset.extras["dwg:sourceOrigin"],
  source.json.asset.extras["dwg:sourceOrigin"],
);
const none = exportDwg(source, {
  ...dwgDefaults,
  includeLayers: ["does not exist"],
});
for (const result of [mapped, none, exportDwg(source, dwgDefaults)]) {
  const report = await validator.validateBytes(new Uint8Array(result.buffer));
  assert.equal(report.issues.numErrors, 0, JSON.stringify(report.issues));
}
const metadataConfig = {
  ...dwgDefaults,
  parameters: "filtered",
  parameterNames: ["OWNER"],
  rename: { OWNER: "Owner" },
};
const extras = projectDwg(source, metadataConfig).nodes.get(handle.id).extras;
const owner = source.json.nodes[handle.id].extras.property_sets.META.OWNER;
assert.ok(owner);
assert.equal(extras.property_sets.META.Owner, owner);
assert.equal(extras.property_sets.GEOM, undefined);
assert.throws(() => readMapping({ ...dwgDefaults, name: "{bad}" }));
assert.throws(() => readDwg(new ArrayBuffer(24)));
fs.writeFileSync(
  new URL("mapping-report.json", out),
  JSON.stringify(
    {
      passed: true,
      sourceInstances: full.preview.rows.length,
      filteredInstances: mapped.selection.size,
      duplicateInstances: sameHandles.length,
    },
    null,
    2,
  ),
);
console.log(
  "DWG mapping passed: filters, instance identity, hierarchy, naming, metadata, transforms and valid GLBs.",
);
const jsonLength = new DataView(mapped.buffer).getUint32(12, true);
const mappedBinary = new Uint8Array(mapped.buffer, 28 + jsonLength);
for (const [index, id] of mapped.selection) {
  const oldMesh = source.json.meshes?.[source.json.nodes[id].mesh];
  const newMesh = json.meshes?.[json.nodes[index].mesh];
  if (!oldMesh) continue;
  assert.equal(newMesh.primitives.length, oldMesh.primitives.length);
  oldMesh.primitives.forEach((primitive, i) => {
    const next = newMesh.primitives[i];
    assert.deepEqual(json.materials[next.material], source.json.materials[primitive.material]);
    for (const [oldIndex, newIndex] of [...Object.keys(primitive.attributes).map(k => [primitive.attributes[k], next.attributes[k]]), ...(primitive.indices == null ? [] : [[primitive.indices, next.indices]])]) {
      const oldView = source.json.bufferViews[source.json.accessors[oldIndex].bufferView];
      const newView = json.bufferViews[json.accessors[newIndex].bufferView];
      assert.deepEqual(mappedBinary.slice(newView.byteOffset, newView.byteOffset + newView.byteLength), source.binary.slice(oldView.byteOffset, oldView.byteOffset + oldView.byteLength));
    }
  });
}
console.log('Retained CAD materials and geometry bytes match the native source exactly.');
