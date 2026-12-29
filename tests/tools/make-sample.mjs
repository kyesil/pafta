/**
 * Generates the demo data in public/samples: an invented small-town drinking-water network
 * (EPANET, TUREF / TM33 = EPSG 5255) and parcels + hydrants for the same place (GeoJSON, WGS 84).
 * Nothing here comes from a real utility. The output is the same on every run.
 *
 *   node tests/tools/make-sample.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import proj4 from "proj4";

const TM33 = "+proj=tmerc +lat_0=0 +lon_0=33 +k=1 +x_0=500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs";
const toTm = proj4("EPSG:4326", TM33);
const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "public", "samples");

// Deterministic random numbers (mulberry32).
let seed = 20260601;
function rnd() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (a, b) => a + (b - a) * rnd();
const pick = (list) => list[Math.floor(rnd() * list.length)];

// ---------------------------------------------------------------------------------------- layout

const COLS = 17;
const ROWS = 13;
const STEP = 85;
const [E0, N0] = toTm.forward([33.0, 39.0]);
const TURN = (12 * Math.PI) / 180;

/** Local street coordinates (x east, y uphill) → TM33, turned a little so the grid is not axis-parallel. */
function place(x, y) {
  return [E0 + x * Math.cos(TURN) - y * Math.sin(TURN), N0 + x * Math.sin(TURN) + y * Math.cos(TURN)];
}
/** Ground level: a hillside rising to the north with a gentle fold. */
function ground(x, y) {
  return 1048 + 0.03 * y + 0.006 * x + 2.2 * Math.sin(x / 210) * Math.cos(y / 260);
}

const nodes = []; // { id, x, y, z, demand }
const pipes = []; // { id, a, b, diameter, roughness, bends: [[x, y]] }
const valves = []; // { id, a, b, diameter, type, setting }
const addNode = (x, y, demand) => {
  const node = { id: `J${String(nodes.length + 1).padStart(3, "0")}`, x, y, z: ground(x, y), demand };
  nodes.push(node);
  return node;
};
const addPipe = (a, b, diameter, roughness = 140, bends = []) => {
  const pipe = { id: `B${String(pipes.length + 1).padStart(3, "0")}`, a, b, diameter, roughness, bends };
  pipes.push(pipe);
  return pipe;
};

// Street corners: a grid that bends a little, as old town streets do.
const grid = [];
for (let r = 0; r < ROWS; r++) {
  grid.push([]);
  for (let c = 0; c < COLS; c++) {
    const x = c * STEP + 28 * Math.sin(r / 2.6) + between(-9, 9);
    const y = r * STEP + 22 * Math.sin(c / 3.4) + between(-9, 9);
    grid[r].push(addNode(x, y, between(0.03, 0.2)));
  }
}

// Streets: every grid edge; a spanning tree is kept, about a quarter of the rest is left out.
const edges = [];
for (let r = 0; r < ROWS; r++)
  for (let c = 0; c < COLS; c++) {
    if (c + 1 < COLS) edges.push({ a: grid[r][c], b: grid[r][c + 1], row: r, col: -1 });
    if (r + 1 < ROWS) edges.push({ a: grid[r][c], b: grid[r + 1][c], row: -1, col: c });
  }
for (let i = edges.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  [edges[i], edges[j]] = [edges[j], edges[i]];
}
const parent = new Map(nodes.map((n) => [n, n]));
const find = (n) => {
  while (parent.get(n) !== n) n = parent.get(n);
  return n;
};
const MAIN_ROW = 6;
const MAIN_COL = 8;
for (const e of edges) {
  const main = e.row === MAIN_ROW || e.col === MAIN_COL || e.row === ROWS - 1;
  const ra = find(e.a);
  const rb = find(e.b);
  if (ra === rb && !main && rnd() < 0.27) continue;
  parent.set(ra, rb);
  const collector = e.row % 4 === 2 || e.col % 4 === 0;
  const diameter = main ? (e.row === ROWS - 1 ? 250 : 200) : collector ? 160 : pick([90, 110, 110, 110, 125]);
  // Some streets are curved: one bend near the middle.
  const bends = rnd() < 0.12 ? [[(e.a.x + e.b.x) / 2 + between(-7, 7), (e.a.y + e.b.y) / 2 + between(-7, 7)]] : [];
  addPipe(e.a, e.b, diameter, rnd() < 0.15 ? 110 : 140, bends);
}

