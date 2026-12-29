/** Small geometry helpers on lon/lat positions. */
import type { Geometry, Position } from "geojson";
import { eachPosition } from "./formats/crs";
import { fmt } from "./i18n";

const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversine(a: Position, b: Position): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function lineLength(coords: Position[]): number {
  let m = 0;
  for (let i = 1; i < coords.length; i++) m += haversine(coords[i - 1], coords[i]);
  return m;
}

/** Length in metres of every line in a geometry (polygons: their outlines). */
export function geometryLength(g: Geometry): number {
  switch (g.type) {
    case "LineString":
      return lineLength(g.coordinates);
    case "MultiLineString":
    case "Polygon":
      return g.coordinates.reduce((s, r) => s + lineLength(r), 0);
    case "MultiPolygon":
      return g.coordinates.reduce((s, p) => s + p.reduce((t, r) => t + lineLength(r), 0), 0);
    default:
      return 0;
  }
}

function ringArea(ring: Position[]): number {
  // Spherical excess approximation, good for parcels and districts.
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const p = ring[i], q = ring[i + 1];
    a += rad(q[0] - p[0]) * (2 + Math.sin(rad(p[1])) + Math.sin(rad(q[1])));
  }
  return Math.abs((a * R * R) / 2);
}

/** Area in square metres (holes subtracted). */
export function geometryArea(g: Geometry): number {
  const poly = (rings: Position[][]) => rings.reduce((s, r, i) => s + (i === 0 ? 1 : -1) * ringArea(r), 0);
  if (g.type === "Polygon") return poly(g.coordinates);
  if (g.type === "MultiPolygon") return g.coordinates.reduce((s, p) => s + poly(p), 0);
  return 0;
}

export function geometryBounds(g: Geometry): [number, number, number, number] | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  eachPosition(g, (p) => {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < y0) y0 = p[1];
    if (p[1] > y1) y1 = p[1];
  });
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

/** A path to one vertex inside any geometry: indexes from the outside in. */
export type VertexPath = number[];

export interface VertexRef {
  path: VertexPath;
  position: Position;
}

/** Every vertex of a geometry with its path. A polygon ring's closing vertex is left out. */
export function listVertices(g: Geometry): VertexRef[] {
  const out: VertexRef[] = [];
  const line = (c: Position[], base: number[], closed: boolean) => {
    const n = closed ? c.length - 1 : c.length;
    for (let i = 0; i < n; i++) out.push({ path: [...base, i], position: c[i] });
  };
  switch (g.type) {
    case "Point":
      out.push({ path: [], position: g.coordinates });
      break;
    case "MultiPoint":
      line(g.coordinates, [], false);
      break;
    case "LineString":
      line(g.coordinates, [], false);
      break;
    case "MultiLineString":
      g.coordinates.forEach((c, i) => line(c, [i], false));
      break;
    case "Polygon":
      g.coordinates.forEach((c, i) => line(c, [i], true));
      break;
    case "MultiPolygon":
      g.coordinates.forEach((p, i) => p.forEach((c, j) => line(c, [i, j], true)));
      break;
  }
  return out;
}

/** Midpoints between neighbouring vertices: where a new vertex can be put in. `path` is the index it would get. */
export function listMidpoints(g: Geometry): VertexRef[] {
  const out: VertexRef[] = [];
  const line = (c: Position[], base: number[]) => {
    for (let i = 1; i < c.length; i++)
      out.push({ path: [...base, i], position: [(c[i - 1][0] + c[i][0]) / 2, (c[i - 1][1] + c[i][1]) / 2] });
  };
  switch (g.type) {
    case "LineString":
      line(g.coordinates, []);
      break;
    case "MultiLineString":
    case "Polygon":
      g.coordinates.forEach((c, i) => line(c, [i]));
      break;
    case "MultiPolygon":
      g.coordinates.forEach((p, i) => p.forEach((c, j) => line(c, [i, j])));
      break;
  }
  return out;
}

function isRingGeometry(g: Geometry): boolean {
  return g.type === "Polygon" || g.type === "MultiPolygon";
}

/** The coordinate array a path points into, and the index inside it. */
function locate(g: Geometry, path: VertexPath): { arr: Position[]; i: number } | null {
  if (g.type === "Point" || g.type === "GeometryCollection") return null;
  let node: unknown = g.coordinates;
  for (let k = 0; k < path.length - 1; k++) node = (node as unknown[])[path[k]];
  return { arr: node as Position[], i: path[path.length - 1] };
}

function clone<T extends Geometry>(g: T): T {
  return JSON.parse(JSON.stringify(g)) as T;
}

export function moveVertex(g: Geometry, path: VertexPath, to: Position): Geometry {
  if (g.type === "Point") return { type: "Point", coordinates: to };
  const out = clone(g);
  const at = locate(out, path);
  if (!at) return g;
  at.arr[at.i] = to;
  // Keep a polygon ring closed when its first vertex moves.
  if (isRingGeometry(out) && at.i === 0) at.arr[at.arr.length - 1] = to;
  return out;
}

export function insertVertex(g: Geometry, path: VertexPath, at: Position): Geometry {
  const out = clone(g);
  const loc = locate(out, path);
  if (!loc) return g;
  loc.arr.splice(loc.i, 0, at);
  return out;
}

/** Removes a vertex; returns null when the geometry would no longer be valid. */
export function removeVertex(g: Geometry, path: VertexPath): Geometry | null {
  if (g.type === "Point") return null;
  const out = clone(g);
  const loc = locate(out, path);
  if (!loc) return null;
  const ring = isRingGeometry(out);
  if (loc.arr.length <= (ring ? 4 : g.type === "MultiPoint" ? 1 : 2)) return null;
  loc.arr.splice(loc.i, 1);
  if (ring && loc.i === 0) loc.arr[loc.arr.length - 1] = loc.arr[0];
  return out;
}

export function translateGeometry(g: Geometry, dLon: number, dLat: number): Geometry {
  const out = clone(g);
  eachPosition(out, (p) => {
    p[0] += dLon;
    p[1] += dLat;
  });
  return out;
}

export function formatLength(m: number): string {
  return m >= 1000 ? `${fmt(m / 1000, 2)} km` : `${fmt(m, 1)} m`;
}

export function formatArea(m2: number): string {
  return m2 >= 10000 ? `${fmt(m2 / 10000, 2)} ha` : `${fmt(m2, 0)} m²`;
}
