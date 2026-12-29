/**
 * EPANET 2.x input files (.inp).
 *
 * The network elements become layers with a `role`; every section is also kept as written
 * (InpDocument), so that an export gives back patterns, curves, controls and options untouched.
 */
import type { Position } from "geojson";
import { crsByEpsg, guessCrs, layersBounds } from "./crs";
import {
  FormatError,
  msg,
  type CrsInfo,
  type Feat,
  type InpDocument,
  type InpIssue,
  type Layer,
  type Msg,
  type NetworkRole,
  type PropValue,
  type Props,
  type RawDataset,
} from "./types";
import { feat, geodesicLength, LayerMaker } from "./util";

// ------------------------------------------------------------------------------------------ reading

/** Sections that are rebuilt from the layers on export. */
const GENERATED = ["JUNCTIONS", "RESERVOIRS", "TANKS", "PIPES", "PUMPS", "VALVES", "COORDINATES", "VERTICES"] as const;
type GeneratedSection = (typeof GENERATED)[number];

const ROLE_LAYER: Record<NetworkRole, { name: string; kind: "point" | "line" }> = {
  junction: { name: "Kavşaklar", kind: "point" },
  reservoir: { name: "Kaynaklar", kind: "point" },
  tank: { name: "Depolar", kind: "point" },
  pipe: { name: "Borular", kind: "line" },
  pump: { name: "Pompalar", kind: "line" },
  valve: { name: "Vanalar", kind: "line" },
};
const ROLE_ORDER: NetworkRole[] = ["pipe", "pump", "valve", "junction", "reservoir", "tank"];

/** Splits a file into its sections; lines are kept exactly as written. */
export function splitInp(text: string): InpDocument {
  const doc: InpDocument = { order: [], sections: {} };
  let current: string[] | null = null;
  for (const line of text.replace(/^\ufeff/, "").split(/\r\n|\n|\r/)) {
    const head = /^\s*\[([^\]]*)\]/.exec(line);
    if (head) {
      const name = head[1].trim().toUpperCase();
      if (!doc.sections[name]) {
        doc.sections[name] = [];
        doc.order.push(name);
      }
      current = doc.sections[name];
      continue;
    }
    if (!current) {
      // Text before the first section: kept under an empty name.
      if (!line.trim()) continue;
      doc.sections[""] = [];
      doc.order.push("");
      current = doc.sections[""];
    }
    current.push(line);
  }
  // A text that ends with a line break has no empty last line.
  const last = doc.sections[doc.order[doc.order.length - 1]];
  if (last?.length && last[last.length - 1] === "") last.pop();
  return doc;
}

/** The fields of a data line; comments (";") and blank lines give none. */
function fields(line: string): string[] {
  const cut = line.indexOf(";");
  const body = (cut >= 0 ? line.slice(0, cut) : line).trim();
  return body ? body.split(/\s+/) : [];
}