// Dead ends: short service mains into cul-de-sacs.
for (let i = 0; i < 38; i++) {
  const from = grid[Math.floor(between(1, ROWS - 1))][Math.floor(between(0, COLS))];
  const angle = Math.PI / 4 + (Math.PI / 2) * Math.floor(between(0, 4)) + between(-0.25, 0.25);
  const reach = between(32, 52);
  const end = addNode(from.x + reach * Math.cos(angle), from.y + reach * Math.sin(angle), between(0.02, 0.12));
  addPipe(from, end, pick([63, 63, 75, 90]));
}

// A low district below the town, fed through a pressure reducing valve.
const gate = grid[0][4];
const lowHead = addNode(gate.x + 4, gate.y - 60, 0);
const prvOut = addNode(lowHead.x, lowHead.y - 4, 0);
addPipe(gate, lowHead, 160);
valves.push({ id: "V1", a: lowHead, b: prvOut, diameter: 150, type: "PRV", setting: 32 });
const lowStreet = [];
for (let i = 0; i < 7; i++) {
  const node = addNode(prvOut.x - 150 + i * 62 + between(-6, 6), prvOut.y - 70 - 18 * Math.sin(i / 1.7) + between(-5, 5), between(0.05, 0.22));
  lowStreet.push(node);
  if (i === 2) addPipe(prvOut, node, 125);
}
for (let i = 1; i < lowStreet.length; i++) addPipe(lowStreet[i - 1], lowStreet[i], 110);
for (const i of [0, 3, 6]) {
  const end = addNode(lowStreet[i].x + between(-12, 12), lowStreet[i].y - between(45, 60), between(0.04, 0.15));
  addPipe(lowStreet[i], end, 90);
}

// Two throttle valves on distribution streets: a 3 m valve piece next to a corner.
function throttle(corner, setting) {
  const pipe = pipes.find((p) => p.a === corner && p.diameter <= 125) ?? pipes.find((p) => p.a === corner);
  const length = Math.hypot(pipe.b.x - pipe.a.x, pipe.b.y - pipe.a.y);
  const cut = addNode(pipe.a.x + ((pipe.b.x - pipe.a.x) * 3) / length, pipe.a.y + ((pipe.b.y - pipe.a.y) * 3) / length, 0);
  valves.push({ id: `V${valves.length + 1}`, a: pipe.a, b: cut, diameter: pipe.diameter, type: "TCV", setting });
  pipe.a = cut;
  pipe.bends = [];
}
throttle(grid[3][5], 4);
throttle(grid[9][11], 12);

// Supply: a well field in the valley, a pump, a rising main to the upper tank; a second tank on the east ridge.
const top = ROWS - 1;
const well = { id: "KUYU", x: -210, y: -150, head: 1036 };
const pumpOut = addNode(well.x + 6, well.y + 4, 0);
const tank1 = { id: "DEPO1", x: grid[top][2].x - 40, y: grid[top][2].y + 230, elevation: 1112, init: 3.2, min: 0.5, max: 5, diameter: 16 };
const tank2 = { id: "DEPO2", x: grid[top][14].x + 60, y: grid[top][14].y + 190, elevation: 1110.5, init: 2.8, min: 0.5, max: 4.5, diameter: 12 };
const foot1 = addNode(tank1.x + 6, tank1.y - 22, 0);
const foot2 = addNode(tank2.x - 4, tank2.y - 20, 0);
const risingMain = addPipe(pumpOut, foot1, 250, 140, [
  [-225, 120],
  [-190, 520],
  [-150, 900],
  [tank1.x - 60, tank1.y - 90],
]);
addPipe(foot1, grid[top][2], 315);
addPipe(foot2, grid[top][14], 250);
const tankPipes = [
  { id: "BD1", a: tank1, b: foot1, diameter: 315 },
  { id: "BD2", a: tank2, b: foot2, diameter: 250 },
];
const pump = { id: "POMPA1", a: well, b: pumpOut, curve: "PC1" };

