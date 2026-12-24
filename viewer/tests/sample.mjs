import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

/** Convert a model from MRINTEROP_SAMPLE_DIR to GLB, or return null when it is unset. */
export function sampleGlb(name) {
  const samples = process.env.MRINTEROP_SAMPLE_DIR;
  if (!samples) {
    console.log(`Skipped: set MRINTEROP_SAMPLE_DIR to a directory with ${name}.`);
    return null;
  }
  const out = path.join(root, "target/viewer-tests", `${path.parse(name).name}.glb`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync(
    process.env.MRINTEROP_CLI_PATH ?? path.join(root, "node_modules/.bin/mrinterop"),
    ["convert", path.resolve(samples, name), "-o", out],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  return fs.readFileSync(out);
}
