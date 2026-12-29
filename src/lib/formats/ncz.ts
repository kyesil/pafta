/**
 * Netcad 8 drawings (.ncz), read-only.
 *
 * The format is not published; what is read here was worked out from Netcad 8.0.1 files:
 * a layer table ("fd ?? 12 00 <length> <name>" entries after NC_DEFAULT), then entity records that
 * start with 15 <colour> 00 00 00 00 <kind> <layer>. Kind 1 is a point (z value and a name), 2 a line
 * (two points), 5 a text (height, angle, string in code page 1254). Coordinates are doubles in the
 * order north, east. Blocks, polylines and attribute tables are not read.
 *
 * Netcad water drawings keep a pipe's diameter and material in a text next to the line ("110 PVC").
 * After reading, every such label is put on its line, and line pieces are merged into pipes.
 */
import type { Position } from "geojson";
import { crsByEpsg, guessCrs, layersBounds } from "./crs";
import { FormatError, msg, type CrsInfo, type Msg, type Props, type RawDataset } from "./types";
import { feat, foldUpper, LayerMaker } from "./util";

// ------------------------------------------------------------------------------------------ reading

export interface NczText {
  layer: number;
  x: number;
  y: number;
  text: string;
  /** As stored in the file: radians, counter-clockwise from east, not limited to one turn. */
  angle: number;
  height: number;
}

export interface NczPoint {
  layer: number;
  x: number;
  y: number;
  z: number;
  name: string;
}

export interface NczRaw {
  epsg: number | null;
  layers: string[];
  /** Layer index of every line. */
  lineLayer: number[];
  /** x1, y1, x2, y2 of every line, one after the other. */
  lineXY: number[];
  texts: NczText[];
  points: NczPoint[];
}

const SRS_OPEN = bytes("<SRS>EPSG:");
const SRS_CLOSE = bytes("</SRS>");
const DEFAULT_LAYER = bytes("NC_DEFAULT");

function bytes(ascii: string): Uint8Array {
  return Uint8Array.from(ascii, (c) => c.charCodeAt(0));
}

function indexOfBytes(d: Uint8Array, pattern: Uint8Array, from = 0, to = d.length): number {
  const last = Math.min(to, d.length) - pattern.length;
  outer: for (let i = Math.max(0, from); i <= last; i++) {
    for (let k = 0; k < pattern.length; k++) if (d[i + k] !== pattern[k]) continue outer;
    return i;
  }
  return -1;
}

function readEpsg(d: Uint8Array): number | null {
  let at = indexOfBytes(d, SRS_OPEN);
  while (at >= 0) {
    let i = at + SRS_OPEN.length;
    let code = 0;
    let digits = 0;
    while (i < d.length && d[i] >= 0x30 && d[i] <= 0x39 && digits < 6) {
      code = code * 10 + (d[i] - 0x30);
      digits += 1;
      i += 1;
    }
    if ((digits === 4 || digits === 5) && indexOfBytes(d, SRS_CLOSE, i, i + SRS_CLOSE.length) === i) return code;
    at = indexOfBytes(d, SRS_OPEN, at + 1);
  }
  return null;
}

