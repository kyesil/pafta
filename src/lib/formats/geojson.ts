/**
 * GeoJSON (RFC 7946, and older files that name their coordinate system in a `crs` member).
 */
import type { Geometry } from "geojson";
import { crsByEpsg, guessCrs, layersBounds, mapGeometry } from "./crs";
import { FormatError, msg, type CrsInfo, type Layer, type Msg, type Props, type RawDataset } from "./types";
import { baseName, explode, FAMILY_LABEL, familyOf, feat, LayerMaker, toPropValue, type Family } from "./util";

/** Properties that say which layer a feature belongs to, in the order they are looked for. */
const LAYER_KEYS = ["layer", "Layer", "KATMAN"];
/** More distinct values than this is an attribute, not a list of layers. */
const MAX_LAYERS = 40;

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** True when `v` is coordinates nested `depth` arrays deep (0 = one position). */
function isCoords(v: unknown, depth: number): boolean {
  if (!Array.isArray(v)) return false;
  if (depth === 0) return v.length >= 2 && typeof v[0] === "number" && typeof v[1] === "number" && Number.isFinite(v[0]) && Number.isFinite(v[1]);
  return v.every((x) => isCoords(x, depth - 1));
}

const DEPTH: Record<string, number> = {
  Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3,
};

function isGeometry(v: unknown): v is Geometry {
  if (!isObject(v) || typeof v.type !== "string") return false;
  if (v.type === "GeometryCollection") return Array.isArray(v.geometries) && v.geometries.every(isGeometry);
  return v.type in DEPTH && isCoords(v.coordinates, DEPTH[v.type]);
}

/** Geometries that have nothing to draw: no points, a line of one point, a ring of fewer than four. */
function isEmpty(g: Geometry): boolean {
  switch (g.type) {
    case "MultiPoint":
      return g.coordinates.length === 0;
    case "LineString":
      return g.coordinates.length < 2;
    case "MultiLineString":
      return g.coordinates.length === 0 || g.coordinates.some((l) => l.length < 2);
    case "Polygon":
      return g.coordinates.length === 0 || g.coordinates[0].length < 4;
    case "MultiPolygon":
      return g.coordinates.length === 0 || g.coordinates.some((p) => p.length === 0 || p[0].length < 4);
    default:
      return false;
  }
}

/** EPSG code of a legacy `crs` member: "EPSG:5255", "urn:ogc:def:crs:EPSG::5255", CRS84 → 4326. */
function namedEpsg(root: Json): number | null {
  const crs = root.crs;
  if (!isObject(crs) || !isObject(crs.properties)) return null;
  const name = crs.properties.name;
  if (typeof name !== "string") return null;
  if (/CRS84/i.test(name)) return 4326;
  const m = /EPSG:{1,2}(?:[\d.]*:)?(\d{4,6})\s*$/i.exec(name);
  return m ? Number(m[1]) : null;
}

