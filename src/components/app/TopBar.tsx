/** The bar over the map: file actions, drawing tools, and what helps to look around. */
import { useEffect, useRef, useState } from "react";
import {
  Check,
  Circle,
  CircleQuestionMark,
  Download,
  FilePlus2,
  FolderOpen,
  Hexagon,
  History,
  Info,
  Keyboard,
  Lightbulb,
  Magnet,
  Map as MapIcon,
  MousePointer2,
  PanelBottom,
  Printer,
  Redo2,
  Ruler,
  Search,
  Spline,
  Undo2,
} from "lucide-react";
import { useLang, useT } from "@/lib/i18n";
import { backToPrevious, newProject, projectLabel } from "@/lib/project";
import { useStore, type Basemap, type Tool } from "@/lib/store";
import { setChoice, useUi } from "@/lib/ui";
import { Logo } from "@/components/Logo";
import { tip } from "./parts";

const group = "pointer-events-auto flex items-center rounded-xl p-1 shadow-lg";
const sheet = "bg-sheet ring-1 ring-ink/10";

export default function TopBar({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const some = useStore((s) => s.layers.length > 0);
  const tool = useStore((s) => s.tool);
  const snap = useStore((s) => s.snap);
  const basemap = useStore((s) => s.basemap);
  const table = useStore((s) => s.panel.table);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const previous = useStore((s) => s.previous);
  const searchOpen = useUi((s) => s.searchOpen);
  const lang = useLang((s) => s.lang);
  const st = useStore.getState;
  const bar = useRef<HTMLElement>(null);

  // The panels start under the bar, whose height changes when it wraps.
  useEffect(() => {
    const ro = new ResizeObserver(() => bar.current && useUi.setState({ bar: bar.current.offsetHeight }));
    ro.observe(bar.current!);
    return () => ro.disconnect();
  }, []);

  const tools: { id: Tool; icon: React.ReactNode; short: string; label: string; key: string }[] = [
    { id: "select", icon: <MousePointer2 size={17} />, short: t("Seç / düzenle", "Select / edit"), label: t("Seç ve düzenle", "Select and edit"), key: "V" },
    { id: "point", icon: <Circle size={15} />, short: t("Nokta", "Point"), label: t("Nokta çiz", "Draw a point"), key: "P" },
    { id: "line", icon: <Spline size={17} />, short: t("Çizgi", "Line"), label: t("Çizgi çiz", "Draw a line"), key: "L" },
    { id: "polygon", icon: <Hexagon size={17} />, short: t("Alan", "Area"), label: t("Alan çiz", "Draw an area"), key: "A" },
    { id: "measure", icon: <Ruler size={17} />, short: t("Ölç", "Measure"), label: t("Uzunluk ölç", "Measure a length"), key: "M" },
  ];

  const basemaps: { id: Basemap; label: string }[] = [
    { id: "light", label: t("Açık harita", "Light map") },
    { id: "dark", label: t("Koyu harita", "Dark map") },
    { id: "satellite", label: t("Uydu", "Satellite") },
    { id: "blueprint", label: t("Altlıksız (ozalit)", "No basemap") },
  ];

  return (
    <header ref={bar} className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 p-3">
      <div className={`${group} gap-0.5 bg-ozalit-deep pr-1.5 text-chalk`}>
        <a href={lang === "tr" ? "/" : "/en/"} className="flex h-10 items-center rounded-lg px-2 hover:bg-white/10" aria-label={t("Pafta tanıtım sayfası", "Pafta home page")} {...tip(t("Tanıtım sayfası", "Home page"))}>
          <Logo className="h-6 w-auto" light />
        </a>
        <span className="mx-1 h-6 w-px bg-white/15" />
        <BarButton onClick={onOpen} {...tip(t("Dosya aç", "Open a file"), "Ctrl+O")} aria-label={t("Dosya aç", "Open a file")}>
          <FolderOpen size={17} />
          <span className="hidden lg:inline">{t("Aç", "Open")}</span>
        </BarButton>
        <BarButton disabled={!some} onClick={() => st().setDialog("export")} {...tip(t("Dışa aktar", "Export"), "Ctrl+S")} aria-label={t("Dışa aktar", "Export")}>
          <Download size={17} />
          <span className="hidden lg:inline">{t("Dışa aktar", "Export")}</span>
        </BarButton>
        <BarButton disabled={!some} onClick={() => st().setDialog("print")} {...tip(t("Yazdır", "Print"), "Ctrl+P")} aria-label={t("Yazdır", "Print")}>
          <Printer size={17} />
        </BarButton>
        <BarButton disabled={!some} onClick={() => void newProject()} {...tip(t("Yeni, boş proje (şimdiki saklanır)", "New, empty project (the current one is kept)"))} aria-label={t("Yeni, boş proje", "New, empty project")}>
          <FilePlus2 size={17} />
        </BarButton>
        {previous && (
          <BarButton
            onClick={() => void backToPrevious()}
            {...tip(`${t("Öncekine dön", "Back to the previous one")}: ${projectLabel(previous.names)}`)}
            aria-label={t("Önceki projeye dön", "Back to the previous project")}
          >
            <History size={17} />
          </BarButton>
        )}
      </div>

      <div className={`${group} ${sheet} gap-0.5 max-[960px]:order-3`} role="toolbar" aria-label={t("Çizim araçları", "Drawing tools")}>
        {tools.map((x) => (
          <button
            key={x.id}
            onClick={() => st().setTool(x.id)}
            {...tip(x.label, x.key)}
            aria-label={x.label}
            aria-pressed={tool === x.id}
            className={`flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg px-2 text-[13px] font-medium transition-colors ${tool === x.id ? "bg-action text-white" : "text-ink hover:bg-paper"}`}
          >
            {x.icon}
            <span className="hidden xl:inline">{x.short}</span>
          </button>
        ))}
        <Rule />
        <SheetButton onClick={() => st().toggleSnap()} pressed={snap} className={snap ? "bg-signal/30 text-ink" : "text-mute hover:bg-paper"} {...tip(t("Köşelere ve kenarlara yakala", "Snap to vertices and edges"), "S")} aria-label={t("Köşelere ve kenarlara yakala", "Snap to vertices and edges")}>
          <Magnet size={17} />
        </SheetButton>
        <Rule />
        <SheetButton onClick={() => st().undo()} disabled={!canUndo} {...tip(t("Geri al", "Undo"), "Ctrl+Z")} aria-label={t("Geri al", "Undo")}>
          <Undo2 size={17} />
        </SheetButton>
        <SheetButton onClick={() => st().redo()} disabled={!canRedo} {...tip(t("Yinele", "Redo"), "Ctrl+Y")} aria-label={t("Yinele", "Redo")}>
          <Redo2 size={17} />
        </SheetButton>
      </div>

      <div className={`${group} ${sheet} gap-0.5`}>
        <button
          disabled={!some}
          onClick={() => useUi.setState({ searchOpen: true })}
          aria-expanded={searchOpen}
          aria-label={t("Projede bul", "Find in the project")}
          {...tip(t("Projede bul", "Find in the project"), "Ctrl+F")}
          className="flex h-10 items-center gap-2 rounded-lg border border-line bg-paper px-2.5 text-[13px] text-mute hover:text-ink disabled:opacity-40 min-[400px]:min-w-[92px]"
        >
          <Search size={16} />
          <span className="max-[400px]:hidden">{t("Bul", "Find")}</span>
          <kbd className="ml-auto hidden font-sans text-[11.5px] min-[1400px]:inline">Ctrl+F</kbd>
        </button>
        <label className="relative flex h-10 min-w-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 text-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-water hover:bg-paper" {...tip(`${t("Altlık harita", "Basemap")}: ${basemaps.find((b) => b.id === basemap)!.label}`)}>
          <MapIcon size={17} />
          <span className="hidden text-[13px] font-medium min-[1500px]:inline">{basemaps.find((b) => b.id === basemap)!.label}</span>
          <select className="absolute inset-0 cursor-pointer opacity-0" value={basemap} onChange={(e) => st().setBasemap(e.target.value as Basemap)} aria-label={t("Altlık harita", "Basemap")}>
            {basemaps.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <SheetButton disabled={!some} pressed={table} onClick={() => st().togglePanel("table")} className={table ? "bg-paper text-ink" : "text-ink hover:bg-paper"} {...tip(t("Öznitelik tablosu", "Attribute table"), "T")} aria-label={t("Öznitelik tablosu", "Attribute table")}>
          <PanelBottom size={17} />
        </SheetButton>
        <HelpMenu />
      </div>
    </header>
  );
}

function Rule() {
  return <span className="mx-0.5 h-6 w-px bg-line" />;
}

function BarButton({ children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...p} className="flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg px-2 text-[13.5px] font-medium focus-visible:outline-chalk hover:bg-white/10 disabled:opacity-35 disabled:hover:bg-transparent">
      {children}
    </button>
  );
}

function SheetButton({ children, pressed, className = "text-ink hover:bg-paper", ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { pressed?: boolean }) {
  return (
    <button {...p} aria-pressed={pressed} className={`flex h-10 w-10 items-center justify-center rounded-lg transition-colors disabled:opacity-30 ${className}`}>
      {children}
    </button>
  );
}

/** Language, shortcuts, tips and About in one place. */
function HelpMenu() {
  const t = useT();
  const { lang, setLang } = useLang();
  const hintSeen = useUi((s) => s.hintSeen);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = () => [...box.current!.querySelectorAll<HTMLElement>("[role^=menuitem]")];
    items()[0]?.focus();
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => {
      const all = items();
      const i = all.indexOf(document.activeElement as HTMLElement);
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
      if (to !== undefined) all[(to + all.length) % all.length].focus();
      else if (e.key === "Escape" || e.key === "Tab") {
        setOpen(false);
        button.current?.focus();
        if (e.key === "Tab") return;
      } else return;
      // The menu comes before the map, which listens for Esc too.
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  const item = "flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13.5px] hover:bg-paper focus-visible:bg-paper";
  const pick = (run: () => void) => () => {
    setOpen(false);
    button.current?.focus();
    run();
  };
  return (
    <div ref={box} className="relative">
      <button ref={button} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label={t("Yardım ve ayarlar", "Help and settings")} {...(open ? {} : tip(t("Yardım, dil, hakkında", "Help, language, about")))} className={`flex h-10 w-10 items-center justify-center rounded-lg ${open ? "bg-paper" : "hover:bg-paper"}`}>
        <CircleQuestionMark size={18} />
      </button>
      {open && (
        <div role="menu" aria-label={t("Yardım ve ayarlar", "Help and settings")} className="absolute right-0 top-[calc(100%+10px)] w-[270px] rounded-xl bg-sheet p-1.5 shadow-xl ring-1 ring-ink/10">
          <button role="menuitem" className={item} onClick={pick(() => useStore.getState().setDialog("shortcuts"))}>
            <Keyboard size={16} className="text-mute" />
            <span className="flex-1">{t("Klavye kısayolları", "Keyboard shortcuts")}</span>
            <kbd className="font-sans text-[12px] text-mute">?</kbd>
          </button>
          {hintSeen && (
            <button role="menuitem" className={item} onClick={pick(() => setChoice("hintSeen", false))}>
              <Lightbulb size={16} className="text-mute" />
              {t("Düzenleme ipucunu yeniden göster", "Show the editing tips again")}
            </button>
          )}
          <button role="menuitem" className={item} onClick={pick(() => useStore.getState().setDialog("about"))}>
            <Info size={16} className="text-mute" />
            {t("Hakkında", "About")}
          </button>
          <div role="group" aria-label={t("Dil", "Language")} className="mt-1 border-t border-line pt-1">
            {(["tr", "en"] as const).map((l) => (
              <button key={l} role="menuitemradio" aria-checked={lang === l} lang={l} className={item} onClick={pick(() => setLang(l))}>
                <Check size={16} className={lang === l ? "text-water" : "opacity-0"} />
                {l === "tr" ? "Türkçe" : "English"}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
