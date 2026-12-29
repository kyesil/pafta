/**
 * KML 2.2 and KMZ (a zip with a .kml inside). Always WGS 84 lon/lat.
 */
import { kmlWithFolders, type Folder, type Root } from "@tmcw/togeojson";
import { unzipSync } from "fflate";
import type { Feature, Geometry, Position } from "geojson";
import { FormatError, msg, type Layer, type Msg, type PropValue, type Props, type RawDataset } from "./types";
import { baseName, explode, FAMILY_LABEL, familyOf, feat, featureName, hexToRgb, LayerMaker, toPropValue, xmlEscape, type Family } from "./util";

/** Drawing hints togeojson copies into the properties; they are not data. */
const STYLE_PROPS = new Set([
  "stroke", "stroke-opacity", "stroke-width", "fill", "fill-opacity", "icon", "icon-scale", "icon-heading",
  "icon-offset", "icon-offset-units", "icon-color", "icon-opacity", "label-scale", "label-color", "label-opacity",
  "styleUrl", "styleHash", "styleMapHash", "visibility",
]);
/** Properties the writer may have copied into <name>. */
const NAME_SOURCES = ["AD", "ad", "id", "ID", "text"];

function isZip(d: Uint8Array): boolean {
  return d.length > 4 && d[0] === 0x50 && d[1] === 0x4b && d[2] === 0x03 && d[3] === 0x04;
}

/** The KML text of a .kml or .kmz file, decoded as its XML declaration says (UTF-8 otherwise). */
function kmlText(buf: ArrayBuffer): string {
  let data: Uint8Array = new Uint8Array(buf);
  if (isZip(data)) {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(data, { filter: (f) => /\.kml$/i.test(f.name) });
    } catch {
      throw new FormatError("KMZ dosyası açılamadı: zip arşivi bozuk.", "The KMZ file could not be opened: the zip archive is damaged.");
    }
    const names = Object.keys(files);
    const main = names.find((n) => /(^|\/)doc\.kml$/i.test(n)) ?? names[0];
    if (!main) throw new FormatError("KMZ dosyasının içinde .kml bulunamadı.", "There is no .kml inside the KMZ file.");
    data = files[main];
  }
  const head = new TextDecoder("latin1").decode(data.subarray(0, 200));
  const declared = /<\?xml[^>]*encoding=["']([\w.-]+)["']/i.exec(head)?.[1];
  try {
    return new TextDecoder(declared ?? "utf-8").decode(data);
  } catch {
    return new TextDecoder("utf-8").decode(data);
  }
}

/** ExtendedData comes as text: "110" → 110, but "007" and "1.50" stay as written. */
function fromText(v: PropValue): PropValue {
  if (typeof v !== "string" || v === "" || v.length > 17) return v;
  const n = Number(v);
  return Number.isFinite(n) && String(n) === v ? n : v;
}

function cleanProps(raw: Feature["properties"]): { props: Props; stroke: string | null } {
  const props: Props = {};
  let stroke: string | null = null;
  for (const [key, value] of Object.entries(raw ?? {})) {
    if (key === "stroke" && typeof value === "string") stroke = value;
    if (STYLE_PROPS.has(key)) continue;
    // togeojson gives HTML descriptions as { "@type": "html", value }.
    const plain = value && typeof value === "object" && "value" in value ? (value as { value: unknown }).value : value;
    props[key] = key === "name" || key === "description" ? toPropValue(plain) : fromText(toPropValue(plain));
  }
  if (props.name != null && NAME_SOURCES.some((k) => props[k] != null && String(props[k]) === String(props.name))) delete props.name;
  return { props, stroke };
}

/**
 * The simple geometries of a placemark. A MultiGeometry comes as a GeometryCollection: its members
 * of one kind are put together again (two LineStrings → one MultiLineString), so that a placemark
 * stays one feature per kind.
 */