function num(text: string | undefined): number | null {
  if (text === undefined || text === "") return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function str(text: string | undefined): string | null {
  return text === undefined || text === "" ? null : text;
}

/** A number where the text is one, else the text itself (a valve setting can be a curve name). */
function numOrText(text: string | undefined): PropValue {
  return num(text) ?? str(text);
}

function sample(ids: string[]): string {
  return ids.length > 5 ? `${ids.slice(0, 5).join(", ")} …` : ids.join(", ");
}

/** Reads an EPANET input file. Coordinates stay as written ([x, y]). */
export function parseInp(text: string, name: string): RawDataset {
  const doc = splitInp(text);
  const known = ["TITLE", "JUNCTIONS", "RESERVOIRS", "TANKS", "PIPES", "PUMPS", "VALVES", "COORDINATES", "OPTIONS", "END"];
  if (!doc.order.some((s) => known.includes(s)))
    throw new FormatError(
      "Bu dosya bir EPANET (INP) dosyası gibi görünmüyor: [JUNCTIONS], [PIPES] gibi bölümler yok.",
      "This file does not look like an EPANET (INP) file: it has no sections such as [JUNCTIONS] or [PIPES].",
    );

  const warnings: Msg[] = [];
  const short: string[] = [];
  const rows = (section: string, least: number): string[][] => {
    const out: string[][] = [];
    for (const line of doc.sections[section] ?? []) {
      const f = fields(line);
      if (!f.length) continue;
      if (f.length < least) short.push(`[${section}] ${line.trim()}`);
      else out.push(f);
    }
    return out;
  };

  const coords = new Map<string, Position>();
  for (const f of rows("COORDINATES", 3)) {
    const x = num(f[1]);
    const y = num(f[2]);
    if (x === null || y === null) short.push(`[COORDINATES] ${f.join(" ")}`);
    else coords.set(f[0], [x, y]);
  }
  const vertices = new Map<string, Position[]>();
  for (const f of rows("VERTICES", 3)) {
    const x = num(f[1]);
    const y = num(f[2]);
    if (x === null || y === null) continue;
    const list = vertices.get(f[0]);
    if (list) list.push([x, y]);
    else vertices.set(f[0], [[x, y]]);
  }

  const found: Record<NetworkRole, Feat[]> = { junction: [], reservoir: [], tank: [], pipe: [], pump: [], valve: [] };
  const noPlace: string[] = [];
  const node = (role: NetworkRole, f: string[], props: Props) => {
    const p = coords.get(f[0]);
    if (p) found[role].push(feat({ type: "Point", coordinates: p }, props));
    else noPlace.push(f[0]);
  };
  for (const f of rows("JUNCTIONS", 1))
    node("junction", f, { id: f[0], elevation: num(f[1]), demand: num(f[2]), pattern: str(f[3]) });
  for (const f of rows("RESERVOIRS", 1)) node("reservoir", f, { id: f[0], head: num(f[1]), pattern: str(f[2]) });
  for (const f of rows("TANKS", 1))
    node("tank", f, {
      id: f[0],
      elevation: num(f[1]),
      initLevel: num(f[2]),
      minLevel: num(f[3]),
      maxLevel: num(f[4]),
      diameter: num(f[5]),
      minVol: num(f[6]),
      volCurve: str(f[7]),
    });

  const noEnds: string[] = [];
  const link = (role: NetworkRole, f: string[], props: Props) => {
    const a = coords.get(f[1]);
    const b = coords.get(f[2]);
    if (a && b) found[role].push(feat({ type: "LineString", coordinates: [a, ...(vertices.get(f[0]) ?? []), b] }, props));
    else noEnds.push(f[0]);
  };
  for (const f of rows("PIPES", 3))
    link("pipe", f, {
      id: f[0],
      node1: f[1],
      node2: f[2],
      length: num(f[3]),
      diameter: num(f[4]),
      roughness: num(f[5]),
      minorLoss: num(f[6]),
      status: str(f[7]),
    });
  for (const f of rows("PUMPS", 3))
    link("pump", f, { id: f[0], node1: f[1], node2: f[2], parameters: str(f.slice(3).join(" ")) });
  for (const f of rows("VALVES", 3))
    link("valve", f, {
      id: f[0],
      node1: f[1],
      node2: f[2],
      diameter: num(f[3]),
      type: str(f[4]?.toUpperCase()),
      setting: numOrText(f[5]),
      minorLoss: num(f[6]),
    });

  if (noPlace.length)
    warnings.push(
      msg(
        `${noPlace.length} düğümün [COORDINATES] bölümünde koordinatı yok, haritaya konamadı: ${sample(noPlace)}.`,
        `${noPlace.length} nodes have no coordinates in [COORDINATES] and could not be put on the map: ${sample(noPlace)}.`,
      ),
    );
  if (noEnds.length)
    warnings.push(
      msg(
        `${noEnds.length} boru, pompa ya da vana atlandı, çünkü uç düğümünün koordinatı yok: ${sample(noEnds)}.`,
        `${noEnds.length} pipes, pumps or valves were skipped because an end node has no coordinates: ${sample(noEnds)}.`,
      ),
    );
  if (short.length)
    warnings.push(
      msg(`${short.length} satır anlaşılamadı ve atlandı: ${sample(short)}.`, `${short.length} lines could not be understood and were skipped: ${sample(short)}.`),
    );

  const maker = new LayerMaker(name);
  for (const role of ROLE_ORDER) {
    if (!found[role].length) continue;
    maker.get(role, ROLE_LAYER[role].name, ROLE_LAYER[role].kind, { role }).features = found[role];
  }
  const total = ROLE_ORDER.reduce((n, role) => n + found[role].length, 0);
  if (!total) warnings.push(msg("Dosyada koordinatı olan ağ elemanı bulunamadı.", "No network element with coordinates was found in the file."));

  // EPANET has no place for a coordinate system, so people note it in the title ("EPSG:5255").
  // The coordinates alone cannot tell the 3° zones apart: every zone has the same eastings.
  const noted = Number(/\bEPSG\s*:\s*(\d{4,5})\b/i.exec((doc.sections.TITLE ?? []).join("\n"))?.[1]);
  const guessed = guessCrs(layersBounds(maker.layers));
  const crs: CrsInfo = noted && crsByEpsg(noted) && guessed.source !== "unknown" ? { epsg: noted, source: "file" } : guessed;
  if (crs.source === "guess")
    warnings.push(
      msg(
        "EPANET dosyaları koordinat sistemini yazmaz; koordinatlara bakılarak tahmin edildi. Harita yanlış yerdeyse koordinat sistemini değiştirin.",
        "EPANET files do not name their coordinate system; it was guessed from the coordinates. If the drawing sits in the wrong place, change it.",
        "crs",
      ),
    );
  else if (crs.source === "unknown" && total)
    warnings.push(
      msg(
        "Koordinat sistemi anlaşılamadı; ağ şema koordinatlarında çizilmiş olabilir. Koordinat sistemini elle seçin.",
        "The coordinate system could not be worked out; the network may be drawn in schematic coordinates. Choose the system yourself.",
        "crs",
      ),
    );

  return {
    name,
    format: "inp",
    layers: maker.layers,
    crs,
    warnings,
    inp: doc,
    stats: {
      junctions: found.junction.length,
      reservoirs: found.reservoir.length,
      tanks: found.tank.length,
      pipes: found.pipe.length,
      pumps: found.pump.length,
      valves: found.valve.length,
    },
  };
}

// ------------------------------------------------------------------------------------------ writing

interface OutNode {
  id: string;
  role: "junction" | "reservoir" | "tank";
  xy: Position;
  /** The same place in lon/lat. */
  lonlat: Position;
  layerId: string;
  featId: string;
  props: Props;
}

interface OutLink {
  id: string;
  role: "pipe" | "pump" | "valve";
  node1: string;
  node2: string;
  /** Projected points, both ends included. */
  path: Position[];
  /** Length in metres measured on the lon/lat geometry. */
  measured: number;
  props: Props;
}

/** EPANET ids: at most 31 characters, no blanks, semicolons or quotes. */
function cleanId(v: PropValue | undefined): string {
  if (v == null) return "";
  return String(v).trim().replace(/[\s;"]+/g, "_").slice(0, 31);
}

/** Hands out ids that are not taken yet. A made-up id never equals a `reserved` one. */
class IdPool {
  private readonly used = new Set<string>();
  readonly reserved = new Set<string>();
  private next = 1;

  constructor(private readonly prefix: string) {}

  /** `wanted` when it is free, else a new id. */
  take(wanted: string): string {
    let id = wanted;
    if (!id || this.used.has(id)) do id = `${this.prefix}${this.next++}`;
    while (this.used.has(id) || this.reserved.has(id));
    this.used.add(id);
    return id;
  }
}

/** Finds nodes by position: nodes within `tolerance` of a point count as that point. */
class NodeIndex {
  private readonly cells = new Map<string, OutNode[]>();

  constructor(private readonly tolerance: number) {}

  private cell(v: number): number {
    return Math.floor(v / this.tolerance);
  }

  add(node: OutNode): void {
    const key = `${this.cell(node.xy[0])},${this.cell(node.xy[1])}`;
    const list = this.cells.get(key);
    if (list) list.push(node);
    else this.cells.set(key, [node]);
  }

  find(p: Position): OutNode | null {
    const cx = this.cell(p[0]);
    const cy = this.cell(p[1]);
    let best: OutNode | null = null;
    let bestDist = this.tolerance;
    for (let ix = cx - 1; ix <= cx + 1; ix++)
      for (let iy = cy - 1; iy <= cy + 1; iy++)
        for (const node of this.cells.get(`${ix},${iy}`) ?? []) {
          const dist = Math.hypot(node.xy[0] - p[0], node.xy[1] - p[1]);
          if (dist <= bestDist) {
            best = node;
            bestDist = dist;
          }
        }
    return best;
  }
}

function numberOf(v: PropValue | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** A number as short as it can be written without losing more than `decimals` places. */
function fmt(v: number, decimals = 4): string {
  return String(Number(v.toFixed(decimals)));
}

/** Metres keep millimetres; degrees keep eight places. */
function fmtCoord(v: number): string {
  return Math.abs(v) > 360 ? v.toFixed(3) : v.toFixed(8);
}

function row(cells: (string | null)[]): string {
  const filled = cells.map((c) => c ?? "");
  while (filled.length && filled[filled.length - 1] === "") filled.pop();
  return " " + filled.map((c, i) => (i === filled.length - 1 ? c : c.padEnd(15) + " ")).join("") + "\t;";
}

function header(cells: string[]): string {
  return ";" + cells.map((c) => c.padEnd(15)).join(" ").trimEnd();
}

/** Each LineString of a feature, with MultiLineStrings taken apart. */
function linesOf(f: Feat): Position[][] {
  if (f.geometry.type === "LineString") return [f.geometry.coordinates];
  if (f.geometry.type === "MultiLineString") return f.geometry.coordinates;
  return [];
}

function pointsOf(f: Feat): Position[] {
  if (f.geometry.type === "Point") return [f.geometry.coordinates];
  if (f.geometry.type === "MultiPoint") return f.geometry.coordinates;
  return [];
}

/** What a file needs besides the network when there is no document to copy from. */
const MINIMAL: Record<string, string[]> = {
  TITLE: [" Pafta", ""],
  OPTIONS: [
    " Units              LPS",
    " Headloss           H-W",
    " Specific Gravity   1",
    " Viscosity          1",
    " Trials             40",
    " Accuracy           0.001",
    " Unbalanced         Continue 10",
    " Pattern            1",
    " Demand Multiplier  1.0",
    "",
  ],
  TIMES: [
    " Duration           0:00",
    " Hydraulic Timestep 1:00",
    " Pattern Timestep   1:00",
    " Report Timestep    1:00",
    " Start ClockTime    12 am",
    "",
  ],
  REPORT: [" Status             No", " Summary            No", " Page               0", ""],
};

/** Two pipe ends or nodes closer than this are one place (metres; about the same in degrees). */
export const SNAP_METRES = 0.01;
export const SNAP_DEGREES = 1e-7;
/** A new junction this close to another line is reported as touching it. Snapping to an edge on the map leaves millimetres. */
const TOUCH_METRES = 0.1;
/** Above this many new junctions the drawing was no network to begin with; touching lines are not looked for. */
const TOUCH_LIMIT = 500;

export interface InpWriteOptions {
  /** Ends and nodes within this many output units are one place. */
  snap?: number;
  /** Measure on the output coordinates, for drawings whose lon/lat are only a stand-in. */
  planar?: boolean;
}

export interface InpOutput {
  text: string;
  issues: InpIssue[];
  warnings: Msg[];
}

function liesOn(p: Position, path: Position[], tolerance: number): boolean {
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1];
    const dx = path[i][0] - ax;
    const dy = path[i][1] - ay;
    const len2 = dx * dx + dy * dy;
    const k = len2 ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2)) : 0;
    if (Math.hypot(ax + k * dx - p[0], ay + k * dy - p[1]) <= tolerance) return true;
  }
  return false;
}

