/**
 * Coordinate systems: the ones Turkish drawings come in, plus UTM and Web Mercator.
 * Everything is converted to WGS 84 lon/lat when a file is opened and back when it is exported.
 */
import proj4 from "proj4";
import type { Geometry, Position } from "geojson";
import type { CrsInfo, Dataset, Layer, RawDataset } from "./types";

export interface CrsDef {
  epsg: number;
  name: string;
  /** The name in English, where it differs. */
  en?: string;
  proj: string;
  group: "geo" | "turef" | "ed50" | "utm" | "web";
}

const ED50 = "+ellps=intl +towgs84=-84.1,-101.8,-129.7,0,0,0.468,1.05 +units=m +no_defs";
const GRS = "+ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs";

function tm(cm: number, tail: string, k = 1): string {
  return `+proj=tmerc +lat_0=0 +lon_0=${cm} +k=${k} +x_0=500000 +y_0=0 ${tail}`;
}

const defs: CrsDef[] = [
  { epsg: 4326, name: "WGS 84 (enlem / boylam)", en: "WGS 84 (latitude / longitude)", proj: "+proj=longlat +datum=WGS84 +no_defs", group: "geo" },
  { epsg: 3857, name: "Web Mercator", proj: "+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs", group: "web" },
];
// TUREF / ITRF96 3° zones: EPSG 5253 (TM27) … 5259 (TM45).
for (let i = 0; i < 7; i++) {
  const cm = 27 + 3 * i;
  defs.push({ epsg: 5253 + i, name: `TUREF / TM${cm} (ITRF96, 3°)`, proj: tm(cm, GRS), group: "turef" });
}
// ED50 3° zones: EPSG 2319 (TM27) … 2325 (TM45).
for (let i = 0; i < 7; i++) {
  const cm = 27 + 3 * i;
  defs.push({ epsg: 2319 + i, name: `ED50 / TM${cm} (3°)`, proj: tm(cm, ED50), group: "ed50" });
}
// UTM 6° zones 35–38 north: WGS 84 (326xx), ED50 (230xx) and TUREF 6° (5253 family has no 6° codes; ITRF ≈ WGS 84).
for (let z = 35; z <= 38; z++) {
  defs.push({ epsg: 32600 + z, name: `WGS 84 / UTM ${z}K (6°)`, en: `WGS 84 / UTM ${z}N (6°)`, proj: `+proj=utm +zone=${z} +datum=WGS84 +units=m +no_defs`, group: "utm" });
  defs.push({ epsg: 23000 + z, name: `ED50 / UTM ${z}K (6°)`, en: `ED50 / UTM ${z}N (6°)`, proj: `+proj=utm +zone=${z} ${ED50}`, group: "utm" });
}

for (const d of defs) proj4.defs(`EPSG:${d.epsg}`, d.proj);

export const CRS_LIST: readonly CrsDef[] = defs;

export function crsByEpsg(epsg: number): CrsDef | undefined {
  return defs.find((d) => d.epsg === epsg);
}

export function crsName(epsg: number | null, lang: "tr" | "en" = "tr"): string {
  if (epsg == null) return lang === "tr" ? "Bilinmiyor" : "Not known";
  const def = crsByEpsg(epsg);
  return (lang === "en" ? def?.en : undefined) ?? def?.name ?? `EPSG:${epsg}`;
}

/** Registers a coordinate system from a proj4 or WKT (.prj) text; returns its code. */
export function registerCrs(epsg: number, definition: string, name?: string): number {
  if (!crsByEpsg(epsg)) {
    proj4.defs(`EPSG:${epsg}`, definition);
    defs.push({ epsg, name: name ?? `EPSG:${epsg}`, proj: definition, group: "utm" });
  }
  return epsg;
}

type Fn = (p: Position) => Position;

export function toWgs84Fn(epsg: number): Fn {
  if (epsg === 4326) return (p) => p;
  const c = proj4(`EPSG:${epsg}`, "EPSG:4326");
  return (p) => {
    const [x, y] = c.forward([p[0], p[1]]);
    return p.length > 2 ? [x, y, p[2]] : [x, y];
  };
}