/** Reads the entities of a drawing. Throws when the file has no Netcad layer table. */
export function readNczRaw(buf: ArrayBuffer): NczRaw {
  const d = new Uint8Array(buf);
  const dv = new DataView(buf);
  const size = d.length;
  const cp1254 = new TextDecoder("windows-1254");
  const decode = (from: number, n: number) => cp1254.decode(d.subarray(from, Math.min(size, from + n)));

  const start = indexOfBytes(d, DEFAULT_LAYER);
  if (start < 0) throw new FormatError("Bu dosya bir Netcad çizimi (NCZ) gibi görünmüyor: katman tablosu bulunamadı.", "This file does not look like a Netcad drawing (NCZ): no layer table was found.");

  // Layer table: the first entry is Netcad's default layer, the rest follow within 120 bytes of each other.
  const layers = ["NC_DEFAULT"];
  let pos = start;
  for (;;) {
    let found = -1;
    const end = Math.min(size, pos + 120) - 5;
    for (let i = pos; i <= end; i++) {
      if (d[i] === 0xfd && d[i + 2] === 0x12 && d[i + 3] === 0x00 && d[i + 4] >= 1 && d[i + 4] <= 0x40) {
        found = i;
        break;
      }
    }
    if (found < 0) break;
    const n = d[found + 4];
    layers.push(decode(found + 5, n));
    pos = found + 5 + n;
  }

  // A coordinate pair is taken as one only when it is TM / UTM metres inside Türkiye; this is what
  // tells real records from bytes that merely look like a record header.
  let px = 0;
  let py = 0;
  const pair = (o: number): boolean => {
    if (o < 0 || o + 16 > size) return false;
    const n = dv.getFloat64(o, true);
    const e = dv.getFloat64(o + 8, true);
    if (!(n > 3.0e6 && n < 5.0e6 && e > 1.0e5 && e < 9.0e5)) return false;
    px = e;
    py = n;
    return true;
  };

  const raw: NczRaw = { epsg: readEpsg(d), layers, lineLayer: [], lineXY: [], texts: [], points: [] };
  const last = size - 8;
  for (let i = 0; i <= last; i++) {
    if (d[i] !== 0x15 || d[i + 2] !== 0 || d[i + 3] !== 0 || d[i + 4] !== 0 || d[i + 5] !== 0) continue;
    const kind = d[i + 6];
    const layer = d[i + 7];
    if ((kind !== 1 && kind !== 2 && kind !== 5) || layer === 0xff) continue;
    const head = i;
    i += 7; // a header is never looked for inside another one
    if (!pair(head + 8)) continue;
    const x1 = px;
    const y1 = py;
    // After the first point: a z value, attributes, the bounding box (two points), 4 bytes, then the payload.
    let j = head + 28;
    while (j < head + 140 && !pair(j)) j++;
    if (j >= head + 140 || !pair(j + 16)) continue;
    const payload = j + 36;
    if (kind === 2) {
      if (pair(payload)) {
        raw.lineLayer.push(layer);
        raw.lineXY.push(x1, y1, px, py);
      }
    } else if (kind === 5) {
      // The string follows "4d 00 01 <length>"; height and angle are the two floats before that mark.
      const to = Math.min(size, j + 64) - 4;
      for (let t = j + 32; t <= to; t++) {
        if (d[t] === 0x4d && d[t + 1] === 0x00 && d[t + 2] === 0x01 && d[t + 3] !== 0) {
          raw.texts.push({
            layer,
            x: x1,
            y: y1,
            text: decode(t + 4, d[t + 3]),
            angle: dv.getFloat32(t - 4, true),
            height: dv.getFloat32(t - 8, true),
          });
          break;
        }
      }
    } else {
      const n = payload < size ? d[payload] : 0;
      const name = n > 0 && n < 40 ? decode(payload + 1, n) : "";
      raw.points.push({
        layer,
        x: x1,
        y: y1,
        z: dv.getFloat32(head + 24, true),
        name: /[\u0000-\u001f\u007f-\u009f\ufffd]/.test(name) ? "" : name,
      });
    }
  }
  return raw;
}

// ------------------------------------------------------------------------------------------ labels

/** Pipe materials as drawn → common names. */
const MATERIALS: Record<string, string> = {
  PVC: "PVC",
  POLIETILEN: "PE", POLITREN: "PE", KANGAL: "PE", PE: "PE", HDPE: "PE", PE100: "PE", PE80: "PE",
  PIK: "Dökme demir", DOKME: "Dökme demir", FONT: "Dökme demir",
  ACB: "Asbestli çimento", AC: "Asbestli çimento",
  DEMIR: "Galvaniz", GALVANIZ: "Galvaniz",
  CELIK: "Çelik", DUKTIL: "Duktil", CTP: "CTP",
};

