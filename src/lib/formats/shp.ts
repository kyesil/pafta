/**
 * ESRI Shapefiles: a zip of .shp / .dbf / .prj / .cpg sets (or a lone .shp) in, a zip out.
 *
 * Geometry is read by shpjs, which converts to WGS 84 when a .prj is present. The attribute table
 * is read here, because Turkish tables without a .cpg are code page 1254 far more often than UTF-8.
 */
import { unzipSync, zipSync } from "fflate";
import type { Geometry, Position } from "geojson";
import proj4 from "proj4";
import * as shpjs from "shpjs";
import { crsByEpsg, guessCrs, layersBounds } from "./crs";
import { FormatError, msg, type CrsInfo, type Feat, type Layer, type Msg, type PropValue, type Props, type RawDataset } from "./types";
import { baseName, explode, FAMILY_LABEL, familyOf, feat, foldAscii, LayerMaker } from "./util";

// ------------------------------------------------------------------------------------------ reading

function isZip(d: Uint8Array): boolean {
  return d.length > 4 && d[0] === 0x50 && d[1] === 0x4b && d[2] === 0x03 && d[3] === 0x04;
}

function isShp(d: Uint8Array): boolean {
  return d.length >= 100 && d[0] === 0 && d[1] === 0 && d[2] === 0x27 && d[3] === 0x0a;
}

function isUtf8(d: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(d);
    return true;
  } catch {
    return false;
  }
}

/** A TextDecoder for what a .cpg says ("UTF-8", "1254", "ANSI 1254", "CP1254" …); null when unknown. */
function decoderFor(cpg: string): TextDecoder | null {
  const text = cpg.trim().toLowerCase();
  const digits = /^(?:ansi|cp|windows|win|ms)?[\s_-]*(\d{3,5})$/.exec(text)?.[1];
  const label = digits === "65001" ? "utf-8" : digits ? (digits.startsWith("8859") ? `iso-${digits.slice(0, 4)}-${digits.slice(4)}` : `windows-${digits}`) : text;
  try {
    return new TextDecoder(label);
  } catch {
    return null;
  }
}

interface DbfTable {
  rows: Props[];
  /** Label of the text encoding that was used. */
  encoding: string;
}

/** Reads a dBASE table. Rows keep the order of the file, deleted ones included, to stay in step with the .shp. */
export function parseDbf(data: Uint8Array, cpg?: string): DbfTable {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 33) return { rows: [], encoding: "utf-8" };
  const records = dv.getUint32(4, true);
  const headerLen = dv.getUint16(8, true);
  const recordLen = dv.getUint16(10, true);
  const decoder = (cpg ? decoderFor(cpg) : null) ?? new TextDecoder(isUtf8(data.subarray(Math.min(32, data.length))) ? "utf-8" : "windows-1254");
  const read = (from: number, len: number) => decoder.decode(data.subarray(from, Math.min(data.length, from + len))).replace(/\0[\s\S]*$/, "");

  const fields: { name: string; type: string; len: number }[] = [];
  for (let o = 32; o + 32 <= Math.min(headerLen, data.length) && data[o] !== 0x0d; o += 32)
    fields.push({ name: read(o, 11).trim(), type: String.fromCharCode(data[o + 11]), len: data[o + 16] });

  const rows: Props[] = [];
  for (let r = 0; r < records; r++) {
    let o = headerLen + r * recordLen + 1;
    if (o + recordLen - 1 > data.length) break;
    const row: Props = {};
    for (const f of fields) {
      const text = read(o, f.len).trim();
      o += f.len;
      let value: PropValue;
      if (f.type === "N" || f.type === "F" || f.type === "O") {
        const n = text === "" ? NaN : Number(text);
        value = Number.isFinite(n) ? n : null;
      } else if (f.type === "L") value = /^[yt]$/i.test(text) ? true : /^[nf]$/i.test(text) ? false : null;
      else if (f.type === "D") value = /^\d{8}$/.test(text) ? `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}` : text || null;
      else value = text;
      row[f.name] = value;
    }
    rows.push(row);
  }
  return { rows, encoding: decoder.encoding };
}

interface ShpSet {
  name: string;
  shp: Uint8Array;
  dbf?: Uint8Array;
  prj?: string;
  cpg?: string;
}