function sameKindMerged(geometry: Geometry | null): Geometry[] {
  const parts = explode(geometry);
  if (parts.length < 2) return parts;
  const points: Position[] = [];
  const lines: Position[][] = [];
  const polygons: Position[][][] = [];
  for (const g of parts) {
    if (g.type === "Point") points.push(g.coordinates);
    else if (g.type === "MultiPoint") points.push(...g.coordinates);
    else if (g.type === "LineString") lines.push(g.coordinates);
    else if (g.type === "MultiLineString") lines.push(...g.coordinates);
    else if (g.type === "Polygon") polygons.push(g.coordinates);
    else if (g.type === "MultiPolygon") polygons.push(...g.coordinates);
  }
  const out: Geometry[] = [];
  if (points.length) out.push(points.length === 1 ? { type: "Point", coordinates: points[0] } : { type: "MultiPoint", coordinates: points });
  if (lines.length) out.push(lines.length === 1 ? { type: "LineString", coordinates: lines[0] } : { type: "MultiLineString", coordinates: lines });
  if (polygons.length) out.push(polygons.length === 1 ? { type: "Polygon", coordinates: polygons[0] } : { type: "MultiPolygon", coordinates: polygons });
  return out;
}

/** Reads a KML or KMZ file. Layers follow the KML folders, else the geometry kind. */
export function parseKml(buf: ArrayBuffer, name: string): RawDataset {
  const text = kmlText(buf);
  let root: Root;
  try {
    const dom = new DOMParser().parseFromString(text, "text/xml");
    if (dom.getElementsByTagName("parsererror").length || !dom.documentElement) throw new Error("xml");
    if (!/^(kml|Document|Folder|Placemark)$/.test(dom.documentElement.localName ?? "")) throw new Error("root");
    root = kmlWithFolders(dom);
  } catch {
    throw new FormatError("Bu dosya geçerli bir KML değil: XML olarak okunamadı ya da KML öğeleri yok.", "This file is not valid KML: it could not be read as XML, or it has no KML elements.");
  }

  const base = baseName(name);
  const items: { group: string; family: Family; geometry: Geometry; props: Props; stroke: string | null }[] = [];
  let skipped = 0;
  const walk = (children: (Folder | Feature<Geometry | null>)[], folder: string | null) => {
    for (const child of children) {
      if (child.type === "folder") {
        const title = child.meta.name;
        walk(child.children, typeof title === "string" && title.trim() ? title.trim() : folder);
        continue;
      }
      const parts = sameKindMerged(child.geometry);
      if (!parts.length) skipped += 1;
      const { props, stroke } = cleanProps(child.properties);
      for (const geometry of parts) {
        const family = familyOf(geometry.type);
        if (family) items.push({ group: folder ?? base, family, geometry, props, stroke });
      }
    }
  };
  walk(root.children, null);

  const families = new Map<string, Set<Family>>();
  for (const it of items) families.set(it.group, (families.get(it.group) ?? new Set<Family>()).add(it.family));
  const maker = new LayerMaker(name);
  const strokes = new Map<Layer, Set<string | null>>();
  for (const it of items) {
    const mixed = (families.get(it.group)?.size ?? 1) > 1;
    const layer = maker.get(`${it.group}\u0000${it.family}`, mixed ? `${it.group} (${FAMILY_LABEL[it.family]})` : it.group, it.family);
    layer.features.push(feat(it.geometry, it.props));
    strokes.set(layer, (strokes.get(layer) ?? new Set<string | null>()).add(it.stroke));
  }
  // A layer drawn in one colour keeps it.
  for (const [layer, set] of strokes) {
    const only = set.size === 1 ? [...set][0] : null;
    if (only && /^#[0-9a-f]{6}$/i.test(only)) layer.color = only.toLowerCase();
  }

  const warnings: Msg[] = [];
  if (skipped)
    warnings.push(
      msg(
        `${skipped} yer işaretinin geometrisi yok (yalnız metin ya da desteklenmeyen tür); atlandı.`,
        `${skipped} placemarks have no geometry (text only, or an unsupported type) and were skipped.`,
      ),
    );
  if (!items.length) warnings.push(msg("Dosyada çizilebilecek yer işareti bulunamadı.", "No placemark that can be drawn was found in the file."));
  return { name, format: "kml", layers: maker.layers, crs: { epsg: 4326, source: "file" }, warnings, stats: { features: items.length } };
}

// ------------------------------------------------------------------------------------------ writing

function coordText(path: Position[]): string {
  return path
    .map((p) => `${Number(p[0].toFixed(7))},${Number(p[1].toFixed(7))}${p.length > 2 && Number.isFinite(p[2]) ? `,${p[2]}` : ""}`)
    .join(" ");
}

function geometryXml(g: Geometry): string {
  switch (g.type) {
    case "Point":
      return `<Point><coordinates>${coordText([g.coordinates])}</coordinates></Point>`;
    case "LineString":
      return `<LineString><tessellate>1</tessellate><coordinates>${coordText(g.coordinates)}</coordinates></LineString>`;
    case "Polygon": {
      const ring = (r: Position[]) => `<LinearRing><coordinates>${coordText(r)}</coordinates></LinearRing>`;
      const inner = g.coordinates.slice(1).map((r) => `<innerBoundaryIs>${ring(r)}</innerBoundaryIs>`).join("");
      return `<Polygon><outerBoundaryIs>${ring(g.coordinates[0] ?? [])}</outerBoundaryIs>${inner}</Polygon>`;
    }
    case "MultiPoint":
      return `<MultiGeometry>${g.coordinates.map((c) => geometryXml({ type: "Point", coordinates: c })).join("")}</MultiGeometry>`;
    case "MultiLineString":
      return `<MultiGeometry>${g.coordinates.map((c) => geometryXml({ type: "LineString", coordinates: c })).join("")}</MultiGeometry>`;
    case "MultiPolygon":
      return `<MultiGeometry>${g.coordinates.map((c) => geometryXml({ type: "Polygon", coordinates: c })).join("")}</MultiGeometry>`;
    case "GeometryCollection":
      return `<MultiGeometry>${g.geometries.map(geometryXml).join("")}</MultiGeometry>`;
  }
}

/** "#1470d6" → KML's aabbggrr. */
function kmlColor(hex: string, alpha: string): string {
  const [r, g, b] = hexToRgb(hex);
  return alpha + [b, g, r].map((v) => v.toString(16).padStart(2, "0")).join("");
}

/** KML 2.2 with one Folder and one Style per layer (lon/lat). */
export function writeKml(layers: Layer[], title = "Pafta"): string {
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    "<Document>",
    `<name>${xmlEscape(title)}</name>`,
  ];
  layers.forEach((layer, i) => {
    out.push(
      `<Style id="s${i}"><LineStyle><color>${kmlColor(layer.color, "ff")}</color><width>${layer.kind === "polygon" ? 1.5 : 2.5}</width></LineStyle>` +
        `<PolyStyle><color>${kmlColor(layer.color, "59")}</color></PolyStyle>` +
        `<IconStyle><color>${kmlColor(layer.color, "ff")}</color><scale>0.7</scale>` +
        "<Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle></Style>",
    );
  });
  layers.forEach((layer, i) => {
    out.push("<Folder>", `<name>${xmlEscape(layer.name)}</name>`);
    for (const f of layer.features) {
      const label = layer.kind === "text" && f.properties.text != null ? String(f.properties.text) : featureName(f.properties);
      const data = Object.entries(f.properties)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => `<Data name="${xmlEscape(k)}"><value>${xmlEscape(String(v))}</value></Data>`)
        .join("");
      out.push(
        "<Placemark>" +
          (label ? `<name>${xmlEscape(label)}</name>` : "") +
          `<styleUrl>#s${i}</styleUrl>` +
          (data ? `<ExtendedData>${data}</ExtendedData>` : "") +
          geometryXml(f.geometry) +
          "</Placemark>",
      );
    }
    out.push("</Folder>");
  });
  out.push("</Document>", "</kml>", "");
  return out.join("\n");
}