const LABEL = /^\s*(\d+(?:[.,]\d+)?)\s*(''|"|”)?\s*(.*?)\s*$/;

export interface PipeLabel {
  /** Diameter in millimetres. */
  mm: number;
  material: string;
  /** The label as drawn, single-spaced. */
  text: string;
}

/**
 * "110 PVC" → 110 mm PVC; "2'' DEMİR" → 51 mm Galvaniz; null when the text is no pipe label.
 * The word after the number has to be a known pipe material, so that notes such as "12 NOLU KUYU"
 * are not taken for a diameter.
 */
export function parseLabel(text: string): PipeLabel | null {
  const m = LABEL.exec(text);
  if (!m || !m[3]) return null;
  const size = Number(m[1].replace(",", "."));
  const mm = Math.round(m[2] ? size * 25.4 : size);
  if (!(mm >= 10 && mm <= 3000)) return null;
  const word = foldUpper(m[3]).split(/\s+/)[0].replace(/[^A-Z0-9]+$/, "");
  const material = MATERIALS[word];
  if (!material) return null;
  return { mm, material, text: text.trim().split(/\s+/).join(" ") };
}

/** A text belongs to a line within this many metres. */
const LABEL_DISTANCE = 5;
/** Size of the lookup cells in metres; has to be well above LABEL_DISTANCE. */
const CELL = 25;
/** A layer is a pipe layer when at least this share of its pieces has a diameter from a label. */
const PIPE_LAYER_SHARE = 0.2;

type Source = "etiket" | "komsu" | "varsayilan";

/** Bucket index of segments: every segment is listed in the cells it passes through. */
class SegmentGrid {
  private readonly cells = new Map<number, number[]>();

  private static key(x: number, y: number): number {
    return Math.floor(x / CELL) * 4194304 + Math.floor(y / CELL);
  }

  add(item: number, ax: number, ay: number, bx: number, by: number): void {
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (CELL / 2)));
    let lastKey = NaN;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const key = SegmentGrid.key(ax + (bx - ax) * t, ay + (by - ay) * t);
      if (key === lastKey) continue;
      lastKey = key;
      const cell = this.cells.get(key);
      if (cell) cell.push(item);
      else this.cells.set(key, [item]);
    }
  }

  /** Calls back with the segments in the cell of the point and the eight cells around it. */
  near(x: number, y: number, cb: (item: number) => void): void {
    for (let dx = -CELL; dx <= CELL; dx += CELL)
      for (let dy = -CELL; dy <= CELL; dy += CELL) {
        const cell = this.cells.get(SegmentGrid.key(x + dx, y + dy));
        if (cell) for (const item of cell) cb(item);
      }
  }
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const ll = dx * dx + dy * dy;
  const t = ll === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / ll));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The key with the highest count; the one seen first wins a tie. */
function mostCommon(counts: Map<number, number>): number {
  let best = -1;
  let bestCount = 0;
  for (const [key, count] of counts)
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  return best;
}

interface Pipe {
  layer: number;
  coords: Position[];
  label: PipeLabel | null;
  source: Source | null;
}