/** Reads a FeatureCollection, a single Feature or a bare Geometry. Coordinates stay as written. */
export function parseGeoJson(text: string, name: string): RawDataset {
  let root: unknown;
  try {
    root = JSON.parse(text.replace(/^\ufeff/, ""));
  } catch {
    throw new FormatError("Dosya geçerli bir JSON değil; GeoJSON olarak okunamadı.", "The file is not valid JSON and could not be read as GeoJSON.");
  }
  if (!isObject(root) || typeof root.type !== "string")
    throw new FormatError("Bu JSON bir GeoJSON değil: FeatureCollection, Feature ya da geometri bekleniyordu.", "This JSON is not GeoJSON: a FeatureCollection, Feature or geometry was expected.");

  let items: unknown[];
  if (root.type === "FeatureCollection") items = Array.isArray(root.features) ? root.features : [];
  else if (root.type === "Feature") items = [root];
  else if (isGeometry(root)) items = [{ type: "Feature", geometry: root, properties: {} }];
  else throw new FormatError("Bu JSON bir GeoJSON değil: FeatureCollection, Feature ya da geometri bekleniyordu.", "This JSON is not GeoJSON: a FeatureCollection, Feature or geometry was expected.");

  const warnings: Msg[] = [];
  const parsed: { geometry: Geometry; family: Family; props: Props }[] = [];
  let noGeometry = 0;
  let broken = 0;
  for (const item of items) {
    if (!isObject(item)) {
      broken += 1;
      continue;
    }
    if (item.geometry == null) {
      noGeometry += 1;
      continue;
    }
    if (!isGeometry(item.geometry)) {
      broken += 1;
      continue;
    }
    const props: Props = {};
    if (isObject(item.properties)) for (const [k, v] of Object.entries(item.properties)) props[k] = toPropValue(v);
    for (const geometry of explode(item.geometry)) {
      const family = familyOf(geometry.type);
      if (!family || isEmpty(geometry)) broken += 1;
      else parsed.push({ geometry, family, props });
    }
  }
  if (noGeometry) warnings.push(msg(`${noGeometry} kaydın geometrisi yok; atlandı.`, `${noGeometry} records have no geometry and were skipped.`));
  if (broken) warnings.push(msg(`${broken} kaydın geometrisi bozuk ya da boş; atlandı.`, `${broken} records have broken or empty geometry and were skipped.`));

  // Split by a layer property when the features carry one with few enough values.
  let layerKey: string | null = null;
  for (const key of LAYER_KEYS) {
    const values = new Set<string>();
    for (const p of parsed) {
      const v = p.props[key];
      if (typeof v === "string" && v !== "") values.add(v);
    }
    if (values.size >= 1 && values.size <= MAX_LAYERS) {
      layerKey = key;
      break;
    }
  }
  const base = baseName(name);
  const groupOf = (props: Props): string => {
    const v = layerKey ? props[layerKey] : null;
    return typeof v === "string" && v !== "" ? v : base;
  };
  const families = new Map<string, Set<Family>>();
  for (const p of parsed) {
    const g = groupOf(p.props);
    families.set(g, (families.get(g) ?? new Set<Family>()).add(p.family));
  }
  const maker = new LayerMaker(name);
  for (const p of parsed) {
    const g = groupOf(p.props);
    const mixed = (families.get(g)?.size ?? 1) > 1;
    maker
      .get(`${g}\u0000${p.family}`, mixed ? `${g} (${FAMILY_LABEL[p.family]})` : g, p.family)
      .features.push(feat(p.geometry, p.props));
  }
  if (!parsed.length) warnings.push(msg("Dosyada çizilebilecek kayıt bulunamadı.", "No record that can be drawn was found in the file."));

  let crs: CrsInfo;
  const named = namedEpsg(root);
  if (named !== null && crsByEpsg(named)) crs = { epsg: named, source: "file" };
  else {
    crs = guessCrs(layersBounds(maker.layers));
    if (named !== null)
      warnings.push(
        msg(
          `Dosya EPSG:${named} koordinat sistemini söylüyor, ancak bu sistem tanınmıyor; koordinatlara bakılarak tahmin edildi.`,
          `The file names the coordinate system EPSG:${named}, which is not known here; it was guessed from the coordinates.`,
          "crs",
        ),
      );
    else if (crs.source === "guess")
      warnings.push(
        msg(
          "Koordinatlar enlem / boylam değil ve dosyada koordinat sistemi yazmıyor; koordinatlara bakılarak tahmin edildi.",
          "The coordinates are not latitude / longitude and the file names no coordinate system; it was guessed from the coordinates.",
          "crs",
        ),
      );
    else if (crs.source === "unknown" && parsed.length)
      warnings.push(msg("Koordinat sistemi anlaşılamadı; elle seçin.", "The coordinate system could not be worked out; choose it yourself.", "crs"));
  }

  return { name, format: "geojson", layers: maker.layers, crs, warnings, stats: { features: parsed.length } };
}

function round7(v: number): number {
  return Math.round(v * 1e7) / 1e7;
}

/** One FeatureCollection of all layers (lon/lat); every feature says its layer in `layer`. */
export function writeGeoJson(layers: Layer[]): string {
  const rows: string[] = [];
  for (const layer of layers)
    for (const f of layer.features)
      rows.push(
        JSON.stringify({
          type: "Feature",
          properties: { ...f.properties, layer: layer.name },
          geometry: mapGeometry(f.geometry, (p) => (p.length > 2 ? [round7(p[0]), round7(p[1]), p[2]] : [round7(p[0]), round7(p[1])])),
        }),
      );
  return `{"type":"FeatureCollection","features":[\n${rows.join(",\n")}\n]}\n`;
}