// ---------------------------------------------------------------------------------------- INP

const f = (v, d = 2) => v.toFixed(d);
const col = (cells) => " " + cells.map((c) => String(c).padEnd(15)).join(" ").trimEnd();
const xy = (p) => place(p.x, p.y).map((v) => v.toFixed(2));
const path = (p) => [p.a, ...p.bends.map(([x, y]) => ({ x, y })), p.b];
const lengthOf = (p) => {
  const pts = path(p);
  let sum = 0;
  for (let i = 1; i < pts.length; i++) sum += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return sum;
};
const hourly = [0.45, 0.38, 0.34, 0.33, 0.38, 0.6, 1.05, 1.45, 1.5, 1.32, 1.2, 1.15, 1.22, 1.18, 1.05, 1.0, 1.08, 1.25, 1.42, 1.38, 1.2, 0.98, 0.75, 0.56];

const inp = [
  "[TITLE]",
  " Örnek Kasaba içme suyu şebekesi",
  " Pafta için üretilmiş uydurma veridir; gerçek bir idareye ait değildir.",
  " Koordinatlar: TUREF / TM33 (EPSG:5255), metre.",
  "",
  "[JUNCTIONS]",
  ";ID              Elev            Demand          Pattern",
  ...nodes.map((n) => col([n.id, f(n.z), f(n.demand, 3), n.demand > 0 ? "GUNLUK" : ""])),
  "",
  "[RESERVOIRS]",
  ";ID              Head            Pattern",
  col([well.id, f(well.head)]),
  "",
  "[TANKS]",
  ";ID              Elevation       InitLevel       MinLevel        MaxLevel        Diameter        MinVol",
  ...[tank1, tank2].map((t) => col([t.id, f(t.elevation), f(t.init), f(t.min), f(t.max), f(t.diameter), 0])),
  "",
  "[PIPES]",
  ";ID              Node1           Node2           Length          Diameter        Roughness       MinorLoss       Status",
  ...pipes.map((p) => col([p.id, p.a.id, p.b.id, f(lengthOf(p), 1), p.diameter, p.roughness, 0, "Open"])),
  ...tankPipes.map((p) => col([p.id, p.a.id, p.b.id, f(Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y), 1), p.diameter, 140, 0, "Open"])),
  "",
  "[PUMPS]",
  ";ID              Node1           Node2           Parameters",
  col([pump.id, pump.a.id, pump.b.id, `HEAD ${pump.curve}`]),
  "",
  "[VALVES]",
  ";ID              Node1           Node2           Diameter        Type            Setting         MinorLoss",
  ...valves.map((v) => col([v.id, v.a.id, v.b.id, v.diameter, v.type, v.setting, 0])),
  "",
  "[TAGS]",
  ` LINK ${risingMain.id} TERFI_HATTI`,
  " NODE DEPO1 UST_DEPO",
  " NODE DEPO2 DOGU_DEPO",
  "",
  "[PATTERNS]",
  ";Günlük tüketim eğrisi (saatlik çarpanlar)",
  ...[0, 6, 12, 18].map((i) => col(["GUNLUK", ...hourly.slice(i, i + 6).map((v) => f(v))])),
  "",
  "[CURVES]",
  ";PUMP: kuyu pompası (debi L/s, basma yüksekliği m)",
  col(["PC1", 38, 92]),
  "",
  "[CONTROLS]",
  " LINK POMPA1 CLOSED IF NODE DEPO1 ABOVE 4.7",
  " LINK POMPA1 OPEN IF NODE DEPO1 BELOW 2.2",
  "",
  "[ENERGY]",
  " Global Efficiency  72",
  " Global Price       0",
  " Demand Charge      0",
  "",
  "[TIMES]",
  " Duration           24:00",
  " Hydraulic Timestep 1:00",
  " Quality Timestep   0:05",
  " Pattern Timestep   1:00",
  " Pattern Start      0:00",
  " Report Timestep    1:00",
  " Report Start       0:00",
  " Start ClockTime    12 am",
  " Statistic          NONE",
  "",
  "[REPORT]",
  " Status             No",
  " Summary            No",
  " Page               0",
  "",
  "[OPTIONS]",
  " Units              LPS",
  " Headloss           H-W",
  " Specific Gravity   1",
  " Viscosity          1",
  " Trials             40",
  " Accuracy           0.001",
  " Unbalanced         Continue 10",
  " Pattern            1",
  " Demand Multiplier  1.0",
  " Emitter Exponent   0.5",
  " Quality            None mg/L",
  " Tolerance          0.01",
  "",
  "[COORDINATES]",
  ";Node            X-Coord         Y-Coord",
  ...[...nodes, well, tank1, tank2].map((n) => col([n.id, ...xy(n)])),
  "",
  "[VERTICES]",
  ";Link            X-Coord         Y-Coord",
  ...pipes.flatMap((p) => p.bends.map(([x, y]) => col([p.id, ...xy({ x, y })]))),
  "",
  "[END]",
  "",
];

