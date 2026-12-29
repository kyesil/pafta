/**
 * The file-format library: one way in (`readAny`) and one way out (`exportLayers`).
 */
import type { Position } from "geojson";
import { fromWgs84Fn } from "./crs";
import { writeCsv } from "./csv";
import { dxfLayerNames, encodeDxf, writeDxf } from "./dxf";
import { parseGeoJson, writeGeoJson } from "./geojson";
import { buildInp, parseInp, SNAP_DEGREES, SNAP_METRES, writeInp, type InpOutput } from "./inp";
import { parseKml, writeKml } from "./kml";
import { parseNcz } from "./ncz";
import { dbfFieldNames, parseShpZip, prjWkt, writeShpZip } from "./shp";
import { FormatError, msg, type ExportFormatId, type ExportOptions, type ExportResult, type FormatId, type Layer, type Msg, type RawDataset } from "./types";
import { baseName } from "./util";

export * from "./types";
export * from "./crs";
export { parseNcz } from "./ncz";
export { buildInp, issueText, parseInp, writeInp } from "./inp";
export { parseGeoJson, writeGeoJson } from "./geojson";
export { parseKml, writeKml } from "./kml";
export { parseShpZip, writeShpZip } from "./shp";
export { writeDxf } from "./dxf";
export { writeCsv } from "./csv";

/** For <input type="file" accept=…>. */
export const ACCEPT = ".ncz,.inp,.geojson,.json,.zip,.shp,.kml,.kmz";

const BY_EXTENSION: Record<string, FormatId> = {
  ncz: "ncz", inp: "inp", geojson: "geojson", json: "geojson", zip: "shp", shp: "shp", kml: "kml", kmz: "kml",
};

/** The format of a file: by its extension, else by what its first bytes look like. */
export function detectFormat(name: string, head: Uint8Array): FormatId | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name.trim())?.[1].toLowerCase();
  if (ext && BY_EXTENSION[ext]) return BY_EXTENSION[ext];

  const text = new TextDecoder("latin1").decode(head.subarray(0, 4096));
  if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04)
    return /\.kml/i.test(text) ? "kml" : "shp";
  if (head.length >= 4 && head[0] === 0 && head[1] === 0 && head[2] === 0x27 && head[3] === 0x0a) return "shp";
  if (text.includes("NC_DEFAULT") || (head[0] === 0x01 && /\d\.\d\.\d\.\d{2,5}/.test(text.slice(0, 512)))) return "ncz";
  const start = text.replace(/^\u00ef\u00bb\u00bf/, "").trimStart();
  if (start.startsWith("<")) return /<(kml|Document|Folder|Placemark)[\s>]/.test(text) ? "kml" : null;
  if (start.startsWith("{")) return "geojson";
  if (/^\s*\[(TITLE|JUNCTIONS|RESERVOIRS|TANKS|PIPES|PUMPS|VALVES|OPTIONS|COORDINATES)\]/im.test(text)) return "inp";
  return null;
}

/** Text files are UTF-8; older Turkish ones are code page 1254. */
function decodeText(data: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("windows-1254").decode(data);
  }
}

/** Reads a file of any supported format. Throws an Error with a message for the person when it cannot. */
export async function readAny(file: { name: string; data: ArrayBuffer }): Promise<RawDataset> {
  const format = detectFormat(file.name, new Uint8Array(file.data, 0, Math.min(file.data.byteLength, 4096)));
  switch (format) {
    case "ncz":
      return parseNcz(file.data, file.name);
    case "inp":
      return parseInp(decodeText(file.data), file.name);
    case "geojson":
      return parseGeoJson(decodeText(file.data), file.name);
    case "kml":
      return parseKml(file.data, file.name);
    case "shp":
      return parseShpZip(file.data, file.name);
    default:
      throw new FormatError(
        `"${file.name}" tanınmayan bir dosya türü. Desteklenenler: NCZ, INP, GeoJSON, Shapefile (.zip), KML / KMZ.`,
        `"${file.name}" is not a file type that is known here. Supported: NCZ, INP, GeoJSON, Shapefile (.zip), KML / KMZ.`,
      );
  }
}

const TARGET: Record<ExportFormatId, { ext: string; mime: string }> = {
  geojson: { ext: "geojson", mime: "application/geo+json" },
  kml: { ext: "kml", mime: "application/vnd.google-earth.kml+xml" },
  shp: { ext: "zip", mime: "application/zip" },
  inp: { ext: "inp", mime: "text/plain" },
  dxf: { ext: "dxf", mime: "application/dxf" },
  csv: { ext: "csv", mime: "text/csv" },
};

