/** What is selected: its attributes (editable), its size, and the actions on it. */
import { useMemo, useState } from "react";
import { Focus, PanelRightClose, PanelRightOpen, Plus, Trash2, X } from "lucide-react";
import type { Geometry } from "geojson";
import type { Layer, PropValue } from "@/lib/formats/types";
import { formatArea, formatLength, geometryArea, geometryBounds, geometryLength, listVertices, removeVertex } from "@/lib/geo";
import { fmt, tNow, useT } from "@/lib/i18n";
import { layerLabel } from "@/lib/names";
import { featureIndex, layerFields, useStore, type Sel } from "@/lib/store";
import { tip } from "./parts";

/** Keeps numbers numbers: "110" typed into a numeric field stays a number, an empty box becomes "no value". */
export function parseValue(text: string, previous: PropValue | undefined): PropValue {
  const s = text.trim();
  if (s === "") return null;
  if (typeof previous === "boolean" && (s === "true" || s === "false")) return s === "true";
  if (typeof previous === "number" || previous == null) {
    const n = Number(s.replace(",", "."));
    if (Number.isFinite(n) && /^-?\d+([.,]\d+)?$/.test(s)) return n;
  }
  return text;
}

export default function Inspector() {
  const t = useT();
  const selection = useStore((s) => s.selection);
  const layers = useStore((s) => s.layers);
  const st = useStore.getState;
  const [newKey, setNewKey] = useState("");

  const feats = useMemo(() => {
    const index = new Map(layers.map((l) => [l.id, l]));
    return selection.flatMap((sel) => {
      const l = index.get(sel.layerId);
      const f = l && featureIndex(l).get(sel.featId);
      return f ? [{ sel, f }] : [];
    });
  }, [selection, layers]);
  const [length, area] = useMemo(() => [feats.reduce((s, x) => s + geometryLength(x.f.geometry), 0), feats.reduce((s, x) => s + geometryArea(x.f.geometry), 0)], [feats]);
  if (!feats.length) return null;
  const first = feats[0];
  const layer = layers.find((l) => l.id === first.sel.layerId);
  const single = feats.length === 1;

  const zoom = () => {
    let b: [number, number, number, number] | null = null;
    for (const x of feats) {
      const g = geometryBounds(x.f.geometry);
      if (!g) continue;
      b = b ? [Math.min(b[0], g[0]), Math.min(b[1], g[1]), Math.max(b[2], g[2]), Math.max(b[3], g[3])] : g;
    }
    st().requestFit(b);
  };

  // With several features selected, show the fields of the first one's layer and a value only where all agree.
  const sameLayer = feats.every((x) => x.sel.layerId === first.sel.layerId);
  const keys = single ? Object.keys(first.f.properties) : sameLayer && layer ? layerFields(layer) : [];
  const valueOf = (k: string): { value: PropValue | undefined; mixed: boolean } => {
    const v = first.f.properties[k];
    const mixed = !single && feats.some((x) => x.f.properties[k] !== v);
    return { value: mixed ? undefined : v, mixed };
  };

  return (
    <>
      <div className="flex items-start justify-between gap-1 border-b border-line py-1.5 pl-3 pr-1.5">
        <div className="min-w-0 flex-1 py-0.5">
          <h2 className="truncate text-[14px] font-semibold leading-tight">
            {single ? layer && layerLabel(layer) : t(`${fmt(feats.length)} nesne seçili`, `${fmt(feats.length)} features selected`)}
          </h2>
          <p className="text-[12px] tabular-nums text-mute">
            {length > 0 && <span>{formatLength(length)}</span>}
            {area > 0 && <span> · {formatArea(area)}</span>}
            {single && first.f.geometry.type !== "Point" && (
              <span>
                {length > 0 ? " · " : ""}
                {listVertices(first.f.geometry).length} {t("köşe", "vertices")}
              </span>
            )}
            {single && first.f.geometry.type === "Point" && (
              <span>
                {first.f.geometry.coordinates[1].toFixed(6)}°, {first.f.geometry.coordinates[0].toFixed(6)}°
              </span>
            )}
          </p>
        </div>
        <button onClick={() => st().togglePanel("inspector", false)} className="flex h-10 w-9 items-center justify-center rounded-lg text-mute hover:bg-paper" aria-label={t("Paneli daralt", "Collapse the panel")} {...tip(t("Paneli daralt", "Collapse the panel"))}>
          <PanelRightClose size={17} />
        </button>
        <button onClick={() => st().select([])} className="flex h-10 w-9 items-center justify-center rounded-lg text-mute hover:bg-paper" aria-label={t("Seçimi bırak", "Clear the selection")} {...tip(t("Seçimi bırak", "Clear the selection"), "Esc")}>
          <X size={16} />
        </button>
      </div>

      <div className="thin-scroll flex-1 overflow-y-auto px-3 py-2">
        {keys.length === 0 && <p className="py-2 text-[12.5px] text-mute">{sameLayer ? t("Bu nesnenin özniteliği yok. Aşağıdan bir alan ekleyebilirsin.", "This feature has no attributes. Add a field below.") : t("Seçim birden çok katmandan. Öznitelikleri düzenlemek için tek katmandan seç.", "The selection spans several layers. Select from one layer to edit attributes.")}</p>}
        <dl className="space-y-1">
          {keys.map((k) => {
            const { value, mixed } = valueOf(k);
            return (
              <div key={k} className="grid grid-cols-[110px_1fr] items-center gap-2">
                <dt className="truncate text-[12.5px] text-mute" {...tip(k, undefined, { cut: true })}>
                  {k}
                </dt>
                <dd>
                  <input
                    key={`${first.sel.featId}-${k}-${String(value)}-${feats.length}`}
                    defaultValue={value == null ? "" : String(value)}
                    placeholder={mixed ? t("farklı değerler", "mixed values") : ""}
                    onBlur={(e) => {
                      if (mixed && e.target.value === "") return;
                      const next = parseValue(e.target.value, value);
                      if (next !== value) st().setProps(feats.map((x) => x.sel), k, next);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                      if (e.key === "Escape") {
                        (e.target as HTMLInputElement).value = value == null ? "" : String(value);
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    className="min-h-8 w-full rounded-md border border-transparent bg-paper px-2 text-[13px] tabular-nums hover:border-line focus:border-water focus:bg-sheet"
                    aria-label={k}
                  />
                </dd>
              </div>
            );
          })}
        </dl>

        {sameLayer && (
          <form
            className="mt-3 flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const k = newKey.trim();
              if (!k || keys.includes(k)) return;
              st().setProps(feats.map((x) => x.sel), k, null);
              setNewKey("");
            }}
          >
            <input value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder={t("Yeni alan adı", "New field name")} aria-label={t("Yeni alan adı", "New field name")} className="min-h-9 min-w-0 flex-1 rounded-md border border-line bg-sheet px-2 text-[13px]" />
            <button type="submit" disabled={!newKey.trim()} className="flex min-h-9 items-center gap-1 rounded-md border border-line px-2.5 text-[13px] hover:bg-paper disabled:opacity-40">
              <Plus size={13} /> {t("Ekle", "Add")}
            </button>
          </form>
        )}
      </div>

      {single && layer && <Editing geometry={first.f.geometry} layer={layer} sel={first.sel} />}

      <div className="flex gap-1.5 border-t border-line px-3 py-2">
        <button onClick={zoom} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-line min-h-10 text-[13px] hover:bg-paper">
          <Focus size={14} /> {t("Yaklaş", "Zoom to")}
        </button>
        <button onClick={() => st().removeFeatures(selection)} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-line min-h-10 text-[13px] text-rust hover:bg-rust/10">
          <Trash2 size={14} /> {t("Sil", "Delete")}
        </button>
      </div>
    </>
  );
}

/** How to change the shape, with buttons for what the mouse does with a right click or with Alt. */
function Editing({ geometry, layer, sel }: { geometry: Geometry; layer: Layer; sel: Sel }) {
  const t = useT();
  const vertex = useStore((s) => s.vertex);
  const detach = useStore((s) => s.detach);
  const snap = useStore((s) => s.snap);
  const st = useStore.getState;
  const point = geometry.type === "Point";
  const node = point && Boolean(layer.role);
  const connected = layer.kind === "line" || node;
  const at = vertex && !point ? listVertices(geometry).findIndex((v) => v.path.join() === vertex.join()) : -1;
  const remove = () => {
    const g = vertex && removeVertex(geometry, vertex);
    if (!g) return st().toast(t("Bu köşe silinemez: nesne geçersiz olur.", "This vertex cannot be removed: the feature would no longer be valid."), "warn");
    st().updateGeometries([{ ...sel, geometry: g }], tNow("Köşe silindi", "Vertex removed"));
    st().setVertex(null);
  };
  return (
    <div className="space-y-1.5 border-t border-line bg-paper/60 px-3 py-2 text-[12.5px] leading-snug text-mute">
      <p>
        {point
          ? node
            ? t("Taşımak için noktayı sürükle; üstündeki hatların ucu da gelir.", "Drag the point to move it; the ends of the lines on it come along.")
            : t("Taşımak için noktayı sürükle.", "Drag the point to move it.")
          : t("Köşeyi sürükle; küçük noktayı sürüklersen araya köşe girer. Sağ tık köşeyi siler.", "Drag a vertex; drag a small dot to add one in between. Right-click removes a vertex.")}
      </p>
      {!point && (
        <button disabled={at < 0} onClick={remove} className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-sheet text-[13px] text-ink hover:bg-paper disabled:text-mute disabled:opacity-70">
          {at < 0 ? t("Silmek için bir köşe seç", "Pick a vertex to remove it") : t(`${at + 1}. köşeyi sil`, `Remove vertex ${at + 1}`)}
        </button>
      )}
      {connected && (
        <label className={`flex min-h-8 items-center gap-2 text-[13px] pointer-coarse:min-h-10 ${snap ? "cursor-pointer text-ink" : ""}`}>
          <input type="checkbox" className="h-4 w-4 accent-action" disabled={!snap} checked={snap && !detach} onChange={(e) => st().setDetach(!e.target.checked)} />
          {snap ? t("Bağlı uçlar birlikte taşınsın (Alt ayırır)", "Move connected ends together (Alt detaches)") : t("Yakalama kapalı: bağlı uçlar yerinde kalır", "Snapping is off: connected ends stay put")}
        </label>
      )}
    </div>
  );
}

/** What is left of the panel when it is folded away. */
export function InspectorRail({ onExpand }: { onExpand: () => void }) {
  const t = useT();
  const n = useStore((s) => s.selection.length);
  return (
    <div className="flex w-11 flex-col items-center py-0.5">
      <button onClick={onExpand} className="flex w-10 flex-col items-center gap-2 rounded-lg pb-3 pt-3 hover:bg-paper" aria-expanded={false} aria-label={t("Nesne panelini aç", "Open the feature panel")} {...tip(t("Öznitelikler ve düzenleme", "Attributes and editing"))}>
        <PanelRightOpen size={17} />
        <span className="text-[12.5px] font-semibold tabular-nums [writing-mode:vertical-rl]">{t(`${fmt(n)} seçili`, `${fmt(n)} selected`)}</span>
      </button>
      <button onClick={() => useStore.getState().select([])} className="flex h-10 w-10 items-center justify-center rounded-lg text-mute hover:bg-paper" aria-label={t("Seçimi bırak", "Clear the selection")} {...tip(t("Seçimi bırak", "Clear the selection"), "Esc")}>
        <X size={16} />
      </button>
    </div>
  );
}
