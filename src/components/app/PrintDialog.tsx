/** A printable sheet of the current view: the map in a frame, and beside it a legend and a title block. */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Printer, RotateCcw } from "lucide-react";
import { crsName } from "@/lib/formats/crs";
import type { Layer } from "@/lib/formats/types";
import { baseName } from "@/lib/formats/util";
import { fmt, useLang, useT } from "@/lib/i18n";
import { layerLabel } from "@/lib/names";
import { filesOf, LOCAL_EPSG } from "@/lib/project";
import { scaleLength, shootMap, viewBounds, type Shot } from "@/lib/printmap";
import { useStore, type Basemap } from "@/lib/store";
import { layerStyle } from "@/lib/style";
import { Mark } from "@/components/Logo";
import Dialog from "./Dialog";
import { Caution } from "./parts";

/** Millimetres. `side` is the column with the legend and the title block. */
const PAPERS = {
  A4: { w: 297, h: 210, side: 62, rows: 27 },
  A3: { w: 420, h: 297, side: 78, rows: 49 },
} as const;
type Paper = keyof typeof PAPERS;
const EDGE = 8;
const BETWEEN = 2;
const PX_PER_MM = 96 / 25.4;

export default function PrintDialog() {
  const t = useT();
  const layers = useStore((s) => s.layers);
  const files = useStore((s) => s.files);
  const basemap = useStore((s) => s.basemap);
  const [paper, setPaper] = useState<Paper>("A4");
  // Dark grounds eat toner and bury thin lines: those start on white paper.
  const [white, setWhite] = useState(basemap === "dark" || basemap === "blueprint");
  const shown = useMemo(() => layers.filter((l) => l.visible && l.features.length), [layers]);
  const inside = filesOf(shown, files);
  const [title, setTitle] = useState(() => (inside[0] ? baseName(inside[0].name) : ""));
  const [shot, setShot] = useState<Shot | "failed" | null>(null);
  const [again, setAgain] = useState(0);
  const [bounds] = useState(viewBounds);
  const close = () => useStore.getState().setDialog(null);

  const size = PAPERS[paper];
  useEffect(() => {
    if (!bounds) return setShot("failed");
    const stop = new AbortController();
    let url: string | null = null;
    setShot(null);
    shootMap({ width: size.w - 2 * EDGE - size.side - BETWEEN, height: size.h - 2 * EDGE, bounds, layers: shown, basemap: white ? "paper" : basemap, signal: stop.signal }).then(
      (s) => {
        url = s.url;
        if (stop.signal.aborted) URL.revokeObjectURL(s.url);
        else setShot(s);
      },
      () => !stop.signal.aborted && setShot("failed"),
    );
    return () => {
      stop.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [size, white, basemap, shown, bounds, again]);

  const ready = shot && shot !== "failed" ? shot : null;
  const sheet = <Sheet paper={paper} title={title} shot={ready} layers={shown} basemap={white ? null : basemap} />;

  const print = () => {
    // The browser offers the page's title as the name of a PDF.
    const was = document.title;
    document.title = title.trim() || "Pafta";
    window.addEventListener("afterprint", () => (document.title = was), { once: true });
    window.print();
  };

  const choice = (on: boolean) => `min-h-10 flex-1 rounded-lg border px-2 text-[13.5px] font-medium ${on ? "border-blueprint bg-water/[0.08] ring-1 ring-blueprint" : "border-line hover:bg-paper"}`;
  return (
    <Dialog title={t("Yazdır", "Print")} onClose={close} large>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
        <div className="min-w-0 flex-1 bg-paper p-4 md:overflow-y-auto">
          <Preview paper={paper}>{sheet}</Preview>
          <p role="status" className="mt-2.5 text-[12.5px] leading-snug text-mute">
            {shot === "failed" ? "" : ready ? t("Ekrandaki harita görünümü kâğıda sığdırıldı. Başka bir yer için pencereyi kapatıp haritayı kaydır.", "The map view on screen, fitted to the sheet. For another area close this and move the map.") : t("Harita baskı için çiziliyor…", "Drawing the map for print…")}
          </p>
          {shot === "failed" && (
            <Caution title={t("Harita çizilemedi", "The map could not be drawn")} className="mt-2.5">
              <button onClick={() => setAgain(again + 1)} className="mt-1 flex min-h-9 items-center gap-1.5 rounded-lg border border-caution-line px-3 font-semibold hover:bg-sheet">
                <RotateCcw size={14} /> {t("Yeniden dene", "Try again")}
              </button>
            </Caution>
          )}
          {ready?.bare && <Caution className="mt-2.5">{t("Altlık harita yüklenemedi; yalnız çizim basılacak.", "The basemap could not be loaded; only the drawing will be printed.")}</Caution>}
        </div>
        <div className="flex shrink-0 flex-col border-line max-md:border-t md:w-[280px] md:border-l">
          <div className="flex-1 space-y-4 px-4 py-4">
            <label className="block">
              <span className="mb-1.5 block text-[13px] font-semibold">{t("Başlık", "Title")}</span>
              <input data-autofocus value={title} maxLength={90} onChange={(e) => setTitle(e.target.value)} className="min-h-10 w-full rounded-lg border border-line bg-paper px-2.5 text-[13.5px]" />
            </label>
            <div role="group" aria-label={t("Kâğıt", "Paper")}>
              <p className="mb-1.5 text-[13px] font-semibold">{t("Kâğıt (yatay)", "Paper (landscape)")}</p>
              <div className="flex gap-2">
                {(Object.keys(PAPERS) as Paper[]).map((p) => (
                  <button key={p} aria-pressed={paper === p} onClick={() => setPaper(p)} className={choice(paper === p)}>
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <div role="group" aria-label={t("Zemin", "Ground")}>
              <p className="mb-1.5 text-[13px] font-semibold">{t("Zemin", "Ground")}</p>
              <div className="flex gap-2">
                <button aria-pressed={white} onClick={() => setWhite(true)} className={choice(white)}>
                  {t("Beyaz kâğıt", "White paper")}
                </button>
                <button aria-pressed={!white} onClick={() => setWhite(false)} className={choice(!white)}>
                  {t("Ekrandaki", "As on screen")}
                </button>
              </div>
            </div>
            {!shown.length && <Caution>{t("Görünür katman yok; lejant boş kalır.", "No layer is visible; the legend stays empty.")}</Caution>}
            <p className="text-[12.5px] leading-snug text-mute">{t("Tarayıcının penceresinde kâğıt boyunu aynı seç. “PDF olarak kaydet” de oradadır.", "Choose the same paper size in the browser's window. “Save as PDF” is there too.")}</p>
          </div>
          <div className="border-t border-line p-3">
            <button disabled={!ready} onClick={print} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-action px-5 text-[14.5px] font-semibold text-white hover:bg-action-hover disabled:opacity-40">
              <Printer size={17} /> {ready || shot === "failed" ? t("Yazdır", "Print") : t("Hazırlanıyor…", "Preparing…")}
            </button>
          </div>
        </div>
      </div>
      {createPortal(
        <div className="print-sheet">
          <style>{`@page { size: ${paper} landscape; margin: 0; }`}</style>
          {sheet}
        </div>,
        document.body,
      )}
    </Dialog>
  );
}

/** The sheet at its true size in millimetres, shrunk to the width there is. */
function Preview({ paper, children }: { paper: Paper; children: React.ReactNode }) {
  const { w, h } = PAPERS[paper];
  const box = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(0.5);
  useEffect(() => {
    const ro = new ResizeObserver(() => box.current && setK(box.current.clientWidth / (w * PX_PER_MM)));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, [w]);
  return (
    <div ref={box} className="overflow-hidden bg-white shadow-md ring-1 ring-ink/10" style={{ height: h * PX_PER_MM * k }}>
      <div style={{ width: `${w}mm`, transform: `scale(${k})`, transformOrigin: "0 0" }}>{children}</div>
    </div>
  );
}

const INK = "#123a6b";
const mm = (n: number) => `${n}mm`;

/** Drawn in fixed colours: paper has no dark theme. */
function Sheet({ paper, title, shot, layers, basemap }: { paper: Paper; title: string; shot: Shot | null; layers: Layer[]; basemap: Basemap | null }) {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const files = useStore((s) => s.files);
  const { w, h, side, rows } = PAPERS[paper];
  const inside = filesOf(layers, files);
  const line = `0.3mm solid ${INK}`;
  const thin = `0.15mm solid ${INK}`;

  const systems = [...new Set(inside.map((f) => f.epsg))].map((e) => (e === LOCAL_EPSG ? t("Koordinat sistemi yok", "No coordinate system") : `${crsName(e, lang)}, EPSG:${e}`));
  // A drawing without a system may have been shrunk to fit the globe; its bar counts in its own units.
  const local = inside.length > 0 && inside.every((f) => f.epsg === LOCAL_EPSG);
  const perMm = shot ? shot.metresPerMm / (local ? (inside[0].scale ?? 1) : 1) : 0;
  const bar = perMm ? scaleLength(perMm) : 0;
  const measure = (n: number) => (local ? `${fmt(n, 3)} ${t("birim", "units")}` : n >= 1000 ? `${fmt(n / 1000, 2)} km` : `${fmt(n, 2)} m`);

  const legend: { key: string; label: string; color: string; kind: Layer["kind"]; sub?: boolean }[] = [];
  for (const l of layers) {
    const items = layerStyle(l).legend;
    legend.push({ key: l.id, label: layerLabel(l), color: items.length ? "transparent" : l.color, kind: l.kind });
    for (const it of items) legend.push({ key: `${l.id}/${it.label}`, label: it.label, color: it.color, kind: l.kind, sub: true });
  }
  const cut = legend.length > rows ? legend.slice(0, rows - 1) : legend;
  const credit = !basemap || basemap === "blueprint" ? null : basemap === "satellite" ? "Esri, Maxar, Earthstar Geographics" : "OpenFreeMap © OpenMapTiles, © OpenStreetMap";

  const row = (name: string, value: React.ReactNode) => (
    <div style={{ display: "grid", gridTemplateColumns: "17mm 1fr", borderTop: thin }}>
      <span style={{ padding: "1mm 1.5mm", borderRight: thin, color: "#48617c", fontSize: "7pt" }}>{name}</span>
      <span style={{ padding: "1mm 1.5mm", overflowWrap: "anywhere" }}>{value}</span>
    </div>
  );
  const tick = (style: React.CSSProperties) => <span style={{ position: "absolute", background: INK, ...style }} />;

  return (
    <div style={{ width: mm(w), height: mm(h - 0.4), padding: mm(EDGE), boxSizing: "border-box", background: "#ffffff", color: "#0e2a3b", overflow: "hidden", position: "relative", fontFamily: "var(--font-sans)", fontSize: "8pt", lineHeight: 1.25, printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
      {/* Centring marks, as on a drawing sheet. */}
      {tick({ left: "50%", top: mm(EDGE - 4), width: "0.3mm", height: mm(4) })}
      {tick({ left: "50%", bottom: mm(EDGE - 4), width: "0.3mm", height: mm(4) })}
      {tick({ top: "50%", left: mm(EDGE - 4), height: "0.3mm", width: mm(4) })}
      {tick({ top: "50%", right: mm(EDGE - 4), height: "0.3mm", width: mm(4) })}
      <div style={{ display: "flex", gap: mm(BETWEEN), height: "100%" }}>
        <div style={{ flex: 1, minWidth: 0, border: line, position: "relative", overflow: "hidden", background: "#f3f6f8" }}>
          {shot && <img src={shot.url} alt={t("Harita", "Map")} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />}
          {credit && shot && !shot.bare && <span style={{ position: "absolute", right: 0, bottom: 0, background: "rgba(255,255,255,.85)", padding: "0.4mm 1.2mm", fontSize: "6pt" }}>{credit}</span>}
        </div>
        <div style={{ width: mm(side), border: line, display: "flex", flexDirection: "column", boxSizing: "border-box" }}>
          <div style={{ flex: 1, minHeight: 0, overflow: "hidden", padding: "2mm" }}>
            <p style={{ fontWeight: 600, fontSize: "9pt", marginBottom: "1.2mm" }}>{t("Lejant", "Legend")}</p>
            {cut.map((it) => (
              <p key={it.key} style={{ display: "flex", alignItems: "center", gap: "1.8mm", height: "4mm", paddingLeft: it.sub ? "3mm" : 0 }}>
                {it.color !== "transparent" && <Swatch kind={it.kind} color={it.color} />}
                <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{it.label}</span>
              </p>
            ))}
            {cut.length < legend.length && <p style={{ height: "4mm", color: "#48617c" }}>{t(`ve ${fmt(legend.length - cut.length)} satır daha`, `and ${fmt(legend.length - cut.length)} more`)}</p>}
          </div>
          <div style={{ borderTop: line, padding: "2mm 2mm 1.6mm" }}>
            {bar > 0 && (
              <div style={{ width: mm(bar / perMm) }}>
                <div style={{ display: "flex", height: "1.6mm", border: `0.2mm solid ${INK}` }}>
                  {[0, 1, 2, 3].map((i) => (
                    <span key={i} style={{ flex: 1, background: i % 2 ? "#ffffff" : INK }} />
                  ))}
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: "0.8mm", fontSize: "7pt", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                  <span>0</span>
                  <span>{fmt(local || bar < 1000 ? bar / 2 : bar / 2000, 3)}</span>
                  <span>{measure(bar)}</span>
                </div>
              </div>
            )}
          </div>
          <div style={{ borderTop: line }}>
            <p style={{ padding: "2mm", fontFamily: "var(--font-display)", fontWeight: 700, fontSize: paper === "A4" ? "13pt" : "16pt", lineHeight: 1.1, overflowWrap: "anywhere", minHeight: "8mm" }}>{title}</p>
            {row(t("Dosya", "File"), inside.length ? inside.map((f) => f.name).join(", ") : "—")}
            {row(t("Koordinat", "System"), systems.join("; ") || "WGS 84")}
            {row(t("Tarih", "Date"), new Date().toLocaleDateString(t("tr-TR", "en-GB"), { day: "numeric", month: "long", year: "numeric" }))}
            <div style={{ borderTop: thin, padding: "1.4mm 1.5mm", display: "flex", alignItems: "center", gap: "1.6mm", color: INK, "--color-blueprint": INK, "--color-sheet": "#ffffff" } as React.CSSProperties}>
              <span style={{ width: "5mm", height: "5mm", display: "block" }}>
                <Mark className="h-full w-full" />
              </span>
              <span style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: "9.5pt" }}>Pafta</span>
              <span style={{ marginLeft: "auto", fontSize: "7pt", color: "#48617c" }}>pafta.yesil.dev</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Swatch({ kind, color }: { kind: Layer["kind"]; color: string }) {
  return (
    <svg width="6mm" height="3mm" viewBox="0 0 24 12" style={{ flexShrink: 0 }} aria-hidden="true">
      {kind === "line" ? (
        <path d="M1 6h22" stroke={color} strokeWidth="3" />
      ) : kind === "polygon" ? (
        <rect x="2" y="1.5" width="20" height="9" fill={color} fillOpacity=".25" stroke={color} strokeWidth="1.5" />
      ) : kind === "text" ? (
        <text x="12" y="10.5" textAnchor="middle" fontSize="12" fontWeight="700" fill={color}>
          A
        </text>
      ) : (
        <circle cx="12" cy="6" r="4" fill={color} />
      )}
    </svg>
  );
}
