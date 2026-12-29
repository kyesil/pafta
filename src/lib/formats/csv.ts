/**
 * CSV of one layer, write-only: UTF-8 with a byte order mark and ";" between fields, which is what
 * a Turkish Excel opens without asking.
 */
import type { Geometry, Position } from "geojson";
import { mapGeometry } from "./crs";
import type { Layer, PropValue } from "./types";

function num(v: number): string {
  return String(Math.abs(v) > 360 ? Number(v.toFixed(4)) : Number(v.toFixed(8)));
}

function xy(p: Position): string {
  return `${num(p[0])} ${num(p[1])}`;
}

const path = (c: Position[]) => `(${c.map(xy).join(", ")})`;
const rings = (c: Position[][]) => `(${c.map(path).join(", ")})`;

/** Well-known text of a geometry. */
export function toWkt(g: Geometry): string {
  switch (g.type) {
    case "Point":
      return `POINT (${xy(g.coordinates)})`;
    case "MultiPoint":
      return `MULTIPOINT (${g.coordinates.map((p) => `(${xy(p)})`).join(", ")})`;
    case "LineString":
      return `LINESTRING ${path(g.coordinates)}`;
    case "MultiLineString":
      return `MULTILINESTRING ${rings(g.coordinates)}`;
    case "Polygon":
      return `POLYGON ${rings(g.coordinates)}`;
    case "MultiPolygon":
      return `MULTIPOLYGON (${g.coordinates.map(rings).join(", ")})`;
    case "GeometryCollection":
      return `GEOMETRYCOLLECTION (${g.geometries.map(toWkt).join(", ")})`;
  }
}

/** RFC 4180 quoting for a ";" separated file. */
function cell(v: PropValue | undefined): string {
  if (v == null) return "";
  const text = String(v);
  return /[";\r\n]|^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * One row per feature: every property as a column, then `x` and `y` for points or `wkt` for other
 * geometries. `layer` holds lon/lat; `project` gives the coordinates to write.
 */
export function writeCsv(layer: Layer, project: (lonlat: Position) => Position): string {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const f of layer.features)
    for (const key of Object.keys(f.properties))
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
  const points = layer.features.every((f) => f.geometry.type === "Point");
  // A property may already be called x, y or wkt: the geometry columns then get another name.
  const free = (name: string) => (seen.has(name) ? `${name}_geom` : name);
  const head = [...keys, ...(points ? [free("x"), free("y")] : [free("wkt")])];
  const rows = [head.map(cell).join(";")];
  for (const f of layer.features) {
    const g = mapGeometry(f.geometry, project);
    const shape = g.type === "Point" && points ? [num(g.coordinates[0]), num(g.coordinates[1])] : [toWkt(g)];
    rows.push([...keys.map((k) => cell(f.properties[k])), ...shape.map(cell)].join(";"));
  }
  return "\ufeff" + rows.join("\r\n") + "\r\n";
}