function count(layers: Layer[], test: (l: Layer) => boolean): number {
  return layers.filter(test).length;
}

const EPANET_LOST = msg(
  "EPANET eğrileri, desenleri, kontrolleri ve seçenekleri taşınmaz; yalnız ağın geometrisi ve öznitelikleri yazılır.",
  "EPANET curves, patterns, controls and options are not carried over; only the network's geometry and attributes are written.",
);

/** What the target format cannot carry, as sentences for the person. */
function exportWarnings(layers: Layer[], opts: ExportOptions): Msg[] {
  const w: Msg[] = [];
  const add = (tr: string, en: string) => w.push(msg(tr, en));
  const network = Boolean(opts.inp) || layers.some((l) => l.role);
  const texts = count(layers, (l) => l.kind === "text");
  switch (opts.format) {
    case "geojson":
    case "kml":
      if (network) w.push(EPANET_LOST);
      if (texts) add("Yazı katmanları nokta olarak yazılır; yazının kendisi \"text\" özniteliğinde kalır.", "Text layers are written as points; the text itself stays in the \"text\" attribute.");
      if (opts.format === "kml")
        add("Katman renkleri dışında çizim stili taşınmaz; koordinatlar her zaman WGS 84 enlem / boylamdır.", "Apart from layer colours no drawing style is carried over; coordinates are always WGS 84 latitude / longitude.");
      else if (opts.epsg !== 4326 || opts.project)
        add("GeoJSON her zaman WGS 84 enlem / boylam olarak yazılır; seçilen koordinat sistemi kullanılmadı.", "GeoJSON is always written in WGS 84 latitude / longitude; the chosen coordinate system was not used.");
      break;
    case "shp": {
      add("Shapefile her katman için ayrı bir dosya takımıdır (.shp, .shx, .dbf, .cpg); hepsi tek bir zip içinde verilir.", "A Shapefile is a separate set of files for each layer (.shp, .shx, .dbf, .cpg); all of them come in one zip.");
      const renamed: string[] = [];
      for (const layer of layers) {
        const keys = [...new Set(layer.features.flatMap((f) => Object.keys(f.properties)))];
        dbfFieldNames(keys).forEach((name, i) => {
          if (name !== keys[i] && renamed.length < 8) renamed.push(`${keys[i]} → ${name}`);
        });
      }
      if (renamed.length)
        add(`Alan adları en çok 10 karakter ve Türkçe harfsiz olabilir; bazıları değişti: ${renamed.join(", ")}.`, `Field names can have at most 10 characters and no Turkish letters; some were changed: ${renamed.join(", ")}.`);
      add("254 karakterden uzun yazılar kesilir.", "Texts longer than 254 characters are cut.");
      if (network) w.push(EPANET_LOST);
      if (texts) add("Yazı katmanları nokta olarak yazılır.", "Text layers are written as points.");
      if (opts.project) add("Koordinat sistemi bilinmediği için .prj dosyası yazılmadı.", "No .prj file was written, because the coordinate system is not known.");
      else if (!prjWkt(opts.epsg))
        add(`EPSG:${opts.epsg} için .prj dosyası yazılamadı; dosyayı açan programda koordinat sistemini elle seçin.`, `No .prj file could be written for EPSG:${opts.epsg}; choose the coordinate system yourself in the program that opens the file.`);
      break;
    }
    case "inp": {
      add("INP yalnız ağın geometrisini ve EPANET'in bildiği alanları taşır; diğer öznitelikler yazılmaz.", "INP carries only the network's geometry and the fields EPANET knows; other attributes are not written.");
      const skipped = count(layers, (l) => l.kind === "polygon" || l.kind === "text");
      if (skipped) add(`${skipped} alan ya da yazı katmanı EPANET ağına girmez; atlandı.`, `${skipped} area or text layers have no place in an EPANET network and were skipped.`);
      const plainLines = count(layers, (l) => !l.role && l.kind === "line");
      const plainPoints = count(layers, (l) => !l.role && l.kind === "point");
      if (plainLines) add(`Ağ rolü olmayan ${plainLines} çizgi katmanı boru olarak yazıldı.`, `${plainLines} line layers without a network role were written as pipes.`);
      if (plainPoints) add(`Ağ rolü olmayan ${plainPoints} nokta katmanı kavşak olarak yazıldı.`, `${plainPoints} point layers without a network role were written as junctions.`);
      if (!opts.inp)
        add(
          "Kaynak bir EPANET dosyası olmadığı için seçenekler en yalın hâliyle yazıldı (LPS, Hazen-Williams); kaynak ya da depo yoksa model çözülmez.",
          "The source is not an EPANET file, so the plainest options were written (LPS, Hazen-Williams); without a reservoir or tank the model does not solve.",
        );
      if (!opts.project && opts.epsg === 4326)
        add("Koordinatlar enlem / boylam olarak yazıldı; boru boyları metre cinsinden hesaplandı.", "Coordinates were written as latitude / longitude; pipe lengths were worked out in metres.");
      break;
    }
    case "dxf": {
      add("DXF öznitelik taşımaz: yalnız geometri, katmanlar, katman renkleri ve yazılar yazılır.", "DXF carries no attributes: only geometry, layers, layer colours and texts are written.");
      const names = dxfLayerNames(layers.map((l) => l.name));
      if (names.some((n, i) => n !== layers[i].name)) add("Katman adları DXF kurallarına göre büyük harfe ve Türkçe harfsiz yazıya çevrildi.", "Layer names were changed to capitals without Turkish letters, as DXF requires.");
      add(
        "Dosya AutoCAD R12 biçimindedir ve yazılar Windows-1254 kod sayfasıyla yazılır; bu kod sayfasında olmayan harfler \"?\" olur.",
        "The file is in AutoCAD R12 format and its texts are in the Windows-1254 code page; letters missing from it become \"?\".",
      );
      if (!opts.project && opts.epsg === 4326)
        add("Koordinatlar enlem / boylam (derece) olarak yazıldı; CAD programları için metre tabanlı bir koordinat sistemi seçin.", "Coordinates were written as latitude / longitude (degrees); choose a system in metres for CAD programs.");
      break;
    }
    case "csv":
      if (layers.length > 1) add(`CSV tek katman taşır: yalnız "${layers[0].name}" katmanı yazıldı.`, `CSV holds one layer: only "${layers[0].name}" was written.`);
      if (network) w.push(EPANET_LOST);
      break;
  }
  return w;
}

