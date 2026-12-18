// MrInterop wordmark generator: geometric caps, 100-unit cap height.
// `node brand/wordmark.mjs` rewrites brand/wordmark*.svg and the wordmark SVG
// in components/Brand.tsx.
const H = 100;
let FOLD = '#fff';
const f = (n) => +n.toFixed(2);
const bowlHeight = (W) => 50 + W * 0.6;
const bowlGeometry = (W, w, inset) => { const r = (bowlHeight(W) - W) / 2; return [w - inset - W / 2 - r, r]; };
function bowl(W, w, inset) {
  const [cx, r] = bowlGeometry(W, w, inset), a = W / 2, b = bowlHeight(W) - W / 2;
  return `<path d="M${a} ${H}V${a}H${f(cx)}A${f(r)} ${f(r)} 0 0 1 ${f(cx)} ${f(b)}H${a}" fill="none" stroke="currentColor" stroke-width="${W}"/>`;
}
const glyphs = {
  N: (W) => { const w = 84, yl = H * W / (w - W), yr = H * (w - 2 * W) / (w - W);
    return [w, `<path d="M0 0H${W}L${w - W} ${f(yr)}V0H${w}V${H}H${w - W}L${W} ${f(yl)}V${H}H0z"/><path d="M0 0H${W}V${f(yl)}zM${w} ${H}H${w - W}V${f(yr)}z" fill="${FOLD}" opacity=".5"/>`]; },
  O: (W) => [100, `<circle cx="50" cy="50" r="${50 - W / 2}" fill="none" stroke="currentColor" stroke-width="${W}"/>`],
  T: (W) => [80, `<path d="M0 0H80V${W}H${40 + W / 2}V${H}H${40 - W / 2}V${W}H0z"/>`],
  D: (W) => { const r = 50 - W / 2, w = 92, cx = w - 50; return [w, `<path d="M${W / 2} ${W / 2}H${cx}A${r} ${r} 0 0 1 ${cx} ${H - W / 2}H${W / 2}z" fill="none" stroke="currentColor" stroke-width="${W}"/>`]; },
  E: (W) => [70, `<path d="M0 0H70V${W}H${W}V${50 - W / 2}H62V${50 + W / 2}H${W}V${H - W}H70V${H}H0z"/>`],
  S: (W) => { const a = W / 2, b = H - W / 2;
    return [80, `<path d="M75 ${a + 13}C69 ${a + 3} 57 ${a} 41 ${a}C22 ${a} ${a} ${a + 8} ${a} 29C${a} 43 22 47 40 50C58 53 ${80 - a} 57 ${80 - a} 71C${80 - a} ${b - 8} 58 ${b} 39 ${b}C22 ${b} 9 ${b - 4} 3 ${b - 12}" fill="none" stroke="currentColor" stroke-width="${W}"/>`]; },
  A: (W) => {
    const w = 92, a = W, s = (w - a) / 2 / H, t = W * Math.hypot(1, s);
    const li = (y) => s * (H - y) + t, ri = (y) => w - s * (H - y) - t;
    const yc = H - (w - 2 * t) / (2 * s), c = 68, b1 = c - W * 0.42, b2 = c + W * 0.42;
    return [w, `<path fill-rule="evenodd" d="M0 ${H}L${f((w - a) / 2)} 0H${f((w + a) / 2)}L${w} ${H}H${f(ri(H))}L${f(ri(b2))} ${f(b2)}H${f(li(b2))}L${f(li(H))} ${H}zM${w / 2} ${f(yc)}L${f(ri(b1))} ${f(b1)}H${f(li(b1))}z"/>`];
  },
  // M: two stems joined by diagonal bands that meet on the baseline; the
  // bands' overlaps with the stems are the fold facets, as on N.
  M: (W) => { const w = 104, c = w / 2, d = c - W / 2, yv = H * (c - W) / d, ys = H * W / d;
    return [w, `<path d="M0 0H${W}L${c} ${f(yv)}L${w - W} 0H${w}V${H}H${w - W}V${f(ys)}L${c + W / 2} ${H}H${d}L${W} ${f(ys)}V${H}H0z"/><path d="M0 0H${W}V${f(ys)}zM${w} 0H${w - W}V${f(ys)}z" fill="${FOLD}" opacity=".5"/>`]; },
  I: (W) => [W, `<rect width="${W}" height="${H}"/>`],
  // P and R: a D-style stroked bowl on a stem. R adds a filled leg whose
  // horizontal width keeps the stroke weight W along its slant.
  P: (W) => [80, bowl(W, 80, 0)],
  R: (W) => { const w = 84, [cx] = bowlGeometry(W, w, 6), top = bowlHeight(W) - W, xt = cx - W * 0.3;
    let wh = W; for (let n = 0; n < 4; n++) wh = W * Math.hypot(1, (w - wh - xt) / (H - top));
    return [w, `${bowl(W, w, 6)}<path d="M${f(xt)} ${f(top)}H${f(xt + wh)}L${w} ${H}H${f(w - wh)}z"/>`]; },
  K: (W, id) => [86, `<clipPath id="k${id}"><rect width="86" height="100"/></clipPath><g clip-path="url(#k${id})"><rect width="${W}" height="100"/><path d="M${W / 2} 76L84 -8M38 46L98 116" stroke="currentColor" stroke-width="${W}"/></g>`],
};
const kern = { TO: -9, OT: -9, TA: -27, NT: -5, TE: -5 };
function wordmark({ text = "MRINTEROP", W = 22, W2 = 13, split = 2, track = 12, skew = 10, color = '#1c1b1a', fold = '#fff' } = {}) {
  FOLD = fold;
  let x = 0; const parts = [];
  [...text].forEach((c, i) => {
    if (i) x += track + (kern[text[i - 1] + c] || 0);
    const [w, body] = glyphs[c](i < split ? W : W2, i);
    parts.push(`<g transform="translate(${x} 0)">${body}</g>`); x += w;
  });
  const pad = skew ? Math.ceil(H * Math.tan(skew * Math.PI / 180)) : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${x + pad} ${H}" color="${color}" fill="currentColor"><g transform="translate(${pad} 0) skewX(${-skew})">${parts.join('')}</g></svg>`;
}
// The same SVG as JSX for components/Brand.tsx: fold tint and the K clip id
// come from the component's CSS and useId().
function jsx(opt) {
  const svg = wordmark({ ...opt, fold: "FOLD" });
  const box = svg.match(/viewBox="([^"]+)"/)[1];
  const body = svg.replace(/^<svg[^>]*>|<\/svg>$/g, "")
    .replace(/ fill="FOLD" opacity="\.5"/g, ' className="fold"')
    .replace(/stroke-width/g, "strokeWidth").replace(/fill-rule/g, "fillRule")
    .replace(/clip-path="url\(#k(\d+)\)"/g, "clipPath={`url(#${id}k)`}").replace(/id="k\d+"/g, "id={`${id}k`}")
    .replace(/\/>/g, " />");
  return `<svg className="brand-word" viewBox="${box}" fill="currentColor" aria-hidden>\n        ${body}\n      </svg>`;
}
export { wordmark, jsx };
if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync, writeFileSync } = await import("node:fs");
  const dir = new URL(".", import.meta.url);
  writeFileSync(new URL("wordmark.svg", dir), wordmark());
  writeFileSync(new URL("wordmark-dark.svg", dir), wordmark({ color: "#ebe9e6", fold: "#161616" }));
  const brand = new URL("../components/Brand.tsx", dir);
  const src = readFileSync(brand, "utf8");
  const next = src.replace(/<svg className="brand-word"[\s\S]*?<\/svg>/, () => jsx());
  if (next === src && !src.includes(jsx())) throw new Error("brand-word SVG not found in Brand.tsx");
  writeFileSync(brand, next);
}