/** Ids the file's other sections still use although the element is no longer written. */
function danglingIds(doc: InpDocument, nodeIds: Set<string>, linkIds: Set<string>): string[] {
  const first = (names: string[]) => names.flatMap((s) => (doc.sections[s] ?? []).map((l) => fields(l)[0]).filter(Boolean));
  const goneNodes = new Set(first(["JUNCTIONS", "RESERVOIRS", "TANKS"]).filter((id) => !nodeIds.has(id)));
  const goneLinks = new Set(first(["PIPES", "PUMPS", "VALVES"]).filter((id) => !linkIds.has(id)));
  if (!goneNodes.size && !goneLinks.size) return [];
  const out = new Set<string>();
  const look = (section: string, node: string | undefined, link: string | undefined) => {
    if (node && goneNodes.has(node)) out.add(`${node} [${section}]`);
    if (link && goneLinks.has(link)) out.add(`${link} [${section}]`);
  };
  for (const s of ["DEMANDS", "EMITTERS", "QUALITY", "SOURCES", "MIXING"]) for (const l of doc.sections[s] ?? []) look(s, fields(l)[0], undefined);
  for (const l of doc.sections.STATUS ?? []) look("STATUS", undefined, fields(l)[0]);
  for (const l of doc.sections.TAGS ?? []) {
    const f = fields(l);
    if (/^NODE$/i.test(f[0] ?? "")) look("TAGS", f[1], undefined);
    else look("TAGS", undefined, f[1]);
  }
  for (const s of ["CONTROLS", "RULES"])
    for (const l of doc.sections[s] ?? [])
      for (const m of fields(l).join(" ").matchAll(/\b(?:(LINK|PIPE|PUMP|VALVE)|NODE|JUNCTION|JUNC|TANK|RESERVOIR|RESERV)\s+(\S+)/gi))
        look(s, m[1] ? undefined : m[2], m[1] ? m[2] : undefined);
  return [...out];
}

