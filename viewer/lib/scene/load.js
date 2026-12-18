import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { loadDwgDrawing } from './loaders/dwg.js';
import { fetchResponse } from '../api';

export async function openScene(file) {
  const name = file.name.toLowerCase();
  if (!['.dwg', '.glb', '.gltf', '.json'].some(ext => name.endsWith(ext))) throw new Error('Choose an RVT, DWG, GLB, glTF or drawing JSON file.');
  let buffer;
  if (name.endsWith('.dwg')) {
    if (file.size > 128 * 1024 * 1024) throw new Error('Choose a DWG smaller than 128 MB.');
    const response = await fetchResponse('/api/convert/dwg', {method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:file});
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || 'The drawing could not be converted.');
    }
    buffer = await response.arrayBuffer();
  } else buffer = await file.arrayBuffer();
  const decoder = new DRACOLoader();
  decoder.setDecoderPath('/draco/');
  const loader = new GLTFLoader().setDRACOLoader(decoder);
  try {
    const gltf = name.endsWith('.json') ? loadDwgDrawing(JSON.parse(new TextDecoder().decode(buffer))) : await loader.parseAsync(buffer, '');
    return {id:crypto.randomUUID(), name:file.name, size:file.size, buffer, gltf};
  } finally { decoder.dispose(); }
}
