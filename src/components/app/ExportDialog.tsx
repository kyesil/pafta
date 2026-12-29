/**
 * Export, led by where the drawing goes. The format and coordinate system follow from that and stay
 * changeable; what goes in, what stays out and what is lost stands beside the button at all times.
 */
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Droplets, FileSpreadsheet, Globe, Image as ImageIcon, Layers, PencilRuler, Printer, TriangleAlert } from "lucide-react";
import { CRS_LIST, crsName } from "@/lib/formats/crs";
import { issueText } from "@/lib/formats/inp";
import type { ExportFormatId, FormatId, InpIssue, Layer, Msg } from "@/lib/formats/types";
import { fmt, useLang, useT } from "@/lib/i18n";
import { getMap } from "@/lib/mapref";
import { layerLabel } from "@/lib/names";
import { readPref, writePref } from "@/lib/prefs";
import { checkExport, download, exportName, filesOf, LOCAL_EPSG, saveBlob } from "@/lib/project";
import { useStore } from "@/lib/store";
import Dialog from "./Dialog";

type Format = ExportFormatId | "png";
type Place = "netcad" | "epanet" | "gis" | "earth" | "excel" | "image";

const FORMATS: Record<Format, { name: string; ext: string; fixedCrs?: boolean }> = {
  dxf: { name: "DXF", ext: ".dxf" },
  inp: { name: "EPANET INP", ext: ".inp" },
  shp: { name: "Shapefile", ext: ".zip" },
  geojson: { name: "GeoJSON", ext: ".geojson", fixedCrs: true },
  kml: { name: "KML", ext: ".kml", fixedCrs: true },
  csv: { name: "CSV", ext: ".csv" },
  png: { name: "PNG", ext: ".png" },
};

const PLACES: { id: Place; formats: Format[]; icon: React.ReactNode; tr: string; en: string; noteTr: string; noteEn: string }[] = [
  { id: "netcad", formats: ["dxf"], icon: <PencilRuler size={19} />, tr: "Netcad'e geri", en: "Back to Netcad", noteTr: "AutoCAD de açar. Çizim, katman ve yazılar gider; öznitelikler gitmez.", noteEn: "AutoCAD opens it too. Drawing, layers and texts go; attributes do not." },
  { id: "epanet", formats: ["inp"], icon: <Droplets size={19} />, tr: "EPANET / WaterGEMS'te aç", en: "Open in EPANET / WaterGEMS", noteTr: "Hidrolik ağ: düğümler, borular, çaplar.", noteEn: "The hydraulic network: nodes, pipes, diameters." },
  { id: "gis", formats: ["shp", "geojson"], icon: <Layers size={19} />, tr: "QGIS / ArcGIS'te aç", en: "Open in QGIS / ArcGIS", noteTr: "Öznitelikler korunur.", noteEn: "Attributes are kept." },
  { id: "earth", formats: ["kml"], icon: <Globe size={19} />, tr: "Google Earth'te göster", en: "Show in Google Earth", noteTr: "Bakmak ve göstermek için.", noteEn: "To look at and to show around." },
  { id: "excel", formats: ["csv"], icon: <FileSpreadsheet size={19} />, tr: "Excel'de tablo", en: "A table in Excel", noteTr: "Bir katmanın öznitelikleri, satır satır.", noteEn: "The attributes of one layer, row by row." },
  { id: "image", formats: ["png"], icon: <ImageIcon size={19} />, tr: "Harita görüntüsü", en: "A picture of the map", noteTr: "Ekranda şu an görünen alan.", noteEn: "The area on screen now." },
];
const placeOf = (f: Format) => PLACES.find((p) => p.formats.includes(f))!;

/** Where files of each kind went last time; an INP goes back to EPANET unless told otherwise. */
const PREF = "exportTo";
function firstFormat(source: FormatId | undefined): Format | null {
  const last = readPref<Record<string, Format>>(PREF, {})[source ?? "drawn"];
  return last && FORMATS[last] ? last : source === "inp" ? "inp" : null;
}

/** The choices made before leaving the dialog to look at an issue on the map; used once, on the way back. */
let paused: { format: Format | null; picked: Set<string>; single: string | null; epsg: number; name: string | null } | null = null;

const ISSUES: { kind: InpIssue["kind"]; tr: string; en: string }[] = [
  { kind: "loop", tr: "Yazılmayan hatlar", en: "Links left out" },
  { kind: "created", tr: "Boşta kalan uca eklenen kavşaklar", en: "Junctions added at free ends" },
  { kind: "relinked", tr: "Başka düğüme bağlanan uçlar", en: "Ends linked to another node" },
  { kind: "overlap", tr: "Aynı yerde duran ama bağlı olmayan düğümler", en: "Nodes in one place that are not connected" },
];
const ISSUES_SHOWN = 200;

