/**
 * The attribute table of the active layer. Only the rows on screen are in the page,
 * so a layer of a hundred thousand features scrolls as smoothly as one of ten.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, Rows3, Rows4, Search, Trash2, X } from "lucide-react";
import type { Feat, Layer } from "@/lib/formats/types";
import { geometryBounds } from "@/lib/geo";
import { fmt, useT } from "@/lib/i18n";
import { layerLabel } from "@/lib/names";
import { download, isDrawn } from "@/lib/project";
import { layerFields, useStore } from "@/lib/store";
import { setChoice, useUi } from "@/lib/ui";
import { parseValue } from "./Inspector";
import { tip } from "./parts";

/** A field the NCZ reader adds to every feature: they say nothing the layer's name does not. */
const REDUNDANT = new Set(["KATMAN"]);
const usefulFields = (l: Layer) => layerFields(l).filter((k) => !REDUNDANT.has(k));

export default function AttributeTable() {
  const t = useT();
  const layers = useStore((s) => s.layers);
  const activeId = useStore((s) => s.activeLayerId);
  const selection = useStore((s) => s.selection);
  const files = useStore((s) => s.files);
  const compact = useUi((s) => s.compact);
  const ROW = compact ? 24 : 30;
  const st = useStore.getState;
  const layer = layers.find((l) => l.id === activeId) ?? layers[0];
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [onlySelected, setOnlySelected] = useState(false);
  const [edit, setEdit] = useState<{ id: string; key: string } | null>(null);
  const [scroll, setScroll] = useState(0);
  const [height, setHeight] = useState(240);
  /** The cell the arrow keys are on. */
  const [cell, setCell] = useState<{ row: number; col: number } | null>(null);
  const collapse = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const body = useRef<HTMLDivElement>(null);

  const fields = useMemo(() => (layer ? layerFields(layer) : []), [layer]);
  const selected = useMemo(() => new Set(selection.filter((s) => s.layerId === layer?.id).map((s) => s.featId)), [selection, layer?.id]);

  const rows = useMemo(() => {
    if (!layer) return [] as Feat[];
    let r = layer.features;
    if (onlySelected) r = r.filter((f) => selected.has(f.id));
    const q = query.trim().toLocaleLowerCase("tr");
    if (q) r = r.filter((f) => Object.values(f.properties).some((v) => v != null && String(v).toLocaleLowerCase("tr").includes(q)));
    if (sort) {
      const { key, dir } = sort;
      r = [...r].sort((a, b) => {
        const x = a.properties[key], y = b.properties[key];
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
        return String(x).localeCompare(String(y), "tr", { numeric: true }) * dir;
      });
    }
    return r;
  }, [layer, query, sort, onlySelected, selected]);

  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Bring the feature picked on the map into view.
  const lastSel = selection.length === 1 && selection[0].layerId === layer?.id ? selection[0].featId : null;
  useEffect(() => {
    if (!lastSel || !body.current) return;
    const i = rows.findIndex((f) => f.id === lastSel);
    if (i < 0) return;
    const top = i * ROW;
    const el = body.current;
    if (top < el.scrollTop || top > el.scrollTop + el.clientHeight - ROW * 2) el.scrollTop = Math.max(0, top - el.clientHeight / 2);
    // Only when the picked feature changes, not on every re-sort.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSel]);

  // Another layer starts at its top, without the search and order of the one before.
  useEffect(() => {
    setQuery("");
    setSort(null);
    setEdit(null);
    setCell(null);
    if (body.current && !lastSel) body.current.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer?.id]);
  useEffect(() => () => clearTimeout(collapse.current), []);

  if (!layer) return null;

  const from = Math.max(0, Math.floor(scroll / ROW) - 6);
  const to = Math.min(rows.length, Math.ceil((scroll + height) / ROW) + 6);
  const colWidth = 150;
  const width = 56 + fields.length * colWidth;

  const pickOnly = (f: Feat) => {
    st().select([{ layerId: layer.id, featId: f.id }]);
    st().requestFit(geometryBounds(f.geometry));
  };
  const pickRow = (f: Feat, e: React.MouseEvent) => {
    clearTimeout(collapse.current);
    if (e.shiftKey || e.ctrlKey || e.metaKey) return st().select([{ layerId: layer.id, featId: f.id }], true);
    // The second click of a double click opens the cell; it picks nothing.
    if (e.detail > 1) return;
    // One of several selected rows: wait whether a double click follows, which edits all of them.
    if (selected.size > 1 && selected.has(f.id)) collapse.current = setTimeout(() => pickOnly(f), 320);
    else pickOnly(f);
  };
  const openCell = (f: Feat, key: string) => {
    clearTimeout(collapse.current);
    setEdit({ id: f.id, key });
  };
  const commit = (f: Feat, key: string, text: string, entered: boolean) => {
    const v = f.properties[key];
    const next = parseValue(text, v);
    // An edit made on a selected row is applied to the whole selection.
    const all = selected.has(f.id) && selected.size > 1;
    const targets = all ? [...selected].map((id) => ({ layerId: layer.id, featId: id })) : [{ layerId: layer.id, featId: f.id }];
    // Enter on an unchanged value gives it to the other rows; merely leaving the cell writes nothing.
    if (next !== v || (all && entered)) st().setProps(targets, key, next);
    setEdit(null);
  };

  const moveTo = (row: number, col: number) => {
    const r = Math.max(0, Math.min(rows.length - 1, row));
    const c = Math.max(0, Math.min(fields.length - 1, col));
    setCell({ row: r, col: c });
    const el = body.current!;
    const top = r * ROW, left = 56 + c * colWidth;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + 2 * ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + 2 * ROW - el.clientHeight;
    if (left < el.scrollLeft + 56) el.scrollLeft = left - 56;
    else if (left + colWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = left + colWidth - el.clientWidth;
  };
  const onGridKey = (e: React.KeyboardEvent) => {
    if (edit || e.target !== e.currentTarget || !rows.length || e.altKey) return;
    const { row, col } = cell ?? { row: -1, col: 0 };
    const page = Math.max(1, Math.floor(height / ROW) - 2);
    const to: Record<string, [number, number]> = {
      ArrowDown: [row + 1, col], ArrowUp: [row - 1, col], ArrowLeft: [row, col - 1], ArrowRight: [row, col + 1],
      PageDown: [row + page, col], PageUp: [row - page, col],
      Home: [e.ctrlKey ? 0 : row, 0], End: [e.ctrlKey ? rows.length - 1 : row, fields.length - 1],
    };
    const f = rows[row];
    if (to[e.key]) moveTo(...to[e.key]);
    else if ((e.key === "Enter" || e.key === "F2") && f && fields[col]) openCell(f, fields[col]);
    else if (e.key === " " && f) {
      if (e.shiftKey || e.ctrlKey) st().select([{ layerId: layer.id, featId: f.id }], true);
      else pickOnly(f);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const useful = usefulFields(layer);
  const tool = `flex items-center gap-1.5 rounded-md border border-line px-2.5 text-[13px] hover:bg-paper ${compact ? "min-h-8" : "min-h-9"} pointer-coarse:min-h-10`;
  const icon = `flex w-9 items-center justify-center rounded-lg text-mute hover:bg-paper ${compact ? "h-8" : "h-9"} pointer-coarse:h-10 pointer-coarse:w-10`;

  return (
    <>
      <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-line px-3 ${compact ? "py-1" : "py-1.5"}`}>
        <select value={layer.id} onChange={(e) => st().setActiveLayer(e.target.value)} className={`${tool} max-w-[240px] bg-sheet font-semibold`} aria-label={t("Katman", "Layer")}>
          {layers.map((l) => (
            <option key={l.id} value={l.id}>
              {layerLabel(l)} ({fmt(l.features.length)})
            </option>
          ))}
        </select>
        <label className={`${tool} bg-sheet focus-within:border-water hover:bg-sheet`}>
          <Search size={14} className="text-mute" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Tabloda ara", "Search the table")} aria-label={t("Tabloda ara", "Search the table")} className="w-32 bg-transparent outline-none placeholder:text-mute min-[1100px]:w-40" />
          {query && (
            <button onClick={() => setQuery("")} aria-label={t("Aramayı temizle", "Clear the search")} className="-mr-1 p-1">
              <X size={13} className="text-mute" />
            </button>
          )}
        </label>
        <label className="flex min-h-8 cursor-pointer items-center gap-1.5 text-[13px]">
          <input type="checkbox" className="h-4 w-4 accent-action" checked={onlySelected} onChange={(e) => setOnlySelected(e.target.checked)} />
          {t("Yalnız seçililer", "Selected only")} ({fmt(selected.size)})
        </label>
        <span className="text-[12.5px] tabular-nums text-mute">
          {fmt(rows.length)} / {fmt(layer.features.length)} {t("satır", "rows")}
        </span>
        <span className="flex-1" />
        {(query || onlySelected) && rows.length > 0 && (
          <button onClick={() => st().select(rows.map((f) => ({ layerId: layer.id, featId: f.id })))} className={tool}>
            {t(`Listelenen ${fmt(rows.length)} satırı seç`, `Select the ${fmt(rows.length)} listed rows`)}
          </button>
        )}
        <button
          onClick={() => download({ format: "csv", layerIds: [layer.id], epsg: files[layer.group]?.epsg ?? 4326, fileName: layerLabel(layer) })}
          className={tool}
          aria-label={t("Bu tabloyu CSV olarak indir", "Download this table as CSV")}
          {...tip(t("Bu tabloyu CSV olarak indir", "Download this table as CSV"))}
        >
          <Download size={14} /> CSV
        </button>
        <button onClick={() => setChoice("compact", !compact)} className={icon} aria-pressed={compact} aria-label={t("Sıkışık görünüm", "Compact view")} {...tip(compact ? t("Rahat görünüm", "Roomy view") : t("Sıkışık görünüm: haritaya yer aç", "Compact view: more room for the map"))}>
          {compact ? <Rows3 size={16} /> : <Rows4 size={16} />}
        </button>
        <button onClick={() => st().togglePanel("table", false)} className={icon} aria-label={t("Tabloyu kapat", "Close the table")} {...tip(t("Tabloyu kapat", "Close the table"), "T")}>
          <X size={16} />
        </button>
      </div>

      {layer.features.length > 0 && !useful.length && <NoFields layer={layer} />}

      <div
        ref={body}
        role="grid"
        tabIndex={0}
        aria-label={layerLabel(layer)}
        aria-rowcount={rows.length + 1}
        aria-colcount={fields.length + 1}
        aria-activedescendant={cell && !edit ? `cell-${cell.row}-${cell.col}` : undefined}
        onKeyDown={onGridKey}
        onFocus={(e) => e.target === e.currentTarget && !cell && rows.length && setCell({ row: Math.max(0, rows.findIndex((f) => selected.has(f.id))), col: 0 })}
        onScroll={(e) => setScroll((e.target as HTMLDivElement).scrollTop)}
        className="thin-scroll group/grid relative flex-1 overflow-auto -outline-offset-2"
      >
        <div style={{ width, minWidth: "100%" }}>
          <div role="row" className="sticky top-0 z-10 flex border-b border-line bg-paper text-[12.5px] font-semibold" style={{ height: ROW }}>
            <div role="columnheader" className="flex w-14 shrink-0 items-center justify-end px-2 text-mute">#</div>
            {fields.map((k) => (
              <div key={k} role="columnheader" aria-sort={sort?.key === k ? (sort.dir === 1 ? "ascending" : "descending") : undefined} className="group flex shrink-0 items-center gap-1 border-l border-line px-2" style={{ width: colWidth }}>
                <button className="flex h-full min-w-0 flex-1 items-center gap-1 text-left" onClick={() => setSort(sort?.key === k ? (sort.dir === 1 ? { key: k, dir: -1 } : null) : { key: k, dir: 1 })} {...tip(`${k} · ${t("sırala", "sort")}`)}>
                  <span className="truncate">{k}</span>
                  {sort?.key === k && (sort.dir === 1 ? <ArrowUp size={12} className="shrink-0" /> : <ArrowDown size={12} className="shrink-0" />)}
                </button>
                <button
                  className="p-1 text-mute opacity-0 hover:text-rust focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
                  aria-label={`${t("Alanı sil", "Delete the field")}: ${k}`}
                  {...tip(t("Alanı sil", "Delete the field"))}
                  onClick={() => {
                    if (window.confirm(t(`"${k}" alanı bütün satırlardan silinsin mi? Geri alabilirsin.`, `Delete the field "${k}" from every row? You can undo this.`))) st().removeField(layer.id, k);
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
          <div style={{ height: rows.length * ROW, position: "relative" }}>
            {rows.slice(from, to).map((f, i) => {
              const n = from + i;
              const isSel = selected.has(f.id);
              return (
                <div key={f.id} role="row" aria-rowindex={n + 2} aria-selected={isSel} onClick={(e) => pickRow(f, e)} className={`absolute left-0 flex cursor-pointer text-[13px] tabular-nums ${isSel ? "bg-select/25" : n % 2 ? "bg-paper/50 hover:bg-water/10" : "hover:bg-water/10"}`} style={{ top: n * ROW, height: ROW, width, minWidth: "100%" }}>
                  <div className={`flex w-14 shrink-0 items-center justify-end px-2 text-[12px] ${isSel ? "font-semibold text-ink" : "text-mute"}`}>{fmt(n + 1)}</div>
                  {fields.map((k, col) => {
                    const v = f.properties[k];
                    const editing = edit?.id === f.id && edit.key === k;
                    const here = cell?.row === n && cell.col === col;
                    return (
                      <div key={k} role="gridcell" id={`cell-${n}-${col}`} className={`flex shrink-0 items-center border-l border-line/70 px-2 ${here ? "group-focus-visible/grid:outline-2 group-focus-visible/grid:-outline-offset-2 group-focus-visible/grid:outline-water" : ""}`} style={{ width: colWidth }} onClick={() => setCell({ row: n, col })} onDoubleClick={() => openCell(f, k)}>
                        {editing ? (
                          <CellInput
                            value={v == null ? "" : String(v)}
                            many={isSel ? selected.size : 1}
                            onDone={(text, entered) => {
                              if (text === null) setEdit(null);
                              else commit(f, k, text, entered);
                            }}
                            back={() => body.current?.focus({ preventScroll: true })}
                          />
                        ) : (
                          <span className={`truncate ${v == null ? "text-mute" : ""}`} {...(v == null ? {} : tip(String(v), undefined, { cut: true }))}>
                            {v == null ? "—" : String(v)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          {rows.length === 0 && (
            <p className="px-4 py-5 text-[13px] text-mute">
              {!layer.features.length
                ? t("Bu katman boş. Çizim araçlarıyla nesne ekleyebilirsin.", "This layer is empty. Add features with the drawing tools.")
                : onlySelected && !selected.size
                  ? t("Bu katmanda seçili satır yok.", "No row of this layer is selected.")
                  : t("Aramaya uyan satır yok.", "No row matches the search.")}
            </p>
          )}
        </div>
      </div>
      {!compact && (
        <p className="truncate border-t border-line bg-paper/60 px-3 py-1 text-[12px] text-mute">
          {selected.size > 1
            ? t(`Seçili bir hücreyi çift tıklayıp değiştirirsen ${fmt(selected.size)} satırın hepsine yazılır.`, `Double-click a cell of a selected row: the change is written to all ${fmt(selected.size)} rows.`)
            : t("Hücreyi düzenlemek için çift tıkla ya da Enter'a bas. Ctrl ya da Shift ile birden çok satır seç.", "Double-click a cell or press Enter to edit it. Ctrl or Shift selects several rows.")}
        </p>
      )}
    </>
  );
}

function CellInput({ value, many, onDone, back }: { value: string; many: number; onDone: (text: string | null, entered: boolean) => void; back: () => void }) {
  const t = useT();
  const done = useRef(false);
  const end = (text: string | null, entered = false) => {
    if (done.current) return;
    done.current = true;
    onDone(text, entered);
  };
  return (
    <>
      <input
        autoFocus
        defaultValue={value}
        onFocus={(e) => e.target.select()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onBlur={(e) => end(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.stopPropagation();
          end(e.key === "Enter" ? e.currentTarget.value : null, e.key === "Enter");
          back();
        }}
        className="min-w-0 flex-1 rounded border border-water bg-sheet px-1 outline-none"
      />
      {many > 1 && <span className="ml-1 shrink-0 rounded bg-select/30 px-1 text-[11.5px] font-semibold">{t(`${fmt(many)} satır`, `${fmt(many)} rows`)}</span>}
    </>
  );
}

/** A table with nothing to read says why, and where there is something. */
function NoFields({ layer }: { layer: Layer }) {
  const t = useT();
  const layers = useStore((s) => s.layers);
  const info = useStore((s) => s.files[layer.group]);
  const others = useMemo(
    () =>
      layers
        .filter((l) => l.id !== layer.id && l.features.length)
        .map((l) => ({ l, n: usefulFields(l).length }))
        .filter((x) => x.n > 0)
        .sort((a, b) => b.n - a.n)
        .slice(0, 5),
    [layers, layer.id],
  );
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-paper/60 px-3 py-2 text-[12.5px] leading-snug">
      <p className="max-w-[75ch]">
        {info?.format === "ncz"
          ? t(
              "Bu katmanda katman adından başka bilgi yok: NCZ'nin öznitelik tabloları okunmuyor. Çap ve malzeme, yanında etiketi olan hatlarda bulunur.",
              "This layer has nothing but its layer name: attribute tables are not read from NCZ. Diameter and material are found on lines with a label beside them.",
            )
          : isDrawn(layer.group, info)
            ? t("Çizdiğin nesnelerin henüz özniteliği yok. Birini seçip sağdaki panelden alan ekleyebilirsin.", "What you drew has no attributes yet. Select a feature and add a field in the panel on the right.")
            : t("Dosyada bu katman için öznitelik yok.", "The file has no attributes for this layer.")}
      </p>
      {others.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-mute">{t("Alanı olan katmanlar:", "Layers with fields:")}</span>
          {others.map(({ l, n }) => (
            <button key={l.id} onClick={() => useStore.getState().setActiveLayer(l.id)} className="min-h-8 max-w-[200px] truncate rounded-md border border-line bg-sheet px-2 font-medium hover:bg-paper pointer-coarse:min-h-10">
              {layerLabel(l)} ({t(`${n} alan`, `${n} field${n > 1 ? "s" : ""}`)})
            </button>
          ))}
        </span>
      )}
    </div>
  );
}
