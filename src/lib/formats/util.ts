/**
 * Small helpers shared by the readers and writers.
 */
import type { Geometry, Position } from "geojson";
import { LAYER_COLORS, newId, type Feat, type Layer, type LayerKind, type NetworkRole, type Props } from "./types";

/** Turkish and other accented letters → plain ASCII letters, case kept ("Şebeke" → "Sebeke"). */
export function foldAscii(text: string): string {
  return text
    .replace(/ı/g, "i")
    .replace(/İ/g, "I")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Upper case without accents: "Politren" and "POLİTREN" → "POLITREN". */
export function foldUpper(text: string): string {
  return foldAscii(text).toUpperCase();
}

export function xmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Characters XML 1.0 does not allow at all.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

export type Family = "point" | "line" | "polygon";

export function familyOf(type: Geometry["type"]): Family | null {
  switch (type) {
    case "Point":
    case "MultiPoint":
      return "point";
    case "LineString":
    case "MultiLineString":
      return "line";
    case "Polygon":
    case "MultiPolygon":
      return "polygon";
    default:
      return null;
  }
}

export const FAMILY_LABEL: Record<Family, string> = { point: "nokta", line: "çizgi", polygon: "alan" };

/** GeometryCollections opened up into their simple members (nested ones too). */
export function explode(g: Geometry | null | undefined): Geometry[] {
  if (!g) return [];
  if (g.type === "GeometryCollection") return g.geometries.flatMap(explode);
  return [g];
}

/** A file name without its folder and extension. */
export function baseName(name: string): string {
  const file = name.split(/[\\/]/).pop() ?? name;
  const dot = file.lastIndexOf(".");
  return dot > 0 ? file.slice(0, dot) : file;
}

/** Hands out layers of one file: colours in rotation, the file name as the group. */
export class LayerMaker {
  readonly layers: Layer[] = [];
  private readonly byKey = new Map<string, Layer>();

  constructor(private readonly group: string) {}

  /** The layer with this key, created on first use. */
  get(key: string, name: string, kind: LayerKind, extra?: { role?: NetworkRole; labelField?: string }): Layer {
    let layer = this.byKey.get(key);
    if (!layer) {
      layer = {
        id: newId("l"),
        name,
        kind,
        color: LAYER_COLORS[this.layers.length % LAYER_COLORS.length],
        visible: true,
        features: [],
        group: this.group,
        ...extra,
      };
      this.byKey.set(key, layer);
      this.layers.push(layer);
    }
    return layer;
  }
}

export function feat(geometry: Geometry, properties: Props): Feat {
  return { id: newId(), geometry, properties };
}

/** Any JSON value → a value a feature property can hold. */
export function toPropValue(v: unknown): string | number | boolean | null {
  if (v == null) return null;
  if (typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  return JSON.stringify(v);
}

/** Great-circle length in metres of a lon/lat path. */
export function geodesicLength(path: Position[]): number {
  const R = 6371008.8;
  const rad = Math.PI / 180;
  let sum = 0;
  for (let i = 1; i < path.length; i++) {
    const [lon1, lat1] = path[i - 1];
    const [lon2, lat2] = path[i];
    const dLat = (lat2 - lat1) * rad;
    const dLon = (lon2 - lon1) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    sum += 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  return sum;
}

/** The first property of a feature that names it, for formats with a name field. */
export function featureName(props: Props): string | null {
  for (const key of ["name", "AD", "ad", "id", "ID"]) {
    const v = props[key];
    if (v != null && v !== "") return String(v);
  }
  return null;
}

/** "#1470d6" → [20, 112, 214]; grey when the text is no hex colour. */
export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex.trim());
  const full = m ? m[1] : short ? short[1] + short[1] + short[2] + short[2] + short[3] + short[3] : "808080";
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
