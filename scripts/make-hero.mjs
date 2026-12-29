// Draws the sample network as the landing page's hero: a blueprint that fills with water from the source outward.
// Run after the sample changes:  node scripts/make-hero.mjs
import { readFileSync, writeFileSync } from "node:fs";

const text = readFileSync("public/samples/ornek-sebeke.inp", "utf8");
const sections = {};
let cur = null;
for (const raw of text.split(/\r?\n/)) {
  const line = raw.split(";")[0].trim();
  if (!line) continue;
  const m = /^\[(\w+)\]/.exec(line);
  if (m) { cur = m[1]; sections[cur] = []; continue; }
  if (cur) sections[cur].push(line.split(/\s+/));
}
const xy = new Map(sections.COORDINATES.map(([id, x, y]) => [id, [Number(x), Number(y)]]));
const verts = new Map();
for (const [id, x, y] of sections.VERTICES ?? []) {
  if (!verts.has(id)) verts.set(id, []);
  verts.get(id).push([Number(x), Number(y)]);
}
const links = [
  ...sections.PIPES.map(([id, a, b, , d]) => ({ id, a, b, d: Number(d) })),
  ...(sections.PUMPS ?? []).map(([id, a, b]) => ({ id, a, b, d: 250 })),
  ...(sections.VALVES ?? []).map(([id, a, b, d]) => ({ id, a, b, d: Number(d) })),
].filter((l) => xy.has(l.a) && xy.has(l.b));

// Steps from the source to every node: the order the water arrives in.
const adj = new Map();
for (const l of links) {
  for (const [p, q] of [[l.a, l.b], [l.b, l.a]]) {
    if (!adj.has(p)) adj.set(p, []);
    adj.get(p).push(q);
  }
}
const source = sections.RESERVOIRS[0][0];
const depth = new Map([[source, 0]]);
const queue = [source];
while (queue.length) {
  const n = queue.shift();
  for (const o of adj.get(n) ?? []) if (!depth.has(o)) { depth.set(o, depth.get(n) + 1); queue.push(o); }
}
const maxDepth = Math.max(...depth.values());

const W = 1400, H = 900, PAD = 40;
const xs = [...xy.values()].map((p) => p[0]), ys = [...xy.values()].map((p) => p[1]);
const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
const k = Math.min((W - 2 * PAD) / (x1 - x0), (H - 2 * PAD) / (y1 - y0));
const ox = (W - (x1 - x0) * k) / 2, oy = (H - (y1 - y0) * k) / 2;
const P = ([x, y]) => [ox + (x - x0) * k, H - oy - (y - y0) * k];
const f = (n) => n.toFixed(1);

let paths = "";
for (const l of links) {
  let a = l.a, b = l.b, mid = verts.get(l.id) ?? [];
  // Draw every pipe away from the source, so the stroke grows the way the water flows.
  if ((depth.get(b) ?? 0) < (depth.get(a) ?? 0)) { [a, b] = [b, a]; mid = [...mid].reverse(); }
  const pts = [xy.get(a), ...mid, xy.get(b)].map(P);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${f(p[0])} ${f(p[1])}`).join("");
  const w = l.d >= 250 ? 3.2 : l.d >= 160 ? 2.2 : l.d >= 110 ? 1.5 : 1;
  const delay = ((depth.get(a) ?? 0) / maxDepth) * 2.6;
  paths += `<path d="${d}" pathLength="1" stroke-width="${w}" style="animation-delay:${delay.toFixed(2)}s"/>`;
}
const mark = (id, shape) => {
  const [x, y] = P(xy.get(id));
  return shape === "tank"
    ? `<circle cx="${f(x)}" cy="${f(y)}" r="9" class="st"/><circle cx="${f(x)}" cy="${f(y)}" r="3" class="dot"/>`
    : `<rect x="${f(x - 8)}" y="${f(y - 8)}" width="16" height="16" class="st"/><circle cx="${f(x)}" cy="${f(y)}" r="3" class="dot"/>`;
};
const stations = sections.TANKS.map(([id]) => mark(id, "tank")).join("") + sections.RESERVOIRS.map(([id]) => mark(id, "res")).join("");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">
<style>
.n path{fill:none;stroke:#eaf2fb;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1;stroke-dashoffset:1;animation:w .9s cubic-bezier(.3,.6,.3,1) forwards}
.st{fill:#123a6b;stroke:#ffc531;stroke-width:2.5}.dot{fill:#ffc531}
.s{opacity:0;animation:f .6s 2.2s forwards}
@keyframes w{to{stroke-dashoffset:0}}@keyframes f{to{opacity:1}}
@media (prefers-reduced-motion:reduce){.n path{animation:none;stroke-dashoffset:0}.s{animation:none;opacity:1}}
</style>
<g class="n">${paths}</g><g class="s">${stations}</g></svg>
`;
writeFileSync("public/hero-network.svg", svg);
console.log(`hero-network.svg: ${links.length} links, depth ${maxDepth}, ${(svg.length / 1024).toFixed(0)} KB`);