/** Line pieces → pipes: labels attached, spread to neighbours, chains merged. */
function buildPipes(raw: NczRaw): Pipe[] {
  // Pieces: zero lengths and duplicates dropped; ends within a centimetre are one node.
  const nodeIds = new Map<string, number>();
  const nodeOf = (x: number, y: number): number => {
    const key = `${Math.round(x * 100)},${Math.round(y * 100)}`;
    let id = nodeIds.get(key);
    if (id === undefined) {
      id = nodeIds.size;
      nodeIds.set(key, id);
    }
    return id;
  };
  const segLayer: number[] = [];
  const segXY: number[] = [];
  const segA: number[] = [];
  const segB: number[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.lineLayer.length; i++) {
    const o = i * 4;
    const ka = nodeOf(raw.lineXY[o], raw.lineXY[o + 1]);
    const kb = nodeOf(raw.lineXY[o + 2], raw.lineXY[o + 3]);
    if (ka === kb) continue;
    const pairKey = ka < kb ? `${ka}_${kb}` : `${kb}_${ka}`;
    if (seen.has(pairKey)) continue;
    seen.add(pairKey);
    segLayer.push(raw.lineLayer[i]);
    segXY.push(raw.lineXY[o], raw.lineXY[o + 1], raw.lineXY[o + 2], raw.lineXY[o + 3]);
    segA.push(ka);
    segB.push(kb);
  }
  const count = segLayer.length;
  const grid = new SegmentGrid();
  for (let i = 0; i < count; i++) grid.add(i, segXY[i * 4], segXY[i * 4 + 1], segXY[i * 4 + 2], segXY[i * 4 + 3]);

  // Pipe labels → the nearest piece.
  const labels: PipeLabel[] = [];
  const labelIds = new Map<string, number>();
  const votes: (Map<number, number> | undefined)[] = new Array(count);
  for (const t of raw.texts) {
    const parsed = parseLabel(t.text);
    if (!parsed) continue;
    let best = -1;
    let bestDist = LABEL_DISTANCE;
    grid.near(t.x, t.y, (i) => {
      const dist = distanceToSegment(t.x, t.y, segXY[i * 4], segXY[i * 4 + 1], segXY[i * 4 + 2], segXY[i * 4 + 3]);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    if (best < 0) continue;
    const key = `${parsed.mm}|${parsed.material}|${parsed.text}`;
    let id = labelIds.get(key);
    if (id === undefined) {
      id = labels.length;
      labels.push(parsed);
      labelIds.set(key, id);
    }
    const v = votes[best] ?? (votes[best] = new Map());
    v.set(id, (v.get(id) ?? 0) + 1);
  }

  const at: number[][] = Array.from({ length: nodeIds.size }, () => []);
  for (let i = 0; i < count; i++) {
    at[segA[i]].push(i);
    at[segB[i]].push(i);
  }
  const label = new Int32Array(count).fill(-1);
  const source: (Source | null)[] = new Array(count).fill(null);
  for (let i = 0; i < count; i++) {
    const v = votes[i];
    if (v) {
      label[i] = mostCommon(v);
      source[i] = "etiket";
    }
  }

  // Pipe layers: the ones whose pieces carry labels. Lines of other layers (title block, buildings,
  // parcels) take no diameter from a pipe that happens to touch them.
  const perLayer = new Map<number, { all: number; labelled: number }>();
  for (let i = 0; i < count; i++) {
    const s = perLayer.get(segLayer[i]) ?? { all: 0, labelled: 0 };
    s.all += 1;
    if (label[i] >= 0) s.labelled += 1;
    perLayer.set(segLayer[i], s);
  }
  const labelledLayer = (layer: number) => (perLayer.get(layer)?.labelled ?? 0) > 0;

  // Unlabelled pieces: first along their own line (through nodes with two pieces of the same layer),
  // then from any neighbour (the most common label around). A piece is looked at again whenever a
  // neighbour gets a label, so the work stays proportional to the number of pieces.
  const spread = (strict: boolean): void => {
    const queue: number[] = [];
    const queued = new Uint8Array(count);
    for (let i = 0; i < count; i++)
      if (label[i] < 0 && labelledLayer(segLayer[i])) {
        queue.push(i);
        queued[i] = 1;
      }
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      queued[i] = 0;
      if (label[i] >= 0) continue;
      const around = new Map<number, number>();
      for (const k of [segA[i], segB[i]]) {
        const list = at[k];
        if (strict && (list.length !== 2 || segLayer[list[0]] !== segLayer[list[1]])) continue;
        for (const j of list) if (j !== i && label[j] >= 0) around.set(label[j], (around.get(label[j]) ?? 0) + 1);
      }
      if (!around.size) continue;
      label[i] = mostCommon(around);
      source[i] = "komsu";
      for (const k of [segA[i], segB[i]])
        for (const j of at[k])
          if (label[j] < 0 && !queued[j] && labelledLayer(segLayer[j])) {
            queue.push(j);
            queued[j] = 1;
          }
    }
  };
  spread(true);
  spread(false);

  // What is still unlabelled in a pipe layer takes the most common label of its layer.
  const layerVotes = new Map<number, Map<number, number>>();
  const layerLabelled = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    if (label[i] < 0) continue;
    const v = layerVotes.get(segLayer[i]) ?? new Map<number, number>();
    v.set(label[i], (v.get(label[i]) ?? 0) + 1);
    layerVotes.set(segLayer[i], v);
    layerLabelled.set(segLayer[i], (layerLabelled.get(segLayer[i]) ?? 0) + 1);
  }
  for (let i = 0; i < count; i++) {
    if (label[i] >= 0) continue;
    const share = (layerLabelled.get(segLayer[i]) ?? 0) / (perLayer.get(segLayer[i])?.all ?? 1);
    if (share < PIPE_LAYER_SHARE) continue;
    label[i] = mostCommon(layerVotes.get(segLayer[i]) ?? new Map());
    source[i] = "varsayilan";
  }

  // Pipes: chains of pieces through nodes with exactly two pieces of the same layer and label.
  const used = new Uint8Array(count);
  const xy = (i: number, node: number): Position =>
    segA[i] === node ? [segXY[i * 4], segXY[i * 4 + 1]] : [segXY[i * 4 + 2], segXY[i * 4 + 3]];
  const walk = (from: number, node: number): { coords: Position[]; end: number } => {
    const coords: Position[] = [];
    let i = from;
    let k = node;
    for (;;) {
      const list = at[k];
      if (list.length !== 2) break;
      const next = list[0] === i ? list[1] : list[0];
      if (used[next] || segLayer[next] !== segLayer[i] || label[next] !== label[i]) break;
      i = next;
      used[i] = 1;
      k = segA[i] === k ? segB[i] : segA[i];
      coords.push(xy(i, k));
    }
    return { coords, end: k };
  };
  const pipes: Pipe[] = [];
  for (let i = 0; i < count; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const back = walk(i, segA[i]);
    const fwd = walk(i, segB[i]);
    const coords = [...back.coords.reverse(), xy(i, segA[i]), xy(i, segB[i]), ...fwd.coords];
    // A closed ring is cut in two so that the ends of a pipe are different nodes.
    const half = Math.floor(coords.length / 2);
    const parts = back.end === fwd.end && coords.length > 2 ? [coords.slice(0, half + 1), coords.slice(half)] : [coords];
    for (const part of parts)
      pipes.push({ layer: segLayer[i], coords: part, label: label[i] >= 0 ? labels[label[i]] : null, source: source[i] });
  }
  return pipes;
}