/** The shapefile sets of a zip, or the one set a lone .shp makes. */
function collectSets(buf: ArrayBuffer, name: string): ShpSet[] {
  const data = new Uint8Array(buf);
  if (!isZip(data)) {
    if (!isShp(data)) throw new FormatError("Bu dosya bir Shapefile değil: .zip arşivi ya da .shp dosyası bekleniyordu.", "This file is not a Shapefile: a .zip archive or a .shp file was expected.");
    return [{ name: baseName(name), shp: data }];
  }
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data, { filter: (f) => !f.name.includes("__MACOSX") && /\.(shp|dbf|prj|cpg)$/i.test(f.name) });
  } catch {
    throw new FormatError("Zip arşivi açılamadı: dosya bozuk.", "The zip archive could not be opened: the file is damaged.");
  }
  const text = (d: Uint8Array | undefined) => (d ? new TextDecoder().decode(d).trim() : undefined);
  const byBase = new Map<string, Record<string, Uint8Array>>();
  for (const [path, bytes] of Object.entries(files)) {
    const dot = path.lastIndexOf(".");
    const key = path.slice(0, dot);
    byBase.set(key, { ...byBase.get(key), [path.slice(dot + 1).toLowerCase()]: bytes });
  }
  const sets: ShpSet[] = [];
  for (const [key, parts] of byBase)
    if (parts.shp) sets.push({ name: baseName(key + ".shp"), shp: parts.shp, dbf: parts.dbf, prj: text(parts.prj), cpg: text(parts.cpg) });
  if (!sets.length) throw new FormatError("Zip arşivinin içinde .shp dosyası yok.", "There is no .shp file inside the zip archive.");
  return sets;
}

/** Reads a zipped shapefile (or several in one zip), or a lone .shp. */
export function parseShpZip(buf: ArrayBuffer, name: string): RawDataset {
  const warnings: Msg[] = [];
  const maker = new LayerMaker(name);
  const withPrj: string[] = [];
  const withoutPrj: string[] = [];
  let features = 0;

  for (const set of collectSets(buf, name)) {
    let prj = set.prj;
    if (prj) {
      try {
        proj4(prj);
      } catch {
        warnings.push(
          msg(
            `"${set.name}" katmanının .prj dosyası anlaşılamadı; koordinatlar olduğu gibi bırakıldı.`,
            `The .prj file of layer "${set.name}" could not be understood; its coordinates were left as they are.`,
          ),
        );
        prj = undefined;
      }
    }
    let shapes: (Geometry | null)[];
    try {
      shapes = shpjs.parseShp(set.shp as unknown as ArrayBuffer, prj);
    } catch {
      warnings.push(
        msg(
          `"${set.name}.shp" okunamadı: desteklenmeyen şekil türü ya da bozuk dosya.`,
          `"${set.name}.shp" could not be read: an unsupported shape type or a damaged file.`,
        ),
      );
      continue;
    }
    (prj ? withPrj : withoutPrj).push(set.name);

    let rows: Props[] = [];
    if (set.dbf) {
      const table = parseDbf(set.dbf, set.cpg);
      rows = table.rows;
      if (!set.cpg && table.encoding !== "utf-8")
        warnings.push(
          msg(
            `"${set.name}" katmanında .cpg dosyası yok; öznitelik yazıları Türkçe kod sayfasıyla (Windows-1254) okundu.`,
            `Layer "${set.name}" has no .cpg file; its attribute texts were read in the Turkish code page (Windows-1254).`,
          ),
        );
    } else
      warnings.push(
        msg(
          `"${set.name}" katmanının .dbf dosyası yok; şekiller özniteliksiz okundu.`,
          `Layer "${set.name}" has no .dbf file; its shapes were read without attributes.`,
        ),
      );

    let empty = 0;
    const families = new Set(shapes.map((g) => (g ? familyOf(g.type) : null)).filter((f) => f !== null));
    shapes.forEach((shape, i) => {
      const parts = explode(shape);
      if (!parts.length) empty += 1;
      for (const geometry of parts) {
        const family = familyOf(geometry.type);
        if (!family) continue;
        const layerName = families.size > 1 ? `${set.name} (${FAMILY_LABEL[family]})` : set.name;
        maker.get(`${set.name}\u0000${family}`, layerName, family).features.push(feat(geometry, { ...rows[i] }));
        features += 1;
      }
    });
    if (empty) warnings.push(msg(`"${set.name}" katmanında ${empty} kaydın şekli boş; atlandı.`, `${empty} records of layer "${set.name}" have an empty shape and were skipped.`));
  }

  let crs: CrsInfo;
  if (withPrj.length) {
    crs = { epsg: 4326, source: "file" };
    if (withoutPrj.length)
      warnings.push(
        msg(
          `Şu katmanların .prj dosyası yok, koordinatları dönüştürülemedi ve yanlış yerde görünebilir: ${withoutPrj.join(", ")}.`,
          `These layers have no .prj file; their coordinates could not be converted and may show in the wrong place: ${withoutPrj.join(", ")}.`,
        ),
      );
  } else {
    crs = guessCrs(layersBounds(maker.layers));
    if (crs.source === "guess")
      warnings.push(
        msg(
          "Dosyada .prj yok; koordinat sistemi koordinatlara bakılarak tahmin edildi. Harita yanlış yerdeyse koordinat sistemini değiştirin.",
          "The file has no .prj; the coordinate system was guessed from the coordinates. If the drawing sits in the wrong place, change it.",
          "crs",
        ),
      );
    else if (crs.source === "unknown" && features)
      warnings.push(
        msg(".prj dosyası yok ve koordinat sistemi anlaşılamadı; elle seçin.", "There is no .prj file and the coordinate system could not be worked out; choose it yourself.", "crs"),
      );
  }
  if (!features) warnings.push(msg("Dosyada çizilebilecek şekil bulunamadı.", "No shape that can be drawn was found in the file."));
  return { name, format: "shp", layers: maker.layers, crs, warnings, stats: { features } };
}