/**
 * Writes an EPANET input file.
 *
 * The network sections are rebuilt from the layers (found by `role`; a line layer without a role
 * is written as pipes, a point layer without one as junctions). Every other section is copied
 * from `doc` as it was read. `layers` hold lon/lat; `project` gives the coordinates to write.
 *
 * The drawing decides what is connected. A line end belongs to the node that lies under it, within
 * `snap`; the node its attributes name is used only when it does lie there. An end with no node
 * under it gets a new junction. Every such decision that is not what the attributes say, and every
 * junction made for a network that was read as one, is listed in `issues`.
 */
export function buildInp(
  layers: Layer[],
  doc: InpDocument | undefined,
  project: (lonlat: Position) => Position,
  { snap = SNAP_METRES, planar = false }: InpWriteOptions = {},
): InpOutput {
  const nodeIds = new IdPool("J");
  const linkIds = new IdPool("L");
  const nodes: OutNode[] = [];
  const byId = new Map<string, OutNode>();
  const index = new NodeIndex(snap);
  const issues: InpIssue[] = [];
  const warnings: Msg[] = [];
  const made: { node: OutNode; issue: InpIssue }[] = [];
  const network = Boolean(doc) || layers.some((l) => l.role);
  const flat = (path: Position[]) => path.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);
  const addNode = (node: Omit<OutNode, "id">, wanted: string): OutNode => {
    const added: OutNode = { ...node, id: nodeIds.take(wanted) };
    nodes.push(added);
    // The first of two nodes of one name keeps it; the other is found by its place.
    if (added.id === wanted || !wanted) byId.set(added.id, added);
    index.add(added);
    return added;
  };

  // Nodes named by their layer first, so that generated ids never take a name the file uses.
  const nodeRole = (l: Layer): OutNode["role"] | null =>
    l.role === "junction" || l.role === "reservoir" || l.role === "tank" ? l.role : !l.role && l.kind === "point" ? "junction" : null;
  const linkRole = (l: Layer): OutLink["role"] | null =>
    l.role === "pipe" || l.role === "pump" || l.role === "valve" ? l.role : !l.role && l.kind === "line" ? "pipe" : null;
  const ordered = [...layers].sort((a, b) => Number(!a.role) - Number(!b.role));
  for (const layer of ordered)
    for (const { properties: p } of layer.features) {
      (nodeRole(layer) ? nodeIds : linkIds).reserved.add(cleanId(p.id ?? p.ID));
      if (linkRole(layer)) for (const v of [p.node1, p.node2]) nodeIds.reserved.add(cleanId(v));
    }
  const renamed: string[] = [];
  for (const layer of ordered) {
    const role = nodeRole(layer);
    if (!role) continue;
    for (const f of layer.features)
      for (const p of pointsOf(f)) {
        const xy = project(p);
        const under = index.find(xy);
        const wanted = cleanId(f.properties.id ?? f.properties.ID);
        const node = addNode({ role, xy, lonlat: p, layerId: layer.id, featId: f.id, props: f.properties }, wanted);
        if (wanted && node.id !== wanted) renamed.push(`${wanted} → ${node.id}`);
        if (under && network) issues.push({ kind: "overlap", layerId: layer.id, featId: f.id, at: p, id: node.id, node: under.id });
      }
  }
  const links: OutLink[] = [];
  let noDiameter = 0;
  let noRoughness = 0;
  for (const layer of ordered) {
    const role = linkRole(layer);
    if (!role) continue;
    for (const f of layer.features)
      for (const path of linesOf(f)) {
        if (path.length < 2) continue;
        const xy = path.map(project);
        const wantedLink = cleanId(f.properties.id ?? f.properties.ID);
        const linkId = linkIds.take(wantedLink);
        if (wantedLink && wantedLink !== linkId) renamed.push(`${wantedLink} → ${linkId}`);
        const end = (value: PropValue | undefined, i: number): OutNode => {
          const at = xy[i];
          const name = cleanId(value);
          const named = name ? byId.get(name) : undefined;
          const off = named ? Math.hypot(named.xy[0] - at[0], named.xy[1] - at[1]) : 0;
          if (named && off <= snap) return named;
          const where = { layerId: layer.id, featId: f.id, at: path[i], id: linkId };
          const from = name ? { was: name, away: named ? (planar ? off : geodesicLength([named.lonlat, path[i]])) : undefined } : {};
          const found = index.find(at);
          if (found) {
            if (name) issues.push({ kind: "relinked", ...where, ...from, node: found.id });
            return found;
          }
          const node = addNode({ role: "junction", xy: at, lonlat: path[i], layerId: layer.id, featId: f.id, props: {} }, named ? "" : name);
          const issue: InpIssue = { kind: "created", ...where, ...from, node: node.id };
          made.push({ node, issue });
          if (network) issues.push(issue);
          return node;
        };
        const a = end(f.properties.node1, 0);
        const b = end(f.properties.node2, xy.length - 1);
        if (a === b) {
          // EPANET refuses a file with such a link, and no water would flow in it.
          issues.push({ kind: "loop", layerId: layer.id, featId: f.id, at: path[0], id: linkId, node: a.id });
          continue;
        }
        if (role === "pipe") {
          if (numberOf(f.properties.diameter ?? f.properties.CAP) === null) noDiameter += 1;
          if (numberOf(f.properties.roughness) === null) noRoughness += 1;
        }
        links.push({ id: linkId, role, node1: a.id, node2: b.id, path: xy, measured: planar ? flat(xy) : geodesicLength(path), props: f.properties });
      }
  }

  // An end dropped on the middle of a pipe looks connected on the map, but EPANET joins pipes only at nodes.
  if (network && made.length <= TOUCH_LIMIT) {
    const tolerance = snap * (TOUCH_METRES / SNAP_METRES);
    for (const { node, issue } of made) issue.touches = links.find((l) => l.node1 !== node.id && l.node2 !== node.id && liesOn(node.xy, l.path, tolerance))?.id;
  }

  const lengthOf = (l: OutLink): number => {
    const v = numberOf(l.props.length);
    return v !== null && v > 0 ? v : Math.max(l.measured, 0.01);
  };
  const pipes = links.filter((l) => l.role === "pipe");
  const before = new Map((doc?.sections.PIPES ?? []).map((l) => fields(l)).map((f) => [f[0], num(f[3])]));
  const changed = pipes.filter((l) => Math.abs((before.get(l.id) ?? lengthOf(l)) - lengthOf(l)) > 0.005);
  if (changed.length)
    warnings.push(
      msg(
        `${changed.length} borunun boyu kaynak dosyadakinden farklı, çünkü çizimi ya da boy alanı değişti: ${sample(changed.map((l) => l.id))}.`,
        `Pipes with another length than in the source file, because their drawing or their length field changed: ${changed.length} (${sample(changed.map((l) => l.id))}).`,
      ),
    );
  // Measured lengths of a drawing without a coordinate system mean nothing.
  const apart = network && !planar ? pipes.filter((l) => Math.abs(lengthOf(l) - l.measured) > Math.max(1, 0.1 * l.measured)) : [];
  if (apart.length)
    warnings.push(
      msg(
        `${apart.length} borunun yazılı boyu çizilen boyundan %10'dan fazla farklı; yazılı boy korundu: ${sample(apart.map((l) => l.id))}.`,
        `The stated length of ${apart.length} pipes differs from the drawn one by more than 10%; the stated one was kept: ${sample(apart.map((l) => l.id))}.`,
      ),
    );
  const noElevation = nodes.filter((x) => x.role === "junction" && numberOf(x.props.elevation ?? x.props.KOT) === null).length;
  if (made.length && !network)
    warnings.push(
      msg(
        `Çizgi uçlarına ${made.length} yeni kavşak eklendi; 1 cm'den yakın uçlar aynı kavşağa bağlandı.`,
        `${made.length} new junctions were added at line ends; ends closer than 1 cm share one.`,
      ),
    );
  if (noDiameter || noRoughness)
    warnings.push(
      msg(
        `Değeri olmayan borulara varsayılan yazıldı: ${noDiameter} boruya çap 100 mm, ${noRoughness} boruya pürüzlülük 130.`,
        `Pipes without a value were given a default: diameter 100 mm for ${noDiameter}, roughness 130 for ${noRoughness}.`,
      ),
    );
  if (noElevation)
    warnings.push(
      msg(
        `${noElevation} kavşağın kotu yok; 0 yazıldı. Basınçlar kot girilmeden doğru çıkmaz.`,
        `Junctions without an elevation: ${noElevation}; 0 was written. Pressures are wrong until it is filled in.`,
      ),
    );
  if (renamed.length)
    warnings.push(
      msg(
        `Aynı adı taşıyan ${renamed.length} öğeye yeni ad verildi: ${sample(renamed)}.`,
        `${renamed.length} elements shared a name with another and got a new one: ${sample(renamed)}.`,
      ),
    );
  const dangling = doc ? danglingIds(doc, new Set(nodes.map((x) => x.id)), new Set(links.map((x) => x.id))) : [];
  if (dangling.length)
    warnings.push(
      msg(
        `Artık ağda olmayan ${dangling.length} öğe dosyanın başka bölümlerinde geçiyor; EPANET dosyayı açarken hata verir: ${sample(dangling)}.`,
        `${dangling.length} elements that are no longer in the network are still used in other sections; EPANET will report an error when it opens the file: ${sample(dangling)}.`,
      ),
    );

  const n = (v: PropValue | undefined, fallback: number, decimals = 4): string => fmt(numberOf(v) ?? fallback, decimals);
  const s = (v: PropValue | undefined, fallback = ""): string => (v == null || v === "" ? fallback : String(v).trim());

  const built: Record<GeneratedSection, string[]> = {
    JUNCTIONS: [header(["ID", "Elev", "Demand", "Pattern"])],
    RESERVOIRS: [header(["ID", "Head", "Pattern"])],
    TANKS: [header(["ID", "Elevation", "InitLevel", "MinLevel", "MaxLevel", "Diameter", "MinVol", "VolCurve"])],
    PIPES: [header(["ID", "Node1", "Node2", "Length", "Diameter", "Roughness", "MinorLoss", "Status"])],
    PUMPS: [header(["ID", "Node1", "Node2", "Parameters"])],
    VALVES: [header(["ID", "Node1", "Node2", "Diameter", "Type", "Setting", "MinorLoss"])],
    COORDINATES: [header(["Node", "X-Coord", "Y-Coord"])],
    VERTICES: [header(["Link", "X-Coord", "Y-Coord"])],
  };
  const count: Record<GeneratedSection, number> = {
    JUNCTIONS: 0, RESERVOIRS: 0, TANKS: 0, PIPES: 0, PUMPS: 0, VALVES: 0, COORDINATES: 0, VERTICES: 0,
  };
  const push = (section: GeneratedSection, cells: (string | null)[]) => {
    built[section].push(row(cells));
    count[section] += 1;
  };

  for (const node of nodes) {
    const p = node.props;
    if (node.role === "junction")
      push("JUNCTIONS", [node.id, n(p.elevation ?? p.KOT, 0), n(p.demand, 0, 6), s(p.pattern)]);
    else if (node.role === "reservoir") push("RESERVOIRS", [node.id, n(p.head ?? p.elevation, 0), s(p.pattern)]);
    else {
      const curve = s(p.volCurve);
      push("TANKS", [
        node.id,
        n(p.elevation, 0),
        n(p.initLevel, 1),
        n(p.minLevel, 0),
        n(p.maxLevel, 3),
        n(p.diameter, 10),
        p.minVol != null || curve ? n(p.minVol, 0) : "",
        curve,
      ]);
    }
    push("COORDINATES", [node.id, fmtCoord(node.xy[0]), fmtCoord(node.xy[1])]);
  }
  for (const link of links) {
    const p = link.props;
    if (link.role === "pipe") {
      push("PIPES", [
        link.id,
        link.node1,
        link.node2,
        fmt(lengthOf(link), 3),
        n(p.diameter ?? p.CAP, 100),
        n(p.roughness, 130),
        n(p.minorLoss, 0),
        s(p.status, "Open"),
      ]);
    } else if (link.role === "pump") push("PUMPS", [link.id, link.node1, link.node2, s(p.parameters, "POWER 10")]);
    else {
      const setting = p.setting == null || p.setting === "" ? "0" : typeof p.setting === "number" ? fmt(p.setting) : String(p.setting);
      push("VALVES", [link.id, link.node1, link.node2, n(p.diameter, 100), s(p.type, "TCV"), setting, n(p.minorLoss, 0)]);
    }
    for (const bend of link.path.slice(1, -1)) push("VERTICES", [link.id, fmtCoord(bend[0]), fmtCoord(bend[1])]);
  }

  // Section order: the file's own; sections it did not have go to their usual place.
  const source: InpDocument = doc ?? { order: ["TITLE", "OPTIONS", "TIMES", "REPORT", "END"], sections: MINIMAL };
  const generated = new Set<string>(GENERATED);
  const order = source.order.filter((name) => name !== "END");
  const insert = (name: GeneratedSection, before: () => number) => {
    if (order.includes(name) || !count[name]) return;
    order.splice(before(), 0, name);
  };
  const afterTitle = () => {
    const firstOther = order.findIndex((name) => name !== "" && name !== "TITLE" && !generated.has(name));
    const lastNetwork = Math.max(...GENERATED.slice(0, 6).map((name) => order.indexOf(name)));
    return lastNetwork >= 0 ? lastNetwork + 1 : firstOther >= 0 ? firstOther : order.length;
  };
  for (const name of GENERATED.slice(0, 6)) insert(name, afterTitle);
  insert("COORDINATES", () => order.length);
  insert("VERTICES", () => order.indexOf("COORDINATES") + 1 || order.length);

  const out: string[] = [];
  for (const name of order) {
    if (name !== "") out.push(`[${name}]`);
    out.push(...(generated.has(name) ? [...built[name as GeneratedSection], ""] : source.sections[name] ?? []));
  }
  out.push("[END]", ...(source.sections.END ?? []));
  return { text: out.join("\n") + "\n", issues, warnings };
}

