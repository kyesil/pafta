/** The list of open files and their layers: visibility, order, colour, labels and colouring by a field. */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Eye, EyeOff, FileText, Focus, MapPinned, PanelLeftClose, PanelLeftOpen, Plus, Search, ScanEye, Table2, Trash2, Undo2, X } from "lucide-react";
import { layersBounds } from "@/lib/formats/crs";
import { openWarnings } from "@/lib/formats/report";
import type { Layer } from "@/lib/formats/types";
import { fmt, useT } from "@/lib/i18n";
import { groupLabel, layerLabel } from "@/lib/names";
import { fold } from "@/lib/search";
import { layerFields, useStore, type FileInfo } from "@/lib/store";
import { layerStyle } from "@/lib/style";
import { isDrawn } from "@/lib/project";
import { crsText } from "./ReportDialog";
import { SaveLine } from "./SaveNotice";
import { tip } from "./parts";

const KIND_ICON: Record<Layer["kind"], string> = { point: "●", line: "╱", polygon: "▰", text: "T" };

export default function LayerPanel({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const layers = useStore((s) => s.layers);
  const files = useStore((s) => s.files);
  const active = useStore((s) => s.activeLayerId);
  const isolation = useStore((s) => s.isolation);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const st = useStore.getState;

  const groups = useMemo(() => [...new Set(layers.map((l) => l.group))], [layers]);
  const total = layers.reduce((s, l) => s + l.features.length, 0);
  const q = fold(filter.trim());
  const fits = (l: Layer) => !q || fold(layerLabel(l)).includes(q) || fold(l.name).includes(q);
  const matching = q ? layers.filter(fits).length : layers.length;
  const alone = isolation && layers.find((l) => l.id === isolation.layerId);

  // Picking a feature on the map makes its layer the active one: bring it into view.
  useEffect(() => {
    list.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-line py-1.5 pl-3 pr-1.5">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold leading-tight">{t("Katmanlar", "Layers")}</h2>
          <p className="truncate text-[12px] tabular-nums text-mute">
            {fmt(layers.length)} {t("katman", "layers")} · {fmt(total)} {t("nesne", "features")}
          </p>
        </div>
        <div className="flex shrink-0 gap-0.5">
          <button onClick={onOpen} className="flex min-h-10 items-center gap-1 rounded-lg bg-action px-3 text-[13px] font-medium text-white hover:bg-action-hover" aria-label={t("Dosya ekle", "Add a file")} {...tip(t("Projeye dosya ekle", "Add a file to the project"))}>
            <Plus size={14} />
            {t("Ekle", "Add")}
          </button>
          <button onClick={() => st().togglePanel("layers", false)} className="flex h-10 w-10 items-center justify-center rounded-lg text-mute hover:bg-paper" aria-label={t("Paneli daralt", "Collapse the panel")} {...tip(t("Paneli daralt", "Collapse the panel"))}>
            <PanelLeftClose size={17} />
          </button>
        </div>
      </div>

      <label className="flex items-center gap-2 border-b border-line px-3 focus-within:bg-paper/70 focus-within:ring-2 focus-within:ring-inset focus-within:ring-water">
        <Search size={14} className="shrink-0 text-mute" />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setFilter("")}
          placeholder={t("Katman süz", "Filter layers")}
          aria-label={t("Katman süz", "Filter layers")}
          className="h-10 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-mute"
        />
        {q && (
          <>
            <span className="text-[12px] tabular-nums text-mute" role="status">
              {matching} / {layers.length}
            </span>
            <button onClick={() => setFilter("")} className="-mr-2 flex h-9 w-9 items-center justify-center rounded-lg text-mute hover:text-ink" aria-label={t("Süzgeci temizle", "Clear the filter")}>
              <X size={14} />
            </button>
          </>
        )}
      </label>

      {isolation && (
        <div className="flex items-center gap-2 border-b border-line bg-water/10 py-1.5 pl-3 pr-1.5 text-[12.5px]" role="status">
          <p className="min-w-0 flex-1 truncate" {...tip(alone ? layerLabel(alone) : "", undefined, { cut: true })}>
            {alone ? (
              <>
                {t("Yalnız", "Only")} <b className="font-semibold">{layerLabel(alone)}</b> {t("görünüyor", "is shown")}
              </>
            ) : (
              t("Öbür katmanlar gizli", "The other layers are hidden")
            )}
          </p>
          <button onClick={() => st().restoreVisibility()} className="flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 font-semibold text-water hover:bg-sheet">
            <Undo2 size={14} /> {t("Öncekine dön", "Bring back")}
          </button>
        </div>
      )}

      <div ref={list} className="thin-scroll flex-1 overflow-y-auto pb-2">
        {q && !matching && <p className="px-3 py-4 text-[13px] text-mute">{t(`Adında “${filter.trim()}” geçen katman yok.`, `No layer has “${filter.trim()}” in its name.`)}</p>}
        {groups.map((g) => {
          const mine = layers.filter((l) => l.group === g);
          const shown = mine.filter(fits);
          if (q && !shown.length) return null;
          const folded = closed[g] && !q;
          return (
            <div key={g} className="border-b border-line/70">
              <GroupHead group={g} info={files[g]} layers={mine} folded={folded} onFold={() => setClosed({ ...closed, [g]: !closed[g] })} />
              {!folded && shown.map((l) => <LayerRow key={l.id} layer={l} active={l.id === active} open={open === l.id} onOpen={() => setOpen(open === l.id ? null : l.id)} />)}
            </div>
          );
        })}
      </div>
      <div className="border-t border-line px-3 py-1.5 empty:hidden">
        <SaveLine />
      </div>
    </>
  );
}

function GroupHead({ group: g, info, layers: mine, folded, onFold }: { group: string; info: FileInfo | undefined; layers: Layer[]; folded: boolean; onFold: () => void }) {
  const t = useT();
  const st = useStore.getState;
  const drawn = isDrawn(g, info);
  const warnings = openWarnings(info?.report, info?.crsHow).length;
  const unsettled = info?.crsHow === "guess" || info?.crsHow === "unknown";
  const ids = mine.map((l) => l.id);
  const visible = mine.filter((l) => l.visible).length;
  return (
    <>
      <div className="group relative flex items-center gap-1 px-1.5 py-1">
        <button onClick={onFold} className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-mute hover:bg-paper" aria-expanded={!folded} aria-label={`${t("Aç / kapat", "Expand / collapse")}: ${groupLabel(g)}`}>
          {folded ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold" tabIndex={0} {...tip(groupLabel(g), undefined, { cut: true })}>
            {groupLabel(g)}
          </p>
          {info && !drawn && (
            <p className="truncate text-[12px] text-mute">
              {info.format.toUpperCase()} · {crsText(info.epsg, t)}
            </p>
          )}
        </div>
        <RowButton onClick={() => st().requestFit(layersBounds(mine))} label={t("Dosyaya yaklaş", "Zoom to the file")} touch>
          <Focus size={15} />
        </RowButton>
        <RowButton onClick={() => st().removeGroup(g)} label={drawn ? t("Çizimleri kapat", "Close the drawings") : t("Dosyayı kapat", "Close the file")} danger touch>
          <Trash2 size={15} />
        </RowButton>
      </div>
      <div className="flex flex-wrap gap-1.5 pb-2 pl-3 pr-2">
        {info && !drawn && (
          <>
            <SmallButton onClick={() => st().openReport(g)}>
              <FileText size={13} /> {t("Dosya raporu", "File report")}
              {warnings > 0 && (
                <span className="ml-0.5 min-w-[18px] rounded-full border border-caution-line bg-caution px-1 text-center text-[11.5px] font-semibold tabular-nums leading-[16px] text-caution-ink" aria-label={t(`${warnings} uyarı`, `${warnings} warnings`)}>
                  {warnings}
                </span>
              )}
            </SmallButton>
            <SmallButton onClick={() => st().askCrs(g)} {...tip(t("Koordinat sistemini düzelt", "Correct the coordinate system"))}>
              <MapPinned size={13} /> {unsettled ? t("Konum: tahmin", "Position: a guess") : t("Konum", "Position")}
            </SmallButton>
          </>
        )}
        {mine.length > 1 && (
          <span className="flex gap-1.5">
            <SmallButton disabled={visible === mine.length} onClick={() => st().setVisible(ids, true)}>
              <Eye size={13} /> {t("Hepsini göster", "Show all")}
            </SmallButton>
            <SmallButton disabled={visible === 0} onClick={() => st().setVisible(ids, false)}>
              <EyeOff size={13} /> {t("Hepsini gizle", "Hide all")}
            </SmallButton>
          </span>
        )}
      </div>
    </>
  );
}

function LayerRow({ layer: l, active, open, onOpen }: { layer: Layer; active: boolean; open: boolean; onOpen: () => void }) {
  const t = useT();
  const st = useStore.getState;
  const isolated = useStore((s) => s.isolation?.layerId === l.id);
  const name = layerLabel(l);
  const style = open ? layerStyle(l) : null;
  const fields = open ? layerFields(l) : [];
  const table = () => {
    st().setActiveLayer(l.id);
    st().togglePanel("table", true);
  };
  const isolate = () => (isolated ? st().restoreVisibility() : st().isolateLayer(l.id));
  const field = "min-h-9 w-full rounded-md border border-line bg-sheet px-2";
  return (
    <div className={active ? "bg-water/[0.09]" : ""} data-active={active ? "" : undefined}>
      <div className="group relative flex min-h-9 items-center gap-1 pl-1.5 pr-2">
        <button onClick={() => st().patchLayer(l.id, { visible: !l.visible })} className="flex h-9 w-8 shrink-0 items-center justify-center rounded text-mute hover:bg-paper" aria-pressed={l.visible} aria-label={`${l.visible ? t("Gizle", "Hide") : t("Göster", "Show")}: ${name}`} {...tip(l.visible ? t("Gizle", "Hide") : t("Göster", "Show"))}>
          {l.visible ? <Eye size={15} /> : <EyeOff size={15} className="opacity-50" />}
        </button>
        <label className="relative flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[11px] font-bold text-white focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-water" style={{ background: l.color }} {...tip(t("Rengi değiştir", "Change the colour"))}>
          {KIND_ICON[l.kind]}
          <input type="color" value={l.color} onChange={(e) => st().patchLayer(l.id, { color: e.target.value })} className="absolute inset-0 cursor-pointer opacity-0" aria-label={`${t("Renk", "Colour")}: ${name}`} />
        </label>
        <button
          onClick={() => {
            st().setActiveLayer(l.id);
            onOpen();
          }}
          aria-expanded={open}
          className={`ml-1 min-h-9 min-w-0 flex-1 truncate text-left text-[13px] ${l.visible ? "" : "text-mute"} ${active ? "font-semibold" : ""}`}
          {...tip(name, undefined, { cut: true, side: "right" })}
        >
          {name}
        </button>
        <span className="text-[12px] tabular-nums text-mute">{fmt(l.features.length)}</span>
        <RowButton onClick={isolate} pressed={isolated} label={isolated ? t("Öncekine dön", "Bring the others back") : t("Yalnız bunu göster", "Show only this")}>
          <ScanEye size={15} />
        </RowButton>
        <RowButton onClick={table} label={t("Tabloyu aç", "Open the table")}>
          <Table2 size={15} />
        </RowButton>
      </div>

      {open && style && (
        <div className="space-y-2 border-t border-line/60 bg-paper/60 px-3 py-2.5 text-[12.5px]">
          <input
            defaultValue={name}
            key={name}
            onBlur={(e) => e.target.value.trim() && e.target.value !== name && st().patchLayer(l.id, { name: e.target.value.trim() }, t("Katman adı değişti", "Layer renamed"))}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className={field}
            aria-label={t("Katman adı", "Layer name")}
          />
          <Row label={t("Renklendir", "Colour by")}>
            <select value={l.styleField ?? ""} onChange={(e) => st().patchLayer(l.id, { styleField: e.target.value || undefined })} className={field}>
              <option value="">{t("Tek renk", "One colour")}</option>
              {fields.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </Row>
          {l.kind !== "text" && (
            <Row label={t("Etiket", "Label")}>
              <select value={l.labelField ?? ""} onChange={(e) => st().patchLayer(l.id, { labelField: e.target.value || undefined })} className={field}>
                <option value="">{t("Yok", "None")}</option>
                {fields.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </Row>
          )}
          {style.legend.length > 0 && (
            <ul className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1">
              {style.legend.map((it) => (
                <li key={it.label} className="flex items-center gap-1.5 truncate text-[12px] tabular-nums">
                  <span className="h-2.5 w-4 shrink-0 rounded-sm" style={{ background: it.color }} />
                  <span className="truncate">{it.label}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <SmallButton onClick={() => st().requestFit(layersBounds([l]))}>
              <Focus size={13} /> {t("Yaklaş", "Zoom")}
            </SmallButton>
            <SmallButton onClick={isolate}>
              <ScanEye size={13} /> {isolated ? t("Öncekine dön", "Bring others back") : t("Yalnız bu", "Only this")}
            </SmallButton>
            <SmallButton onClick={table}>
              <Table2 size={13} /> {t("Tablo", "Table")}
            </SmallButton>
            <span className="flex gap-1.5">
            <SmallButton onClick={() => st().moveLayer(l.id, -1)} aria-label={t("Üste al", "Move up")} {...tip(t("Üste al", "Move up"))}>
              <ArrowUp size={13} />
            </SmallButton>
            <SmallButton onClick={() => st().moveLayer(l.id, 1)} aria-label={t("Alta al", "Move down")} {...tip(t("Alta al", "Move down"))}>
              <ArrowDown size={13} />
            </SmallButton>
            </span>
            <span className="flex-1" />
            <SmallButton danger onClick={() => st().removeLayer(l.id)}>
              <Trash2 size={13} /> {t("Sil", "Delete")}
            </SmallButton>
          </div>
        </div>
      )}
    </div>
  );
}

/** What is left of the panel when it is folded away. */
export function LayerRail({ onExpand }: { onExpand: () => void }) {
  const t = useT();
  const count = useStore((s) => s.layers.length);
  const isolated = useStore((s) => s.isolation !== null);
  return (
    <div className="flex w-11 flex-col items-center rounded-xl bg-sheet py-0.5 shadow-lg ring-1 ring-ink/10">
      <button onClick={onExpand} className="flex w-10 flex-col items-center gap-2 rounded-lg pb-3 pt-3 text-ink hover:bg-paper" aria-expanded={false} aria-label={t("Katman panelini aç", "Open the layer panel")} {...tip(t("Katman panelini aç", "Open the layer panel"), undefined, { side: "right" })}>
        <PanelLeftOpen size={17} />
        <span className="text-[12.5px] font-semibold tabular-nums [writing-mode:vertical-rl]">
          {t("Katmanlar", "Layers")} · {count}
        </span>
      </button>
      {isolated && (
        <button onClick={() => useStore.getState().restoreVisibility()} className="flex h-10 w-10 items-center justify-center rounded-lg text-water hover:bg-paper" aria-label={t("Gizlenen katmanları geri getir", "Bring the hidden layers back")} {...tip(t("Gizlenen katmanları geri getir", "Bring the hidden layers back"), undefined, { side: "right" })}>
          <Undo2 size={16} />
        </button>
      )}
      <SaveLine icon />
    </div>
  );
}

/** Row actions take room only while they are needed: on hover, with the focus, or when switched on. `touch` keeps one in place where there is no hover. */
function RowButton({ children, label, danger, pressed, touch, onClick }: { children: React.ReactNode; label: string; danger?: boolean; pressed?: boolean; touch?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      {...tip(label)}
      className={`flex h-8 shrink-0 items-center justify-center overflow-hidden rounded text-mute transition-colors ${pressed ? "w-8 text-water" : "w-0 opacity-0 focus-visible:w-8 focus-visible:opacity-100 group-focus-within:w-8 group-focus-within:opacity-100 group-hover:w-8 group-hover:opacity-100"} ${touch ? "pointer-coarse:h-10 pointer-coarse:w-10 pointer-coarse:opacity-100" : ""} ${danger ? "hover:bg-rust/10 hover:text-rust" : "hover:bg-paper hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid grid-cols-[84px_1fr] items-center gap-2">
      <span className="text-mute">{label}</span>
      {children}
    </label>
  );
}

function SmallButton({ children, danger, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean }) {
  return (
    <button {...p} className={`flex min-h-8 items-center gap-1 rounded-md border border-line bg-sheet px-2 text-[12.5px] disabled:opacity-45 pointer-coarse:min-h-10 ${danger ? "text-rust hover:bg-rust/10" : "hover:bg-paper"}`}>
      {children}
    </button>
  );
}
