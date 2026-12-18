import type { openScene } from './load.js';

export function mountScene(root: HTMLElement, documentScene: Awaited<ReturnType<typeof openScene>>): () => void;
