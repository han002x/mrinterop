// @ts-check
// Resizable side panes, shared by React pages (components/Panes.tsx) and the
// 3D scene (lib/scene/engine.js).
//
// Markup: a `.panes` container whose direct children are an optional
// `.pane[data-side=left]`, a `.pane-main` and an optional `.pane[data-side=right]`.
// Each side pane holds a `.pane-handle` on its inner edge. Widths live in the
// container's `--left-w` / `--right-w` and persist per `key` in localStorage.
// Drag a handle, use ←/→ on a focused handle, or double-click to reset.

const MIN = 180;
const MAIN_MIN = 280;
const STEP = 16;

/** @typedef {'left' | 'right'} Side */
/** @param {HTMLElement} handle */
const sideOf = (handle) => handle.parentElement?.dataset.side;
/** @param {string} key @param {string} side */
const storageKey = (key, side) => `${key}.panel.${side}`;

/** @param {string} key @param {string} side */
function read(key, side) {
  try { return Number(localStorage.getItem(storageKey(key, side))) || 0; } catch { return 0; }
}
/** @param {string} key @param {string} side @param {number} width */
function write(key, side, width) {
  try {
    if (width) localStorage.setItem(storageKey(key, side), String(width));
    else localStorage.removeItem(storageKey(key, side));
  } catch { /* Storage may be unavailable. */ }
}

/** Bind resizing for `container`'s own handles. Returns an unbind function.
 * @param {HTMLElement} container @param {string} key
 */
export function bindPanes(container, key) {
  /** @param {string} side */
  const pane = (side) => [...container.children].find((c) => c instanceof HTMLElement && c.classList.contains('pane') && c.dataset.side === side);
  /** @param {string} side */
  const width = (side) => pane(side)?.getBoundingClientRect().width ?? 0;
  /** @param {EventTarget | null} target */
  const own = (target) => {
    const handle = target instanceof Element ? target.closest('.pane-handle') : null;
    return handle instanceof HTMLElement && handle.parentElement?.parentElement === container ? handle : null;
  };
  /** @param {string} side @param {number} value */
  const set = (side, value) => {
    const other = side === 'left' ? 'right' : 'left';
    const max = container.clientWidth - width(other) - MAIN_MIN;
    const clamped = Math.round(Math.max(MIN, Math.min(value, max)));
    container.style.setProperty(`--${side}-w`, `${clamped}px`);
    return clamped;
  };
  for (const side of ['left', 'right']) {
    const saved = read(key, side);
    if (saved) container.style.setProperty(`--${side}-w`, `${saved}px`);
  }

  const events = new AbortController();
  container.addEventListener('pointerdown', (event) => {
    const handle = own(event.target);
    if (!handle || event.button !== 0) return;
    event.preventDefault();
    const side = sideOf(handle);
    if (!side) return;
    const startX = event.clientX;
    const startW = width(side);
    handle.setPointerCapture(event.pointerId);
    handle.dataset.dragging = '';
    document.documentElement.dataset.resizing = '';
    /** @param {PointerEvent} e */
    const move = (e) => set(side, startW + (side === 'left' ? 1 : -1) * (e.clientX - startX));
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      delete handle.dataset.dragging;
      delete document.documentElement.dataset.resizing;
      write(key, side, Math.round(width(side)));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }, { signal: events.signal });
  container.addEventListener('keydown', (event) => {
    const handle = own(event.target);
    if (!handle || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    const side = sideOf(handle);
    if (!side) return;
    const grow = (event.key === 'ArrowRight') === (side === 'left');
    write(key, side, set(side, width(side) + (grow ? STEP : -STEP)));
  }, { signal: events.signal });
  container.addEventListener('dblclick', (event) => {
    const handle = own(event.target);
    if (!handle) return;
    const side = sideOf(handle);
    if (!side) return;
    container.style.removeProperty(`--${side}-w`);
    write(key, side, 0);
  }, { signal: events.signal });
  return () => {
    events.abort();
    delete document.documentElement.dataset.resizing;
  };
}

/** Markup for a handle; `side` is the pane it resizes. @param {Side} side */
export const paneHandle = (side) =>
  `<div class="pane-handle" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize ${side} panel"></div>`;