// ---------------------------------------------------------------------------------------- GeoJSON

const lonLat = (x, y) => toTm.inverse(place(x, y)).map((v) => Number(v.toFixed(7)));
const features = [];
// Building blocks: the land between four street corners, set back from the street.
let block = 100;
for (let r = 2; r < 7; r++)
  for (let c = 3; c < 11; c++) {
    const corners = [grid[r][c], grid[r][c + 1], grid[r + 1][c + 1], grid[r + 1][c]];
    const cx = corners.reduce((s, n) => s + n.x, 0) / 4;
    const cy = corners.reduce((s, n) => s + n.y, 0) / 4;
    const ring = corners.map((n) => {
      const d = Math.hypot(cx - n.x, cy - n.y);
      return [n.x + ((cx - n.x) * 9) / d, n.y + ((cy - n.y) * 9) / d];
    });
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[(i + 1) % 4];
      area += x1 * y2 - x2 * y1;
    }
    block += 1;
    features.push({
      type: "Feature",
      properties: { ad: `Ada ${block}`, alan_m2: Math.round(Math.abs(area) / 2) },
      geometry: { type: "Polygon", coordinates: [[...ring, ring[0]].map(([x, y]) => lonLat(x, y))] },
    });
  }
// Fire hydrants on street corners.
for (let i = 0; i < 15; i++) {
  const n = grid[1 + ((i * 5) % (ROWS - 2))][1 + ((i * 7) % (COLS - 2))];
  features.push({
    type: "Feature",
    properties: { tip: i % 4 === 0 ? "hidrant" : "yangın musluğu", no: `YM-${String(i + 1).padStart(2, "0")}` },
    geometry: { type: "Point", coordinates: lonLat(n.x + 3, n.y + 3) },
  });
}
const geojson = `{"type":"FeatureCollection","name":"ornek-mahalle","features":[\n${features.map((x) => JSON.stringify(x)).join(",\n")}\n]}\n`;

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "ornek-sebeke.inp"), inp.join("\n"), "utf8");
writeFileSync(join(outDir, "ornek-mahalle.geojson"), geojson, "utf8");
console.log(
  `ornek-sebeke.inp: ${nodes.length} kavşak, ${pipes.length + tankPipes.length} boru, ${valves.length} vana, 1 pompa, 2 depo, 1 kaynak; ` +
    `talep ${nodes.reduce((s, n) => s + n.demand, 0).toFixed(1)} L/s\nornek-mahalle.geojson: ${features.length} kayıt`,
);
