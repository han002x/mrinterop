import { readFile, writeFile, rename } from 'node:fs/promises';
import { readDwg, readMapping, exportDwg } from '../lib/dwg.ts';
const [input, mapping, output] = process.argv.slice(2);
const bytes = await readFile(input);
const source = readDwg(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const result = exportDwg(source, readMapping(JSON.parse(await readFile(mapping, 'utf8'))));
await writeFile(`${output}.part`, new Uint8Array(result.buffer));
await rename(`${output}.part`, output);