/** What `exportLayers` would warn about, without writing the file; only an INP has to be built to know. */
export function previewExport(layers: Layer[], opts: ExportOptions): Pick<ExportResult, "warnings" | "issues"> {
  if (opts.format === "inp") return exportLayers(layers, opts);
  if (!opts.project) projectionOf(opts);
  return { warnings: exportWarnings(layers, opts) };
}

function projectionOf(opts: ExportOptions): (lonLat: Position) => Position {
  try {
    return opts.project ?? fromWgs84Fn(opts.epsg);
  } catch {
    throw new FormatError(`EPSG:${opts.epsg} koordinat sistemi tanınmıyor.`, `The coordinate system EPSG:${opts.epsg} is not known.`);
  }
}

/** Writes layers (lon/lat) in the chosen format. */
export function exportLayers(layers: Layer[], opts: ExportOptions): ExportResult {
  if (!layers.length) throw new FormatError("Dışa aktarılacak katman yok.", "There is no layer to export.");
  const project = projectionOf(opts);
  const target = TARGET[opts.format];
  let data: Uint8Array | string;
  let inp: InpOutput | undefined;
  switch (opts.format) {
    case "geojson":
      data = writeGeoJson(layers);
      break;
    case "kml":
      data = writeKml(layers, baseName(opts.fileName));
      break;
    case "shp":
      data = writeShpZip(layers, project, opts.project ? null : opts.epsg);
      break;
    case "inp":
      inp = buildInp(layers, opts.inp, project, { snap: !opts.project && opts.epsg === 4326 ? SNAP_DEGREES : SNAP_METRES, planar: Boolean(opts.project) });
      data = inp.text;
      break;
    case "dxf":
      data = encodeDxf(writeDxf(layers, project));
      break;
    case "csv":
      data = writeCsv(layers[0], project);
      break;
  }
  const stem = opts.fileName.replace(/\.(ncz|inp|geojson|json|zip|shp|kml|kmz|dxf|csv)$/i, "") || "pafta";
  return {
    fileName: `${stem}.${target.ext}`,
    mime: target.mime,
    data,
    warnings: [...(inp?.warnings ?? []), ...exportWarnings(layers, opts)],
    issues: inp?.issues,
  };
}