// ------------------------------------------------------------------------------------------ .prj

const WGS84 = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const TUREF = 'GEOGCS["GCS_TUREF",DATUM["D_Turkish_National_Reference_Frame",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const ED50 = 'GEOGCS["GCS_European_1950",DATUM["D_European_1950",SPHEROID["International_1924",6378388.0,297.0],TOWGS84[-84.1,-101.8,-129.7,0,0,0.468,1.05]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const WEB_MERCATOR =
  `PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",${WGS84},PROJECTION["Mercator_Auxiliary_Sphere"],PARAMETER["False_Easting",0.0],` +
  'PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",0.0],PARAMETER["Standard_Parallel_1",0.0],PARAMETER["Auxiliary_Sphere_Type",0.0],UNIT["Meter",1.0]]';

/** The .prj text (ESRI WKT) of a coordinate system the app knows; null when none can be written. */
export function prjWkt(epsg: number): string | null {
  if (epsg === 4326) return WGS84;
  if (epsg === 3857) return WEB_MERCATOR;
  const def = crsByEpsg(epsg);
  if (!def) return null;
  // A system registered from a .prj is already WKT.
  if (/^\s*(PROJCS|GEOGCS|PROJCRS|GEOGCRS)\s*\[/i.test(def.proj)) return def.proj.trim();
  const arg = (key: string): string | undefined => new RegExp(`\\+${key}=(\\S+)`).exec(def.proj)?.[1];
  const zone = Number(arg("zone"));
  const utm = arg("proj") === "utm" && Number.isFinite(zone);
  if (arg("proj") !== "tmerc" && !utm) return null;
  const meridian = utm ? zone * 6 - 183 : Number(arg("lon_0") ?? 0);
  const scale = utm ? 0.9996 : Number(arg("k") ?? arg("k_0") ?? 1);
  const easting = utm ? 500000 : Number(arg("x_0") ?? 0);
  const northing = utm ? 0 : Number(arg("y_0") ?? 0);
  const geo = arg("ellps") === "intl" ? ED50 : arg("ellps") === "GRS80" ? TUREF : WGS84;
  const title = foldAscii(def.name).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return (
    `PROJCS["${title}",${geo},PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",${easting}],PARAMETER["False_Northing",${northing}],` +
    `PARAMETER["Central_Meridian",${meridian}],PARAMETER["Scale_Factor",${scale}],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]`
  );
}

// ------------------------------------------------------------------------------------------ writing

const SHAPE_TYPE = { point: 1, text: 1, line: 3, polygon: 5 } as const;

interface DbfField {
  /** Property the column is filled from; null for the record number of a table without properties. */
  key: string | null;
  name: string;
  type: "N" | "C" | "L";
  len: number;
  decimals: number;
}

/** DBF column names: ASCII, at most ten characters, unique. Returns them in the order of `keys`. */
export function dbfFieldNames(keys: string[]): string[] {
  const used = new Set<string>();
  return keys.map((key) => {
    let base = foldAscii(key).replace(/[^A-Za-z0-9_]/g, "_").slice(0, 10) || "ALAN";
    if (/^\d/.test(base)) base = `_${base}`.slice(0, 10);
    let name = base;
    for (let n = 1; used.has(name.toUpperCase()); n++) name = base.slice(0, 10 - String(n).length) + n;
    used.add(name.toUpperCase());
    return name;
  });
}

const encoder = new TextEncoder();

/** UTF-8 bytes of a text, cut at a character boundary to fit `max` bytes. */
function utf8Fit(text: string, max: number): Uint8Array {
  const all = encoder.encode(text);
  if (all.length <= max) return all;
  let end = max;
  while (end > 0 && (all[end] & 0xc0) === 0x80) end -= 1;
  return all.subarray(0, end);
}

function numberText(v: number, decimals: number): string {
  const fixed = v.toFixed(decimals);
  return fixed.length <= 18 ? fixed : v.toExponential(10);
}

function dbfFields(features: Feat[]): DbfField[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const f of features)
    for (const key of Object.keys(f.properties))
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
  if (!keys.length) return [{ key: null, name: "ID", type: "N", len: 18, decimals: 0 }];
  const names = dbfFieldNames(keys);
  return keys.map((key, i) => {
    let numbers = 0, integers = 0, booleans = 0, others = 0, width = 1;
    for (const f of features) {
      const v = f.properties[key];
      if (v == null) continue;
      if (typeof v === "number") {
        numbers += 1;
        if (Number.isInteger(v)) integers += 1;
      } else if (typeof v === "boolean") booleans += 1;
      else {
        others += 1;
        width = Math.max(width, encoder.encode(v).length);
      }
    }
    if (numbers && !booleans && !others) return { key, name: names[i], type: "N", len: 18, decimals: integers === numbers ? 0 : 6 };
    if (booleans && !numbers && !others) return { key, name: names[i], type: "L", len: 1, decimals: 0 };
    // Mixed columns are written as text; numbers and booleans among them need room too.
    if (numbers || booleans) width = Math.max(width, 24);
    return { key, name: names[i], type: "C", len: Math.min(254, width), decimals: 0 };
  });
}

function writeDbf(features: Feat[], rows: number[]): Uint8Array {
  const fields = dbfFields(features);
  const recordLen = 1 + fields.reduce((n, f) => n + f.len, 0);
  const headerLen = 32 + 32 * fields.length + 1;
  const out = new Uint8Array(headerLen + recordLen * rows.length + 1).fill(0x20, headerLen);
  const dv = new DataView(out.buffer);
  const now = new Date();
  out[0] = 3;
  out[1] = now.getFullYear() - 1900;
  out[2] = now.getMonth() + 1;
  out[3] = now.getDate();
  dv.setUint32(4, rows.length, true);
  dv.setUint16(8, headerLen, true);
  dv.setUint16(10, recordLen, true);
  fields.forEach((f, i) => {
    const o = 32 + 32 * i;
    out.set(encoder.encode(f.name), o);
    out[o + 11] = f.type.charCodeAt(0);
    out[o + 16] = f.len;
    out[o + 17] = f.decimals;
  });
  out[headerLen - 1] = 0x0d;
  rows.forEach((featureIndex, r) => {
    let o = headerLen + r * recordLen + 1;
    const props = features[featureIndex].properties;
    for (const f of fields) {
      const v = f.key === null ? r + 1 : props[f.key];
      if (v != null) {
        if (f.type === "N") {
          const text = numberText(v as number, f.decimals);
          out.set(encoder.encode(text), o + f.len - text.length);
        } else if (f.type === "L") out[o] = v ? 0x54 : 0x46;
        else out.set(utf8Fit(String(v), f.len), o);
      }
      o += f.len;
    }
  });
  out[out.length - 1] = 0x1a;
  return out;
}

/** Twice the signed area of a ring; positive when it runs counter-clockwise. */
function ringArea(ring: Position[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return sum;
}

/** A closed ring running clockwise (outer) or counter-clockwise (hole), as shapefiles want it. */
function orient(ring: Position[], clockwise: boolean): Position[] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  const closed = first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
  return ringArea(closed) > 0 === clockwise ? [...closed].reverse() : closed;
}

/** The parts (point lists) one record of a layer is made of; several records for a MultiPoint. */
function recordParts(g: Geometry, kind: Layer["kind"]): Position[][][] {
  const records: Position[][][] = [];
  const lines: Position[][] = [];
  for (const part of explode(g)) {
    if (kind === "point" || kind === "text") {
      if (part.type === "Point") records.push([[part.coordinates]]);
      else if (part.type === "MultiPoint") for (const p of part.coordinates) records.push([[p]]);
    } else if (kind === "line") {
      if (part.type === "LineString") lines.push(part.coordinates);
      else if (part.type === "MultiLineString") lines.push(...part.coordinates);
    } else {
      const polygons = part.type === "Polygon" ? [part.coordinates] : part.type === "MultiPolygon" ? part.coordinates : [];
      for (const rings of polygons)
        rings.forEach((ring, i) => {
          if (ring.length >= 3) lines.push(orient(ring, i === 0));
        });
    }
  }
  const usable = lines.filter((l) => l.length >= 2);
  if (usable.length) records.push(usable);
  return records;
}

function shpHeader(dv: DataView, bytes: number, type: number, box: number[]): void {
  dv.setInt32(0, 9994);
  dv.setInt32(24, bytes / 2);
  dv.setInt32(28, 1000, true);
  dv.setInt32(32, type, true);
  box.forEach((v, i) => dv.setFloat64(36 + 8 * i, Number.isFinite(v) ? v : 0, true));
}

function writeShapes(records: Position[][][], type: number): { shp: Uint8Array; shx: Uint8Array } {
  const sizes = records.map((parts) => (type === 1 ? 20 : 44 + 4 * parts.length + 16 * parts.reduce((n, p) => n + p.length, 0)));
  const shp = new Uint8Array(100 + sizes.reduce((n, s) => n + 8 + s, 0));
  const shx = new Uint8Array(100 + 8 * records.length);
  const dv = new DataView(shp.buffer);
  const xv = new DataView(shx.buffer);
  const all = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (box: number[], p: Position) => {
    if (p[0] < box[0]) box[0] = p[0];
    if (p[1] < box[1]) box[1] = p[1];
    if (p[0] > box[2]) box[2] = p[0];
    if (p[1] > box[3]) box[3] = p[1];
  };
  let o = 100;
  records.forEach((parts, r) => {
    xv.setInt32(100 + 8 * r, o / 2);
    xv.setInt32(104 + 8 * r, sizes[r] / 2);
    dv.setInt32(o, r + 1);
    dv.setInt32(o + 4, sizes[r] / 2);
    o += 8;
    dv.setInt32(o, type, true);
    if (type === 1) {
      const p = parts[0][0];
      dv.setFloat64(o + 4, p[0], true);
      dv.setFloat64(o + 12, p[1], true);
      grow(all, p);
    } else {
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      let at = o + 44 + 4 * parts.length;
      let index = 0;
      parts.forEach((part, i) => {
        dv.setInt32(o + 44 + 4 * i, index, true);
        index += part.length;
        for (const p of part) {
          dv.setFloat64(at, p[0], true);
          dv.setFloat64(at + 8, p[1], true);
          at += 16;
          grow(box, p);
          grow(all, p);
        }
      });
      box.forEach((v, i) => dv.setFloat64(o + 4 + 8 * i, v, true));
      dv.setInt32(o + 36, parts.length, true);
      dv.setInt32(o + 40, index, true);
    }
    o += sizes[r];
  });
  shpHeader(dv, shp.length, type, all);
  shpHeader(xv, shx.length, type, all);
  return { shp, shx };
}

/** File names inside the zip: ASCII, unique. */
function fileNames(layers: Layer[]): string[] {
  const used = new Set<string>();
  return layers.map((layer) => {
    const base = foldAscii(layer.name).replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "katman";
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}_${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

/**
 * Writes one shapefile set per layer into a zip. `layers` hold lon/lat; `project` gives the
 * coordinates to write and `epsg` names them in the .prj (null: no .prj is written).
 */
export function writeShpZip(layers: Layer[], project: (lonlat: Position) => Position, epsg: number | null): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const prj = epsg === null ? null : prjWkt(epsg);
  const names = fileNames(layers);
  layers.forEach((layer, li) => {
    const records: Position[][][] = [];
    const rows: number[] = [];
    layer.features.forEach((f, fi) => {
      for (const parts of recordParts(f.geometry, layer.kind)) {
        records.push(parts.map((part) => part.map(project)));
        rows.push(fi);
      }
    });
    const { shp, shx } = writeShapes(records, SHAPE_TYPE[layer.kind]);
    files[`${names[li]}.shp`] = shp;
    files[`${names[li]}.shx`] = shx;
    files[`${names[li]}.dbf`] = writeDbf(layer.features, rows);
    files[`${names[li]}.cpg`] = encoder.encode("UTF-8");
    if (prj) files[`${names[li]}.prj`] = encoder.encode(prj);
  });
  return zipSync(files, { level: 6 });
}
