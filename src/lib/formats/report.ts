/** What is remembered about how a file was read, for the file report. */
import { msg, type CrsInfo, type FormatId, type LayerKind, type Msg, type RawDataset } from "./types";

/** How the coordinate system in use came about; "user" once the person has chosen or confirmed it, "sample" for our own file. */
export type CrsHow = CrsInfo["source"] | "user" | "sample";

export interface ImportReport {
  layers: number;
  counts: Record<LayerKind, number>;
  /** As found in the file. The system in use now is in FileInfo. */
  crs: CrsInfo;
  warnings: Msg[];
}

export function importReport(ds: RawDataset): ImportReport {
  const counts: ImportReport["counts"] = { point: 0, line: 0, polygon: 0, text: 0 };
  for (const l of ds.layers) counts[l.kind] += l.features.length;
  return { layers: ds.layers.length, counts, crs: ds.crs, warnings: ds.warnings };
}

/** The warnings that still hold: a guessed system is settled once the person has chosen one, or when we know it. */
export function openWarnings(report: ImportReport | undefined, how: CrsHow | undefined): Msg[] {
  return (report?.warnings ?? []).filter((w) => !(w.topic === "crs" && (how === "user" || how === "sample")));
}

/** What each format cannot carry, and what that means when the file is handed on. */
export const FORMAT_NOTES: Record<FormatId, { limits: Msg[]; exports: Msg[] }> = {
  ncz: {
    limits: [
      msg("Yalnız Netcad 8 çizimleriyle denendi.", "Tried only with Netcad 8 drawings."),
      msg("Çizgi kalınlığı, çizgi tipi ve yazı tipi okunmaz.", "Line widths, line types and fonts are not read."),
    ],
    exports: [
      msg(
        "Okunmayan nesneler dışa aktardığın dosyada da olmaz. Asıl NCZ dosyasını sakla.",
        "What was not read will also be missing from anything you export. Keep the original NCZ file.",
      ),
      msg("NCZ yazılamaz. Çizimi Netcad'e geri götürmek için DXF kullan; DXF öznitelik taşımaz.", "NCZ cannot be written. Use DXF to take the drawing back into Netcad; DXF carries no attributes."),
      msg("INP olarak verirsen çap, yazı etiketlerinden gelen değerdir; kot ve pürüzlülük eksik kalır.", "If you export INP, diameters are the ones taken from label texts; elevations and roughness are missing."),
    ],
  },
  inp: {
    limits: [msg("INP koordinat sistemini yazmaz ve yalnız EPANET'in bildiği alanları taşır.", "INP does not name its coordinate system and carries only the fields EPANET knows.")],
    exports: [
      msg(
        "Yeniden INP yazıldığında eğriler, desenler, kontroller ve seçenekler olduğu gibi kalır; düğüm, boru ve koordinat bölümleri haritadan yazılır.",
        "When written back to INP, curves, patterns, controls and options stay as they were; the node, pipe and coordinate sections are written from the map.",
      ),
      msg("Diğer biçimlere yalnız ağın geometrisi ve öznitelikleri taşınır.", "Other formats get only the network's geometry and attributes."),
    ],
  },
  geojson: {
    limits: [msg("Çizim stili okunmaz. İç içe öznitelikler yazı olarak tutulur.", "Drawing styles are not read. Nested attributes are kept as text.")],
    exports: [msg("GeoJSON her zaman WGS 84 olarak yazılır.", "GeoJSON is always written in WGS 84.")],
  },
  shp: {
    limits: [
      msg(".prj varsa koordinatlar açılırken WGS 84'e çevrilir; dosyanın kendi sistemi hatırlanmaz.", "With a .prj the coordinates are converted to WGS 84 on opening; the file's own system is not remembered."),
      msg("Çizim stili Shapefile'da bulunmaz.", "A Shapefile holds no drawing style."),
    ],
    exports: [
      msg("Dışa aktarırken koordinat sistemini kendin seç; seçmezsen WGS 84 yazılır.", "Choose the coordinate system yourself when exporting; otherwise WGS 84 is written."),
      msg("Shapefile'da alan adları 10 karakterle sınırlıdır.", "Field names in a Shapefile are limited to 10 characters."),
    ],
  },
  kml: {
    limits: [msg("Simgeler, resimler, balonlar ve ağ bağlantıları okunmaz; stilden yalnız katman rengi alınır.", "Icons, pictures, balloons and network links are not read; of the style only the layer colour is kept.")],
    exports: [msg("KML her zaman WGS 84 olarak yazılır.", "KML is always written in WGS 84.")],
  },
};