// ------------------------------------------------------------------------------------------ dataset

/**
 * Netcad stores a text's angle in radians and lets it run past a full turn (2π, 26π … occur);
 * layers carry it in degrees, 0 ≤ angle < 360, counter-clockwise from east.
 */
function toDegrees(radians: number): number {
  if (!Number.isFinite(radians)) return 0;
  const deg = ((((radians * 180) / Math.PI) % 360) + 360) % 360;
  const rounded = Math.round(deg * 100) / 100;
  return rounded === 360 ? 0 : rounded;
}

/** Reads a Netcad 8 drawing. Coordinates stay in the drawing's own system ([east, north]). */
export function parseNcz(buf: ArrayBuffer, name: string): RawDataset {
  const raw = readNczRaw(buf);
  const warnings: Msg[] = [];
  const layerName = (i: number) => raw.layers[i] ?? `katman-${i}`;
  const maker = new LayerMaker(name);

  const pipes = buildPipes(raw);
  let labelled = 0;
  // Layers in the order of the drawing's layer table, lines first.
  for (const pipe of [...pipes].sort((a, b) => a.layer - b.layer)) {
    const props: Props = { KATMAN: layerName(pipe.layer) };
    if (pipe.label) {
      labelled += 1;
      props.CAP = pipe.label.mm;
      props.MALZEME = pipe.label.material;
      props.ETIKET = pipe.label.text;
      props.CAP_KAYNAK = pipe.source;
    }
    maker
      .get(`line:${pipe.layer}`, layerName(pipe.layer), "line")
      .features.push(feat({ type: "LineString", coordinates: pipe.coords }, props));
  }
  for (const p of [...raw.points].sort((a, b) => a.layer - b.layer)) {
    maker
      .get(`point:${p.layer}`, `${layerName(p.layer)} (nokta)`, "point")
      .features.push(feat({ type: "Point", coordinates: [p.x, p.y] }, { AD: p.name, KOT: Math.round(p.z * 1000) / 1000 }));
  }
  for (const t of [...raw.texts].sort((a, b) => a.layer - b.layer)) {
    maker.get(`text:${t.layer}`, `${layerName(t.layer)} (yazı)`, "text", { labelField: "text" }).features.push(
      feat(
        { type: "Point", coordinates: [t.x, t.y] },
        { text: t.text, angle: toDegrees(t.angle), height: Math.round(t.height * 1000) / 1000 },
      ),
    );
  }

  const lines = raw.lineLayer.length;
  if (lines + raw.texts.length + raw.points.length === 0)
    warnings.push(
      msg(
        "Dosyada çizgi, yazı ya da nokta bulunamadı. Bu Netcad sürümü desteklenmiyor olabilir; yalnız Netcad 8 çizimleri denenmiştir.",
        "No lines, texts or points were found in the file. This version of Netcad may not be supported; only Netcad 8 drawings have been tried.",
      ),
    );
  else
    warnings.push(
      msg(
        "NCZ belgelenmemiş bir biçimdir: yalnız çizgiler, yazılar ve noktalar okunur; bloklar, çoklu çizgiler, taramalar ve öznitelik tabloları okunmaz.",
        "NCZ is an undocumented format: only lines, texts and points are read; blocks, polylines, hatches and attribute tables are not.",
      ),
    );
  if (pipes.length && labelled)
    warnings.push(
      msg(
        `Boru çapı ve malzemesi çizimdeki etiket yazılarından ("110 PVC" gibi) en yakın çizgiye taşındı: ${labelled} / ${pipes.length} çizgide çap var. CAP_KAYNAK alanı çapın etiketten mi, komşu parçadan mı, katman varsayılanından mı geldiğini söyler.`,
        `Pipe diameter and material were taken from label texts in the drawing (such as "110 PVC") and put on the nearest line: ${labelled} of ${pipes.length} lines have a diameter. The CAP_KAYNAK field says whether it came from a label (etiket), a neighbouring piece (komsu) or the layer's usual value (varsayilan).`,
      ),
    );

  let crs: CrsInfo;
  if (raw.epsg != null && crsByEpsg(raw.epsg)) crs = { epsg: raw.epsg, source: "file" };
  else {
    crs = guessCrs(layersBounds(maker.layers));
    if (maker.layers.length)
      warnings.push(
        raw.epsg != null
          ? msg(
              `Dosya EPSG:${raw.epsg} koordinat sistemini söylüyor, ancak bu sistem tanınmıyor; koordinatlara bakılarak tahmin edildi.`,
              `The file names the coordinate system EPSG:${raw.epsg}, which is not known here; it was guessed from the coordinates.`,
              "crs",
            )
          : msg(
              "Dosyada koordinat sistemi yazmıyor; koordinatlara bakılarak tahmin edildi. Harita yanlış yerdeyse koordinat sistemini değiştirin.",
              "The file names no coordinate system; it was guessed from the coordinates. If the drawing sits in the wrong place, change it.",
              "crs",
            ),
      );
  }

  return {
    name,
    format: "ncz",
    layers: maker.layers,
    crs,
    warnings,
    stats: { lines, texts: raw.texts.length, points: raw.points.length, pipes: pipes.length, labelled },
  };
}
