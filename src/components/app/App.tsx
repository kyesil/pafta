/** The application shell: map, tool bar, panels, dialogs, drag-and-drop and keyboard shortcuts. */
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Map as MapIcon, X } from "lucide-react";
import { ACCEPT } from "@/lib/formats";
import { initLang, useT } from "@/lib/i18n";
import { setInsets } from "@/lib/mapref";
import { openFiles, requestOpen, startApp } from "@/lib/project";
import { useStore, type Tool } from "@/lib/store";
import { COMPACT_DEFAULT, GAP, layoutOf, PANEL_DEFAULT, PANEL_MAX, PANEL_MIN, setChoice, TABLE_DEFAULT, TABLE_MIN, useUi } from "@/lib/ui";
import TopBar from "./TopBar";
import LayerPanel, { LayerRail } from "./LayerPanel";
import Inspector, { InspectorRail } from "./Inspector";
import AttributeTable from "./AttributeTable";
import EmptyState from "./EmptyState";
import CrsCard from "./CrsCard";
import { AboutDialog, ShortcutsDialog } from "./Dialogs";
import ExportDialog from "./ExportDialog";
import OpenDialog from "./OpenDialog";
import ReportDialog from "./ReportDialog";
import SearchPanel from "./SearchPanel";
import DrawStrip from "./DrawStrip";
import SaveNotice from "./SaveNotice";
import { ResizeHandle, Tips } from "./parts";

const MapView = lazy(() => import("./MapView"));
const PrintDialog = lazy(() => import("./PrintDialog"));

