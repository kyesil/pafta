/**
 * ASCII DXF (AutoCAD R12), write-only. This is how a drawing goes back into Netcad, AutoCAD or
 * any other CAD program: geometry, layers, layer colours and texts. DXF carries no attributes.
 */
import type { Geometry, Position } from "geojson";
import type { Layer, PropValue } from "./types";
import { explode, foldAscii, hexToRgb } from "./util";

/** The RGB value of every AutoCAD colour index (ACI) 1–249. */
function aciPalette(): [number, number, number][] {
  const palette: [number, number, number][] = [
    [0, 0, 0], [255, 0, 0], [255, 255, 0], [0, 255, 0], [0, 255, 255], [0, 0, 255], [255, 0, 255], [255, 255, 255],
    [128, 128, 128], [192, 192, 192],
  ];
  // 10–249: 24 hues of 15°, each in five brightness steps, full and half saturation alternating.
  const values = [1, 0.65, 0.5, 0.3, 0.15];
  for (let i = 10; i < 250; i++) {
    const hue = (Math.floor(i / 10) - 1) * 15;
    const value = values[Math.floor((i % 10) / 2)];
    const saturation = i % 2 === 0 ? 1 : 0.5;
    const f = (n: number) => {
      const k = (n + hue / 60) % 6;
      return Math.round(255 * (value - value * saturation * Math.max(0, Math.min(k, 4 - k, 1))));
    };
    palette.push([f(5), f(3), f(1)]);
  }
  return palette;
}

const PALETTE = aciPalette();

