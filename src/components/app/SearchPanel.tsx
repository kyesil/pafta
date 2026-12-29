/** Ctrl+F: one field for ids, attribute values and layer names of the whole project. */
import { useEffect, useMemo, useRef, useState } from "react";
import { EyeOff, Layers, Search, X } from "lucide-react";
import { layersBounds } from "@/lib/formats/crs";
import { geometryBounds } from "@/lib/geo";
import { fmt, useT } from "@/lib/i18n";
import { groupLabel, layerLabel } from "@/lib/names";
import { fold, search, type Found, type Hit } from "@/lib/search";
import { findFeature, useStore } from "@/lib/store";
import { useUi } from "@/lib/ui";
import type { Layer } from "@/lib/formats/types";

const SHOWN = 200;
/** Kept while the panel is closed, so the next Ctrl+F goes on with the same list. */
let last = { query: "", at: 0 };

export default function SearchPanel() {
  const t = useT();
  const layers = useStore((s) => s.layers);
  const bar = useUi((s) => s.bar);
  const [query, setQuery] = useState(last.query);
  const [at, setAt] = useState(last.at);
  const [found, setFound] = useState<Found | null>(null);
  const [slow, setSlow] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const box = useRef<HTMLElement>(null);
  const close = () => useUi.setState({ searchOpen: false });
  last = { query, at };

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    input.current!.focus();
    input.current!.select();
    const again = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") input.current?.select();
    };
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close();
    window.addEventListener("keydown", again);
    window.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener("keydown", again);
      window.removeEventListener("pointerdown", outside);
      if (before?.isConnected && box.current?.contains(document.activeElement)) before.focus();
    };
  }, []);

  useEffect(() => {
    if (!query.trim()) return setFound(null);
    const stop = new AbortController();
    const late = setTimeout(() => setSlow(true), 200);
    void search(layers, query, stop.signal, SHOWN).then((r) => {
      if (!r) return;
      clearTimeout(late);
      setSlow(false);
      setFound(r);
    });
    return () => {
      stop.abort();
      clearTimeout(late);
      setSlow(false);
    };
  }, [layers, query]);

  type Row = { layer: Layer; hit?: Hit };
  const rows = useMemo<Row[]>(() => {
    if (!found) return [];
    const byId = new Map(layers.map((l) => [l.id, l]));
    return [...found.layers.map((layer) => ({ layer })), ...found.hits.flatMap((hit) => (byId.has(hit.layerId) ? [{ layer: byId.get(hit.layerId)!, hit }] : []))];
  }, [found, layers]);
  const cur = Math.min(at, rows.length - 1);

  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [cur, rows]);

  const go = (row: Row | undefined) => {
    if (!row) return;
    const s = useStore.getState();
    if (!row.layer.visible) s.patchLayer(row.layer.id, { visible: true });
    s.setTool("select");
    if (row.hit) {
      const f = findFeature(s.layers, row.hit);
      if (!f) return;
      s.select([{ layerId: row.hit.layerId, featId: row.hit.featId }]);
      s.requestFit(geometryBounds(f.geometry));
    } else {
      s.setActiveLayer(row.layer.id);
      s.requestFit(layersBounds([row.layer]));
    }
    close();
  };

  return (
    <section ref={box} aria-label={t("Projede bul", "Find in the project")} className="absolute right-3 z-40 flex w-[min(420px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl bg-sheet shadow-2xl ring-1 ring-ink/15" style={{ top: bar, maxHeight: `calc(100vh - ${bar + 24}px)` }}>
      <div className="flex items-center gap-2 border-b-2 border-line px-3 focus-within:border-water">
        <Search size={16} className="shrink-0 text-mute" />
        <input
          ref={input}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls="find-list"
          aria-activedescendant={rows[cur] ? `find-${cur}` : undefined}
          aria-label={t("Projede bul", "Find in the project")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            const to = { ArrowDown: cur + 1, ArrowUp: cur - 1, PageDown: cur + 8, PageUp: cur - 8 }[e.key];
            if (to !== undefined) setAt(Math.max(0, Math.min(rows.length - 1, to)));
            else if (e.key === "Enter") go(rows[cur]);
            else if (e.key === "Escape") close();
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
          placeholder={t("Boru no, çap, malzeme, katman adı…", "Pipe ID, diameter, material, layer name…")}
          className="h-12 min-w-0 flex-1 bg-transparent text-[14.5px] outline-none placeholder:text-mute"
        />
        <button onClick={close} className="-mr-1.5 flex h-10 w-10 items-center justify-center rounded-lg text-mute hover:bg-paper" aria-label={t("Aramayı kapat", "Close the search")}>
          <X size={16} />
        </button>
      </div>

      {rows.length > 0 && (
        <ul ref={list} id="find-list" role="listbox" aria-label={t("Sonuçlar", "Results")} className="thin-scroll min-h-0 flex-1 overflow-y-auto p-1.5">
          {rows.map((r, i) => (
            <li
              key={r.hit ? r.hit.featId : r.layer.id}
              id={`find-${i}`}
              role="option"
              aria-selected={i === cur}
              onPointerMove={() => i !== cur && setAt(i)}
              onClick={() => go(r)}
              className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 ${i === cur ? "bg-water/15" : ""}`}
            >
              {r.hit ? <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: r.layer.color }} /> : <Layers size={15} className="shrink-0 text-mute" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-semibold">
                  <Marked text={r.hit ? r.hit.value : layerLabel(r.layer)} query={query} />
                </span>
                <span className="block truncate text-[12px] text-mute">
                  {r.hit ? [r.hit.name, layerLabel(r.layer), r.hit.field].filter(Boolean).join(" · ") : `${t("Katman", "Layer")} · ${groupLabel(r.layer.group)} · ${fmt(r.layer.features.length)} ${t("nesne", "features")}`}
                </span>
              </span>
              {!r.layer.visible && (
                <span className="flex shrink-0 items-center gap-1 text-[12px] text-mute">
                  <EyeOff size={13} /> {t("gizli", "hidden")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="border-t border-line bg-paper/60 px-3.5 py-2 text-[12.5px] leading-snug text-mute">
        {!query.trim()
          ? t("Bütün katmanlarda arar, gizli olanlarda da. Büyük / küçük harf ve Türkçe harf farkı gözetmez.", "Looks in every layer, hidden ones too. Capitals and accents make no difference.")
          : slow || !found
            ? t("Aranıyor…", "Searching…")
            : !rows.length
              ? t(`“${query.trim()}” bulunamadı. Numaranın ya da değerin bir parçasını dene.`, `“${query.trim()}” was not found. Try a part of the number or value.`)
              : found.total > found.hits.length
                ? t(`${fmt(found.total)} nesneden ilk ${fmt(found.hits.length)} tanesi. Daraltmak için yazmayı sürdür.`, `The first ${fmt(found.hits.length)} of ${fmt(found.total)} features. Keep typing to narrow it down.`)
                : t(`${fmt(found.total)} nesne. Enter yaklaşır ve seçer.`, `${fmt(found.total)} feature${found.total === 1 ? "" : "s"}. Enter zooms to it and selects it.`)}
      </p>
    </section>
  );
}

/** The matching parts stand out; accents may change lengths, so it is left plain when they cannot be placed. */
function Marked({ text, query }: { text: string; query: string }) {
  const f = fold(text);
  const q = fold(query.trim());
  if (!q || f.length !== text.length) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let at = 0;
  const words = f.includes(q) ? [q] : q.split(/\s+/);
  const spots = words.map((w) => [f.indexOf(w), w.length] as const).sort((a, b) => a[0] - b[0]);
  for (const [i, n] of spots) {
    if (i < at) continue;
    out.push(
      text.slice(at, i),
      <mark key={i} className="rounded-[3px] bg-water/25 text-inherit">
        {text.slice(i, i + n)}
      </mark>,
    );
    at = i + n;
  }
  return (
    <>
      {out}
      {text.slice(at)}
    </>
  );
}