export default function App() {
  const t = useT();
  const fileInput = useRef<HTMLInputElement>(null);
  /** "Add a file" adds; "Open" asks when a project is open. */
  const adding = useRef(false);
  const [dragOver, setDragOver] = useState(false);
  const some = useStore((s) => s.layers.length > 0);
  const restored = useStore((s) => s.restored);
  const panel = useStore((s) => s.panel);
  const dialog = useStore((s) => s.dialog);
  const busy = useStore((s) => s.busy);
  const selected = useStore((s) => s.selection.length > 0);
  const ui = useUi();
  const st = useStore.getState;
  const chooseFiles = (add: boolean) => {
    adding.current = add;
    fileInput.current?.click();
  };

  useEffect(() => {
    initLang();
    void startApp();
    const onSize = () => useUi.setState({ vw: window.innerWidth, vh: window.innerHeight });
    window.addEventListener("resize", onSize);
    return () => window.removeEventListener("resize", onSize);
  }, []);

  // On a narrow screen a new selection brings its panel forward.
  useEffect(() => {
    if (selected) useUi.setState({ front: "inspector" });
  }, [selected]);

  const lay = layoutOf(ui, { layers: some, selection: some && selected }, panel);
  const { left, right, bottom } = lay;
  useLayoutEffect(() => setInsets({ top: ui.bar, right, bottom, left }), [ui.bar, right, bottom, left]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !st().dialog && st().layers.length) {
        // Also from inside a field: the browser's own find and print see only what is on screen.
        const k = e.key.toLowerCase();
        if (k === "f") {
          e.preventDefault();
          return useUi.setState({ searchOpen: true });
        }
        if (k === "p") {
          e.preventDefault();
          return st().setDialog("print");
        }
      }
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (st().dialog) {
        // The keys belong to the dialog; only the browser's own open and save stay blocked.
        if (mod && (k === "o" || k === "s" || k === "f" || k === "p")) e.preventDefault();
      } else if (mod && k === "z" && !e.shiftKey) {
        e.preventDefault();
        st().undo();
      } else if (mod && (k === "y" || (k === "z" && e.shiftKey))) {
        e.preventDefault();
        st().redo();
      } else if (mod && k === "o") {
        e.preventDefault();
        adding.current = false;
        fileInput.current?.click();
      } else if (mod && k === "s") {
        e.preventDefault();
        if (st().layers.length) st().setDialog("export");
      } else if (!mod && !e.altKey) {
        const tools: Record<string, Tool> = { v: "select", p: "point", l: "line", a: "polygon", m: "measure" };
        if (tools[k]) st().setTool(tools[k]);
        else if (k === "s") st().toggleSnap();
        else if (k === "t") st().togglePanel("table");
        else if (k === "?") st().setDialog("shortcuts");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [st]);

  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      setDragOver(true);
    };
    const onLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) void requestOpen(files);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const empty = restored && !some;

  return (
    <div
      className="fixed inset-0 select-none overflow-hidden bg-ozalit text-ink"
      style={{ "--bar": `${ui.bar}px`, "--map-left": `${left}px`, "--map-right": `${right}px`, "--map-bottom": `${bottom}px` } as React.CSSProperties}
    >
      <Suspense fallback={null}>
        <MapView />
      </Suspense>

      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void (adding.current ? openFiles(files, "add") : requestOpen(files));
        }}
      />

      <TopBar onOpen={() => chooseFiles(false)} />

      {some && (
        <>
          <aside aria-label={t("Katmanlar", "Layers")} className="absolute left-3 z-10 flex" style={{ top: ui.bar, ...(lay.leftOpen ? { bottom: bottom + GAP, width: lay.panelWidth } : { maxHeight: ui.vh - ui.bar - bottom - GAP }) }}>
            {lay.leftOpen ? (
              <>
                <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-sheet shadow-lg ring-1 ring-ink/10">
                  <LayerPanel onOpen={() => chooseFiles(true)} />
                </div>
                <ResizeHandle
                  axis="x"
                  value={lay.panelWidth}
                  min={PANEL_MIN}
                  max={Math.min(PANEL_MAX, ui.vw - 2 * GAP)}
                  onChange={(n) => setChoice("panelWidth", n)}
                  onReset={() => setChoice("panelWidth", PANEL_DEFAULT)}
                  label={t("Panelin genişliği", "Width of the panel")}
                  className="-right-1.5"
                />
              </>
            ) : (
              <LayerRail
                onExpand={() => {
                  useUi.setState({ front: "layers" });
                  st().togglePanel("layers", true);
                }}
              />
            )}
          </aside>
          {selected && (
            <aside aria-label={t("Seçilen nesne", "Selected feature")} className={`absolute right-3 z-10 flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl bg-sheet shadow-lg ring-1 ring-ink/10 ${lay.rightOpen ? "w-[320px]" : ""}`} style={{ top: ui.bar, maxHeight: ui.vh - ui.bar - bottom - GAP }}>
              {lay.rightOpen ? (
                <Inspector />
              ) : (
                <InspectorRail
                  onExpand={() => {
                    useUi.setState({ front: "inspector" });
                    st().togglePanel("inspector", true);
                  }}
                />
              )}
            </aside>
          )}
          {panel.table && (
            <section aria-label={t("Öznitelik tablosu", "Attribute table")} className="absolute inset-x-3 bottom-3 z-10 flex flex-col" style={{ height: lay.tableHeight }}>
              <ResizeHandle
                axis="y"
                value={lay.tableHeight}
                min={TABLE_MIN}
                max={Math.round(ui.vh * 0.6)}
                onChange={(n) => setChoice(ui.compact ? "compactHeight" : "tableHeight", n)}
                onReset={() => (ui.compact ? setChoice("compactHeight", COMPACT_DEFAULT) : setChoice("tableHeight", TABLE_DEFAULT))}
                label={t("Tablonun yüksekliği", "Height of the table")}
                className="-top-1.5"
              />
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl bg-sheet shadow-lg ring-1 ring-ink/10">
                <AttributeTable />
              </div>
            </section>
          )}
        </>
      )}

      {/* What belongs to the visible part of the map, one under the other. */}
      <div className="map-inset pointer-events-none z-30 flex flex-col items-center gap-2" style={{ top: ui.bar }}>
        <SaveNotice />
        {some && <DrawStrip />}
        {some && <CrsCard />}
      </div>
      {ui.searchOpen && some && !dialog && <SearchPanel />}
      {empty && <EmptyState onOpen={() => chooseFiles(false)} />}

      {/* Drop target */}
      {dragOver && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-ozalit-deep/80 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-signal px-12 py-10 text-center text-chalk">
            <MapIcon className="mx-auto mb-3 text-signal" size={40} />
            <p className="display text-3xl font-bold">{t("Bırak, açılsın", "Drop to open")}</p>
            <p className="mt-2 text-chalk/75">NCZ · INP · GeoJSON · Shapefile (zip) · KML / KMZ</p>
          </div>
        </div>
      )}

      {busy && (
        <div className="absolute left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-xl bg-note px-6 py-4 text-chalk shadow-xl" role="status">
          <span className="mr-3 inline-block h-3 w-3 animate-pulse rounded-full bg-signal align-middle" />
          {busy}
        </div>
      )}

      <Toasts />
      {dialog === "export" && <ExportDialog />}
      {dialog === "print" && (
        <Suspense fallback={null}>
          <PrintDialog />
        </Suspense>
      )}
      {dialog === "about" && <AboutDialog />}
      {dialog === "shortcuts" && <ShortcutsDialog />}
      {dialog === "open" && <OpenDialog />}
      {dialog === "report" && <ReportDialog />}
      <Tips />
    </div>
  );
}

function Toasts() {
  // The results of a search are worth more than a message lying over them.
  const searching = useUi((s) => s.searchOpen);
  const t = useT();
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  const tone = { info: "bg-note text-chalk", ok: "bg-note text-chalk", warn: "border border-caution-line bg-caution text-ink", error: "bg-alert text-white" } as const;
  return (
    <div className={`map-inset pointer-events-none mx-auto flex max-w-[520px] flex-col gap-2 max-sm:!left-3 max-sm:!right-3 ${searching ? "z-30" : "z-50"}`} style={{ bottom: "calc(var(--map-bottom) + 52px)" }} aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`pointer-events-auto flex items-start gap-3 rounded-xl px-4 py-3 text-[13.5px] shadow-xl ${tone[x.tone]}`}>
          {x.tone === "ok" && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-leaf" />}
          <p className="flex-1 leading-snug">{x.text}</p>
          {x.actions.length > 0 && (
            <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:gap-3">
              {x.actions.map((a) => (
                <button
                  key={a.label}
                  className="font-semibold underline underline-offset-2"
                  onClick={() => {
                    dismiss(x.id);
                    a.run();
                  }}
                >
                  {a.label}
                </button>
              ))}
            </span>
          )}
          <button className="-m-2 shrink-0 p-2.5 opacity-70 hover:opacity-100" onClick={() => dismiss(x.id)} aria-label={t("Kapat", "Close")}>
            <X size={15} />
          </button>
        </div>
      ))}
    </div>
  );
}