/** The AutoCAD colour index closest to a hex colour (white / black, index 7, is left to the CAD program). */
export function aciColor(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  let best = 7;
  let bestDist = Infinity;
  for (let i = 1; i < PALETTE.length; i++) {
    if (i === 7) continue;
    const [pr, pg, pb] = PALETTE[i];
    const dist = (pr - r) ** 2 + (pg - g) ** 2 + (pb - b) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

/** DXF R12 layer names: A–Z, 0–9, "$", "-", "_"; at most 31 characters; unique. */
export function dxfLayerNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const base = foldAscii(raw).toUpperCase().replace(/[^A-Z0-9$_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 31) || "KATMAN";
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base.slice(0, 31 - String(n).length - 1)}_${n}`;
    used.add(name);
    return name;
  });
}

function numberOf(v: PropValue | undefined, fallback: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** Metres keep a tenth of a millimetre; degrees keep eight places. */
function coord(v: number): string {
  return Math.abs(v) > 360 ? v.toFixed(4) : v.toFixed(8);
}

/**
 * Writes the layers as a DXF drawing. `layers` hold lon/lat; `project` gives the drawing coordinates.
 * Points → POINT, lines → POLYLINE, polygons → closed POLYLINE, text layers → TEXT
 * (`text`, `height` in drawing units, `angle` in degrees counter-clockwise).
 */
export function writeDxf(layers: Layer[], project: (lonlat: Position) => Position): string {
  const names = dxfLayerNames(layers.map((l) => l.name));
  const body: (string | number)[] = [];
  const ext = [Infinity, Infinity, -Infinity, -Infinity];
  const at = (p: Position): Position => {
    const q = project(p);
    if (q[0] < ext[0]) ext[0] = q[0];
    if (q[1] < ext[1]) ext[1] = q[1];
    if (q[0] > ext[2]) ext[2] = q[0];
    if (q[1] > ext[3]) ext[3] = q[1];
    return q;
  };
  const xyz = (p: Position) => [10, coord(p[0]), 20, coord(p[1]), 30, "0.0"];
  const polyline = (layer: string, path: Position[], closed: boolean) => {
    const points = path.map(at);
    const last = points.length - 1;
    if (closed && last > 0 && points[0][0] === points[last][0] && points[0][1] === points[last][1]) points.pop();
    if (points.length < 2) return;
    body.push(0, "POLYLINE", 8, layer, 66, 1, 70, closed ? 1 : 0, 10, "0.0", 20, "0.0", 30, "0.0");
    for (const p of points) body.push(0, "VERTEX", 8, layer, ...xyz(p));
    body.push(0, "SEQEND", 8, layer);
  };
  const draw = (layer: string, g: Geometry) => {
    switch (g.type) {
      case "Point":
        body.push(0, "POINT", 8, layer, ...xyz(at(g.coordinates)));
        break;
      case "MultiPoint":
        for (const p of g.coordinates) body.push(0, "POINT", 8, layer, ...xyz(at(p)));
        break;
      case "LineString":
        polyline(layer, g.coordinates, false);
        break;
      case "MultiLineString":
        for (const path of g.coordinates) polyline(layer, path, false);
        break;
      case "Polygon":
        for (const ring of g.coordinates) polyline(layer, ring, true);
        break;
      case "MultiPolygon":
        for (const rings of g.coordinates) for (const ring of rings) polyline(layer, ring, true);
        break;
    }
  };

  layers.forEach((layer, i) => {
    for (const f of layer.features)
      for (const g of explode(f.geometry)) {
        if (layer.kind !== "text") {
          draw(names[i], g);
          continue;
        }
        const text = String(f.properties.text ?? "").replace(/[\r\n]+/g, " ").trim();
        if (text && g.type === "Point")
          body.push(
            0, "TEXT", 8, names[i], ...xyz(at(g.coordinates)),
            40, Math.max(0.01, numberOf(f.properties.height, 2)).toFixed(3), 1, text,
            50, numberOf(f.properties.angle, 0).toFixed(3), 7, "STANDARD",
          );
      }
  });

  const extents = ext[0] === Infinity ? [0, 0, 0, 0] : ext;
  const out: (string | number)[] = [
    0, "SECTION", 2, "HEADER",
    9, "$ACADVER", 1, "AC1009",
    9, "$DWGCODEPAGE", 3, "ANSI_1254",
    9, "$INSBASE", 10, "0.0", 20, "0.0", 30, "0.0",
    9, "$EXTMIN", 10, coord(extents[0]), 20, coord(extents[1]), 30, "0.0",
    9, "$EXTMAX", 10, coord(extents[2]), 20, coord(extents[3]), 30, "0.0",
    0, "ENDSEC",
    0, "SECTION", 2, "TABLES",
    0, "TABLE", 2, "LTYPE", 70, 1,
    0, "LTYPE", 2, "CONTINUOUS", 70, 64, 3, "Solid line", 72, 65, 73, 0, 40, "0.0",
    0, "ENDTAB",
    0, "TABLE", 2, "LAYER", 70, layers.length,
  ];
  layers.forEach((layer, i) => out.push(0, "LAYER", 2, names[i], 70, 0, 62, aciColor(layer.color), 6, "CONTINUOUS"));
  out.push(
    0, "ENDTAB",
    0, "TABLE", 2, "STYLE", 70, 1,
    0, "STYLE", 2, "STANDARD", 70, 0, 40, "0.0", 41, "1.0", 50, "0.0", 71, 0, 42, "2.5", 3, "txt", 4, "",
    0, "ENDTAB",
    0, "ENDSEC",
    0, "SECTION", 2, "ENTITIES",
  );
  // A municipal drawing has hundreds of thousands of pairs: too many to pass as arguments.
  return [...out, ...body, 0, "ENDSEC", 0, "EOF"].join("\r\n") + "\r\n";
}

/**
 * DXF R12 has no Unicode: the text is stored in the Turkish Windows code page (1254), which the
 * header names. Characters outside it become "?".
 */
export function encodeDxf(text: string): Uint8Array {
  const table = new Map<string, number>();
  const decoder = new TextDecoder("windows-1254");
  for (let b = 128; b < 256; b++) table.set(decoder.decode(Uint8Array.of(b)), b);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    out[i] = code < 128 ? code : (table.get(text[i]) ?? 0x3f);
  }
  return out;
}