export function fromWgs84Fn(epsg: number): Fn {
  if (epsg === 4326) return (p) => p;
  const c = proj4("EPSG:4326", `EPSG:${epsg}`);
  return (p) => {
    const [x, y] = c.forward([p[0], p[1]]);
    return p.length > 2 ? [x, y, p[2]] : [x, y];
  };
}

export function mapGeometry(g: Geometry, fn: Fn): Geometry {
  switch (g.type) {
    case "Point":
      return { type: "Point", coordinates: fn(g.coordinates) };
    case "MultiPoint":
    case "LineString":
      return { type: g.type, coordinates: g.coordinates.map(fn) };
    case "MultiLineString":
    case "Polygon":
      return { type: g.type, coordinates: g.coordinates.map((r) => r.map(fn)) };
    case "MultiPolygon":
      return { type: g.type, coordinates: g.coordinates.map((p) => p.map((r) => r.map(fn))) };
    case "GeometryCollection":
      return { type: g.type, geometries: g.geometries.map((x) => mapGeometry(x, fn)) };
  }
}

export function eachPosition(g: Geometry, cb: (p: Position) => void): void {
  mapGeometry(g, (p) => {
    cb(p);
    return p;
  });
}

export function layersBounds(layers: Layer[]): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const l of layers)
    for (const f of l.features)
      eachPosition(f.geometry, (p) => {
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
        if (p[0] < x0) x0 = p[0];
        if (p[0] > x1) x1 = p[0];
        if (p[1] < y0) y0 = p[1];
        if (p[1] > y1) y1 = p[1];
      });
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

/** Türkiye with a margin: used to tell which projected systems are plausible. */
const TR = { w: 25.0, e: 45.5, s: 35.0, n: 42.8 };

/**
 * Works out the coordinate system of raw coordinates that name none.
 * lon/lat ranges → 4326; otherwise every known system whose result lands in Türkiye, TUREF first.
 */
export function guessCrs(bounds: [number, number, number, number] | null): CrsInfo {
  if (!bounds) return { epsg: null, source: "unknown" };
  const [x0, y0, x1, y1] = bounds;
  if (x0 >= -180 && x1 <= 180 && y0 >= -90 && y1 <= 90) return { epsg: 4326, source: "lonlat" };
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const hits: { epsg: number; score: number }[] = [];
  for (const d of defs) {
    if (d.group === "geo") continue;
    try {
      const [lon, lat] = toWgs84Fn(d.epsg)([cx, cy]);
      if (!(lon > TR.w && lon < TR.e && lat > TR.s && lat < TR.n)) continue;
      // A point belongs to the zone whose central meridian it is closest to.
      const cm = /lon_0=(\d+)/.exec(d.proj)?.[1] ?? /zone=(\d+)/.exec(d.proj)?.[1];
      const centre = d.group === "utm" ? Number(cm) * 6 - 183 : d.group === "web" ? lon : Number(cm);
      const half = d.group === "utm" ? 3 : 1.5;
      const off = Math.abs(lon - centre);
      const order = d.group === "turef" ? 0 : d.group === "ed50" ? 1 : d.group === "utm" ? 2 : 3;
      hits.push({ epsg: d.epsg, score: (off <= half + 0.3 ? 0 : 10 + off) + order });
    } catch {
      /* not a valid point in this system */
    }
  }
  hits.sort((a, b) => a.score - b.score);
  if (!hits.length) return { epsg: null, source: "unknown" };
  return { epsg: hits[0].epsg, source: "guess", candidates: hits.map((h) => h.epsg) };
}

/** Raw file coordinates → lon/lat. Layers are copied; the input is not changed. */
export function toWgs84(raw: RawDataset, epsg: number): Dataset {
  const fn = toWgs84Fn(epsg);
  return {
    ...raw,
    crs: { ...raw.crs, epsg },
    layers: raw.layers.map((l) => ({
      ...l,
      features: l.features.map((f) => ({ ...f, geometry: mapGeometry(f.geometry, fn) })),
    })),
  };
}