/** An issue as a sentence. */
export function issueText(i: InpIssue): Msg {
  const m = (lang: string) => (i.away ?? 0).toLocaleString(lang, { maximumFractionDigits: (i.away ?? 0) < 10 ? 2 : 0 });
  const [tr, en] = [m("tr-TR"), m("en-US")];
  if (i.kind === "loop")
    return msg(
      `${i.id}: iki ucu da ${i.node} düğümünde. EPANET böyle bir hattı kabul etmez; yazılmadı.`,
      `${i.id}: both ends are on node ${i.node}. EPANET does not accept such a link; it was left out.`,
    );
  if (i.kind === "overlap")
    return msg(`${i.id} ile ${i.node} aynı yerde duran iki ayrı düğüm; birbirine bağlı değil.`, `${i.id} and ${i.node} are two separate nodes in one place; they are not connected.`);
  if (i.kind === "relinked")
    return i.away === undefined
      ? msg(`${i.id}: ${i.was} adlı düğüm yok; ucu, altındaki ${i.node} düğümüne bağlandı.`, `${i.id}: there is no node named ${i.was}; its end was linked to ${i.node}, which lies under it.`)
      : msg(`${i.id}: ucu ${i.was} yerine, altındaki ${i.node} düğümüne bağlandı.`, `${i.id}: its end was linked to ${i.node}, which lies under it, instead of ${i.was}.`);
  const touch = i.touches
    ? msg(` ${i.touches} hattına değiyor ama ona bağlı değil.`, ` It touches ${i.touches} but is not connected to it.`)
    : msg("", "");
  if (!i.was) return msg(`${i.id}: boştaki ucuna ${i.node} kavşağı eklendi.${touch.tr}`, `${i.id}: junction ${i.node} was added at its free end.${touch.en}`);
  if (i.away === undefined)
    return msg(
      `${i.id}: ${i.was} düğümü dışa aktarılan katmanlarda yok; yerine ${i.node} kavşağı yazıldı.${touch.tr}`,
      `${i.id}: node ${i.was} is not in the exported layers; junction ${i.node} was written in its place.${touch.en}`,
    );
  return msg(
    `${i.id}: ucu ${i.was} düğümünden ${tr} m uzakta, artık ona bağlı değil; ucuna ${i.node} kavşağı eklendi.${touch.tr}`,
    `${i.id}: its end is ${en} m away from ${i.was} and no longer connected to it; junction ${i.node} was added at the end.${touch.en}`,
  );
}

/** The text of `buildInp` alone. */
export function writeInp(layers: Layer[], doc: InpDocument | undefined, project: (lonlat: Position) => Position, snap?: number): string {
  return buildInp(layers, doc, project, { snap }).text;
}