const IMAGE_LOSS: Msg[] = [
  { tr: "Resimde katman, öznitelik ve koordinat yoktur; geri açılıp düzenlenemez.", en: "A picture holds no layers, attributes or coordinates; it cannot be opened again for editing." },
  { tr: "Ölçek çubuğu, lejant ve başlık resme girmez. Onlar için Yazdır'ı kullan.", en: "The scale bar, legend and title are not in the picture. Use Print for those." },
];

const features = (ls: Layer[]) => ls.reduce((n, l) => n + l.features.length, 0);

export default function ExportDialog() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const layers = useStore((s) => s.layers);
  const files = useStore((s) => s.files);
  const active = useStore((s) => s.activeLayerId);
  const close = () => useStore.getState().setDialog(null);
  const [start] = useState(() => {
    const p = paused;
    paused = null;
    // Another project may have been opened in between.
    return p && layers.some((l) => p.picked.has(l.id)) ? p : null;
  });
  const [picked, setPicked] = useState<Set<string>>(() => new Set(start?.picked ?? layers.filter((l) => l.visible).map((l) => l.id)));
  // A CSV holds one layer: the active one, unless another is chosen.
  const [single, setSingle] = useState<string | null>(start?.single ?? null);
  const source = filesOf(layers, files)[0];
  const [format, setFormat] = useState<Format | null>(() => start?.format ?? firstFormat(source?.format));
  const place = format && placeOf(format);
  const def = format && FORMATS[format];

  const chosen = useMemo(() => {
    if (format === "png") return layers.filter((l) => l.visible);
    if (format !== "csv") return layers.filter((l) => picked.has(l.id));
    const one = layers.find((l) => l.id === (single ?? active) && l.features.length) ?? layers.find((l) => l.features.length);
    return one ? [one] : [];
  }, [layers, picked, single, active, format]);
  const inside = filesOf(chosen, files);
  const firstFile = inside[0] ?? source;
  const [ownEpsg, setEpsg] = useState<number | null>(start?.epsg ?? null);
  const epsg = ownEpsg ?? firstFile?.epsg ?? 4326;
  // Until it is typed, the name follows the files the picked layers come from.
  const [typed, setTyped] = useState<string | null>(start?.name ?? null);
  const name = typed ?? (format === "csv" && chosen[0] ? layerLabel(chosen[0]) : exportName(inside));

  const req = useMemo(
    () => (format && format !== "png" ? { format, layerIds: chosen.map((l) => l.id), epsg: FORMATS[format].fixedCrs ? 4326 : epsg, fileName: name || "pafta" } : null),
    [format, chosen, epsg, name],
  );
  // An INP is built in full to be checked; the choices stay quick while that runs.
  const late = useDeferredValue(req);
  const check = useMemo(() => (late?.layerIds.length ? checkExport(late) : { warnings: [], issues: [] }), [late]);
  const warnings = format === "png" ? IMAGE_LOSS : check.warnings;
  const issues = format === "inp" ? check.issues : [];

  const hidden = layers.filter((l) => !l.visible && !chosen.includes(l));
  const dropped = layers.filter((l) => l.visible && !chosen.includes(l));

  const checkBox = useRef<HTMLDivElement>(null);
  const show = (i: InpIssue) => {
    const s = useStore.getState();
    paused = { format, picked, single, epsg, name: typed };
    close();
    s.patchLayer(i.layerId, { visible: true });
    s.setTool("select");
    s.select([{ layerId: i.layerId, featId: i.featId }]);
    const d = 0.0004;
    s.requestFit([i.at[0] - d, i.at[1] - d, i.at[0] + d, i.at[1] + d]);
    s.toast(t(issueText(i).tr, issueText(i).en), "info", { label: t("Dışa aktarmaya dön", "Back to export"), run: () => useStore.getState().setDialog("export") });
  };

  const save = () => {
    if (!format) return;
    // A picture or a table is taken on the side; it does not change where the drawing usually goes.
    if (format !== "png" && format !== "csv") writePref(PREF, { ...readPref<Record<string, Format>>(PREF, {}), [source?.format ?? "drawn"]: format });
    if (format !== "png") {
      if (req && download(req)) close();
      return;
    }
    const map = getMap();
    if (!map) return;
    // The drawing buffer is only readable right after a frame has been painted.
    map.once("render", () =>
      map.getCanvas().toBlob((b) => {
        const s = useStore.getState();
        if (!b) return s.toast(t("Harita görüntüsü alınamadı.", "The picture of the map could not be taken."), "error");
        saveBlob(b, `${name || "pafta"}.png`);
        s.toast(t(`${name || "pafta"}.png indirildi`, `${name || "pafta"}.png downloaded`), "ok");
        close();
      }),
    );
    map.triggerRepaint();
  };

  const field = "min-h-10 w-full rounded-lg border border-line bg-paper px-2.5 text-[13.5px]";
  return (
    <Dialog title={t("Dışa aktar", "Export")} onClose={close} large>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="thin-scroll min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <fieldset>
            <legend className="mb-2 text-[14px] font-semibold">{t("Nereye gidecek?", "Where is it going?")}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {PLACES.map((p) => {
                const on = place?.id === p.id;
                return (
                  <label key={p.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-water ${on ? "border-blueprint bg-water/[0.08] ring-1 ring-blueprint" : "border-line hover:bg-paper"}`}>
                    <input type="radio" name="place" checked={on} onChange={() => setFormat(p.formats[0])} className="sr-only" data-autofocus={on || (!place && p.id === "netcad") ? "" : undefined} />
                    <span className={`mt-0.5 shrink-0 ${on ? "text-blueprint" : "text-mute"}`}>{p.icon}</span>
                    <span className="min-w-0">
                      <span className="block text-[14px] font-semibold leading-snug">
                        {t(p.tr, p.en)} <span className="whitespace-nowrap text-[12.5px] font-normal text-mute">{p.formats.map((f) => FORMATS[f].name).join(" / ")}</span>
                      </span>
                      <span className="block text-[12.5px] leading-snug text-mute">{t(p.noteTr, p.noteEn)}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            {source?.format === "ncz" && (
              <p className="mt-2 text-[12.5px] leading-snug text-mute">
                {t("NCZ yazılamıyor: Netcad bu biçimi yayımlamıyor. Netcad'e dönüş yolu DXF'tir.", "NCZ cannot be written: Netcad does not publish the format. The way back into Netcad is DXF.")}
              </p>
            )}
          </fieldset>

          {format && def && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-semibold">{t("Biçim", "Format")}</span>
                  <select value={format} onChange={(e) => setFormat(e.target.value as Format)} className={field}>
                    {(Object.keys(FORMATS) as Format[]).map((f) => (
                      <option key={f} value={f}>
                        {FORMATS[f].name} ({FORMATS[f].ext})
                      </option>
                    ))}
                  </select>
                </label>
                {format !== "png" && (
                  <label className="block">
                    <span className="mb-1.5 block text-[13px] font-semibold">{t("Koordinat sistemi", "Coordinate system")}</span>
                    <select disabled={def.fixedCrs} value={def.fixedCrs ? 4326 : epsg} onChange={(e) => setEpsg(Number(e.target.value))} className={`${field} disabled:opacity-70`}>
                      {firstFile && !CRS_LIST.some((c) => c.epsg === firstFile.epsg) && firstFile.epsg !== LOCAL_EPSG && <option value={firstFile.epsg}>{crsName(firstFile.epsg, lang)}</option>}
                      {CRS_LIST.map((c) => (
                        <option key={c.epsg} value={c.epsg}>
                          {crsName(c.epsg, lang)} · EPSG:{c.epsg}
                        </option>
                      ))}
                      {Object.values(files).some((f) => f.epsg === LOCAL_EPSG) && <option value={LOCAL_EPSG}>{t("Dosyanın kendi birimleri (koordinat sistemi yok)", "The file's own units (no coordinate system)")}</option>}
                    </select>
                    {def.fixedCrs && <span className="mt-1 block text-[12px] text-mute">{t(`${def.name} her zaman WGS 84 ile yazılır.`, `${def.name} is always written in WGS 84.`)}</span>}
                  </label>
                )}
                <label className={`block ${format === "png" ? "" : "sm:col-span-2"}`}>
                  <span className="mb-1.5 block text-[13px] font-semibold">{t("Dosya adı", "File name")}</span>
                  <span className={`${field} flex items-center focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-water`}>
                    <input value={name} onChange={(e) => setTyped(e.target.value)} className="min-w-0 flex-1 bg-transparent outline-none" />
                    <span className="text-mute">{def.ext}</span>
                  </span>
                </label>
              </div>

              {format !== "png" && (
                <fieldset>
                  <legend className="mb-2 flex w-full items-center justify-between text-[13px] font-semibold">
                    <span>{format === "csv" ? t("Hangi katman?", "Which layer?") : t("Katmanlar", "Layers")}</span>
                    {format !== "csv" && (
                      <span className="flex gap-1 text-[12.5px] font-medium text-water">
                        <button type="button" className="min-h-8 rounded px-2 hover:bg-paper" onClick={() => setPicked(new Set(layers.map((l) => l.id)))}>
                          {t("Hepsi", "All")}
                        </button>
                        <button type="button" className="min-h-8 rounded px-2 hover:bg-paper" onClick={() => setPicked(new Set(layers.filter((l) => l.visible).map((l) => l.id)))}>
                          {t("Görünenler", "Visible ones")}
                        </button>
                        <button type="button" className="min-h-8 rounded px-2 hover:bg-paper" onClick={() => setPicked(new Set())}>
                          {t("Hiçbiri", "None")}
                        </button>
                      </span>
                    )}
                  </legend>
                  <div className="thin-scroll max-h-52 overflow-y-auto rounded-xl border border-line">
                    {layers.map((l) => (
                      <label key={l.id} className="flex min-h-9 cursor-pointer items-center gap-2.5 border-b border-line/60 px-3 text-[13px] last:border-0 hover:bg-paper pointer-coarse:min-h-10">
                        <input
                          type={format === "csv" ? "radio" : "checkbox"}
                          name="layer"
                          className="h-4 w-4 accent-action"
                          checked={chosen.includes(l)}
                          disabled={format === "csv" && !l.features.length}
                          onChange={(e) => {
                            if (format === "csv") return setSingle(l.id);
                            const n = new Set(picked);
                            if (e.target.checked) n.add(l.id);
                            else n.delete(l.id);
                            setPicked(n);
                          }}
                        />
                        <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: l.color }} />
                        <span className="min-w-0 flex-1 break-words py-1">{layerLabel(l)}</span>
                        {!l.visible && <span className="text-[12px] text-mute">{t("gizli", "hidden")}</span>}
                        <span className="text-[12px] tabular-nums text-mute">{fmt(l.features.length)}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              {issues.length > 0 && (
                <div ref={checkBox} className="scroll-mt-4 rounded-xl border border-line px-3.5 py-3 text-[12.5px] leading-snug">
                  <p className="text-[13px] font-semibold">{t("Bağlantı denetimi", "Connection check")}</p>
                  <p className="mb-2 mt-0.5 text-mute">
                    {t(
                      "Bağlantılar haritada göründüğü gibi yazılır. Aşağıdakiler kaynak dosyadakinden farklı ya da eksik; indirmeden önce bak.",
                      "Connections are written as they look on the map. These differ from the source file or are incomplete; check them before you download.",
                    )}
                  </p>
                  {ISSUES.map(({ kind, tr, en }) => {
                    const mine = issues.filter((i) => i.kind === kind);
                    if (!mine.length) return null;
                    return (
                      <details key={kind} open={mine.length <= 8} className="border-t border-line/70 py-1.5">
                        <summary className="cursor-pointer py-1 font-semibold">
                          {t(tr, en)} ({fmt(mine.length)})
                        </summary>
                        <ul className="mt-1 space-y-1">
                          {mine.slice(0, ISSUES_SHOWN).map((i, n) => (
                            <li key={n} className="flex items-start justify-between gap-3">
                              <span>{t(issueText(i).tr, issueText(i).en)}</span>
                              <button type="button" onClick={() => show(i)} className="min-h-8 shrink-0 rounded-md border border-line px-2.5 font-medium hover:bg-paper" aria-label={`${t("Haritada göster", "Show on the map")}: ${i.id}`}>
                                {t("Göster", "Show")}
                              </button>
                            </li>
                          ))}
                        </ul>
                        {mine.length > ISSUES_SHOWN && <p className="mt-1 text-mute">{t(`ve ${mine.length - ISSUES_SHOWN} tane daha`, `and ${mine.length - ISSUES_SHOWN} more`)}</p>}
                      </details>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* The title block of the export: ruled cells, and the button that never scrolls away. */}
        <aside className="flex max-h-[46%] shrink-0 flex-col border-line bg-paper text-[13px] leading-snug max-md:border-t md:max-h-none md:w-[320px] md:border-l">
          {!format ? (
            <p className="flex-1 px-4 py-4 text-mute">{t("Önce çizimin nereye gideceğini seç. Neyin gideceği ve neyin kaybolacağı burada yazacak.", "First choose where the drawing is going. What goes in and what is lost will be listed here.")}</p>
          ) : (
            <div className="thin-scroll min-h-0 flex-1 overflow-y-auto" aria-live="polite">
              <Cell title={t("Dosyaya giren", "What goes in")}>
                {format === "png" ? (
                  <p>{t(`Haritanın görünen alanı, ${fmt(chosen.length)} görünür katmanla.`, `The part of the map on screen, with ${fmt(chosen.length)} visible layers.`)}</p>
                ) : (
                  <p className="text-[15px] font-semibold tabular-nums">
                    {t(`${fmt(chosen.length)} katman · ${fmt(features(chosen))} nesne`, `${fmt(chosen.length)} layer${chosen.length === 1 ? "" : "s"} · ${fmt(features(chosen))} features`)}
                  </p>
                )}
              </Cell>
              <Cell title={t("Dışarıda kalan", "What stays out")}>
                {format === "csv" ? (
                  <p>{layers.length > 1 ? t(`Öbür ${fmt(layers.length - 1)} katman: CSV tek katman taşır.`, `The other ${fmt(layers.length - 1)} layers: a CSV holds one.`) : t("Hiçbir şey.", "Nothing.")}</p>
                ) : hidden.length + dropped.length === 0 ? (
                  <p>{t("Hiçbir şey.", "Nothing.")}</p>
                ) : (
                  <>
                    {hidden.length > 0 && (
                      <p className="tabular-nums">
                        {t(`${fmt(hidden.length)} katman haritada gizli olduğu için (${fmt(features(hidden))} nesne).`, `${fmt(hidden.length)} layer${hidden.length === 1 ? "" : "s"} hidden on the map (${fmt(features(hidden))} features).`)}
                      </p>
                    )}
                    {hidden.length > 0 && format !== "png" && (
                      <button onClick={() => setPicked(new Set([...picked, ...hidden.map((l) => l.id)]))} className="my-1.5 min-h-9 rounded-lg border border-line bg-sheet px-3 font-semibold hover:bg-paper">
                        {t("Gizlileri de kat", "Include the hidden ones")}
                      </button>
                    )}
                    {dropped.length > 0 && <p className="tabular-nums">{t(`${fmt(dropped.length)} katmanın işaretini kaldırdın (${fmt(features(dropped))} nesne).`, `${fmt(dropped.length)} layer${dropped.length === 1 ? "" : "s"} you unticked (${fmt(features(dropped))} features).`)}</p>}
                  </>
                )}
              </Cell>
              {warnings.length > 0 && (
                <Cell title={t("Bilmen gerekenler", "Good to know")}>
                  <ul className={`space-y-1.5 ${late !== req ? "opacity-60" : ""}`}>
                    {warnings.map((w) => (
                      <li key={w.tr} className="flex gap-2">
                        <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-caution-ink" />
                        <span className="min-w-0 break-words">{t(w.tr, w.en)}</span>
                      </li>
                    ))}
                  </ul>
                </Cell>
              )}
            </div>
          )}
          <div className="space-y-2 border-t border-line p-3">
            {issues.length > 0 && (
              <button onClick={() => checkBox.current?.scrollIntoView({ block: "start" })} className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-caution-line bg-caution px-3 font-semibold text-caution-ink">
                <TriangleAlert size={15} /> {t(`${fmt(issues.length)} bağlantıya bak`, `Connections to check: ${fmt(issues.length)}`)}
              </button>
            )}
            {format === "png" && (
              <button onClick={() => useStore.getState().setDialog("print")} className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-sheet px-3 font-semibold hover:bg-paper">
                <Printer size={15} /> {t("Antetli yazdır", "Print with a title block")}
              </button>
            )}
            <button disabled={!format || !chosen.length} onClick={save} className="min-h-11 w-full rounded-lg bg-action px-5 text-[14.5px] font-semibold text-white hover:bg-action-hover disabled:opacity-40">
              {def ? t(`${def.name} indir`, `Download ${def.name}`) : t("İndir", "Download")}
            </button>
            {format && !chosen.length && <p className="text-center text-[12.5px] text-mute">{t("En az bir katman seç.", "Pick at least one layer.")}</p>}
          </div>
        </aside>
      </div>
    </Dialog>
  );
}

function Cell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3 last:border-0">
      <h3 className="mb-1 text-[12.5px] font-semibold text-mute">{title}</h3>
      {children}
    </section>
  );
}
