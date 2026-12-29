/** Beside the first selection: what the handles do. Stays until it is closed, and then for good. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Eraser, Link2, Undo2, X } from "lucide-react";
import { geometryBounds } from "@/lib/geo";
import { useT } from "@/lib/i18n";
import { getInsets, getMap } from "@/lib/mapref";
import { findFeature, useStore } from "@/lib/store";
import { setChoice, useUi } from "@/lib/ui";
import { Kbd } from "./parts";

const GAP = 26;

export default function EditHint() {
  const seen = useUi((s) => s.hintSeen);
  const sel = useStore((s) => (s.tool === "select" && s.selection.length === 1 ? s.selection[0] : null));
  const busy = useStore((s) => s.dialog !== null || s.crsQuestions.length > 0);
  return !seen && sel && !busy ? <Card key={sel.featId} /> : null;
}

function Card() {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [touch] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  const layer = useStore((s) => s.layers.find((l) => l.id === s.selection[0]?.layerId));
  const geometry = useStore((s) => (s.selection[0] ? findFeature(s.layers, s.selection[0])?.geometry : undefined));
  const ui = useUi((s) => `${s.panelWidth} ${s.tableHeight} ${s.compact} ${s.vw} ${s.vh} ${s.front}`);
  const panel = useStore((s) => s.panel);
  const point = geometry?.type === "Point";
  const joined = layer?.kind === "line" || Boolean(layer?.role);

  // Beside the feature, inside the part of the map no panel covers; at the bottom when there is no room.
  const put = () => {
    const map = getMap();
    const el = box.current;
    const b = geometry && geometryBounds(geometry);
    if (!map || !el || !b) return;
    const { clientWidth: W, clientHeight: H } = map.getContainer();
    const i = getInsets();
    const free = { x0: i.left + 12, x1: W - i.right - 60, y0: i.top + 4, y1: H - i.bottom - 44 };
    const p = map.project([b[0], b[3]]), q = map.project([b[2], b[1]]);
    const w = el.offsetWidth, h = el.offsetHeight;
    const cx = (p.x + q.x) / 2, cy = (p.y + q.y) / 2;
    const slide = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), n));
    const right = free.x1 - w, low = free.y1 - h;
    // Beside it first, the corners after; whichever covers least of the feature.
    const spots = [
      [q.x + GAP, cy - h / 2],
      [p.x - GAP - w, cy - h / 2],
      [cx - w / 2, q.y + GAP],
      [cx - w / 2, p.y - GAP - h],
      [free.x0, low],
      [right, low],
      [free.x0, free.y0],
      [right, free.y0],
    ].map(([x, y]) => ({ x: slide(x, free.x0, right), y: slide(y, free.y0, low) }));
    const over = (s: { x: number; y: number }) => Math.max(0, Math.min(s.x + w, q.x + 12) - Math.max(s.x, p.x - 12)) * Math.max(0, Math.min(s.y + h, q.y + 12) - Math.max(s.y, p.y - 12));
    const at = spots.reduce((best, s) => (over(s) < over(best) ? s : best));
    el.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
  };
  useLayoutEffect(put);
  useEffect(() => {
    const map = getMap();
    // Once the panels have settled, and whenever the map moves.
    const late = setTimeout(put, 50);
    map?.on("move", put);
    return () => {
      clearTimeout(late);
      map?.off("move", put);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry, ui, panel]);

  const dot = (r: number, w: number) => (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" className="shrink-0">
      <circle cx="9" cy="9" r={r} fill="#fff" stroke="#0e2a3b" strokeWidth={w} />
    </svg>
  );
  return (
    <section ref={box} aria-label={t("Düzenleme ipucu", "Editing tips")} className="absolute left-0 top-0 z-10 w-[270px] max-w-[calc(100vw-24px)] rounded-xl bg-sheet p-3 pr-2 text-[12.5px] leading-snug shadow-xl ring-1 ring-ink/15">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-[13px] font-semibold">{t("Şekli düzenlemek için", "To edit the shape")}</h3>
        <button onClick={() => setChoice("hintSeen", true)} className="-mr-1 -mt-1 flex h-9 w-9 items-center justify-center rounded-lg text-mute hover:bg-paper" aria-label={t("İpucunu kapat", "Close the tips")}>
          <X size={15} />
        </button>
      </div>
      <ul className="space-y-1.5 pr-1">
        <Tip mark={dot(5.5, 2)}>{point ? t("Noktayı sürükle: taşınır.", "Drag the point to move it.") : t("Köşeyi sürükle: taşınır.", "Drag a vertex to move it.")}</Tip>
        {!point && <Tip mark={dot(3.5, 1)}>{t("Küçük noktayı sürükle: araya köşe girer.", "Drag a small dot to add a vertex.")}</Tip>}
        {!point && <Tip mark={<Eraser size={15} />}>{touch ? t("Köşeye dokun, sonra panelden sil.", "Tap a vertex, then remove it in the panel.") : t("Köşeye sağ tıkla: silinir.", "Right-click a vertex to remove it.")}</Tip>}
        {joined && <Tip mark={<Link2 size={15} />}>{touch ? t("Bağlı hatların uçları birlikte gider; panelden ayırabilirsin.", "Connected ends move together; the panel detaches them.") : t("Bağlı hatların uçları birlikte gider; Alt tuşu ayırır.", "Connected ends move together; Alt detaches them.")}</Tip>}
        <Tip mark={<Undo2 size={15} />}>{touch ? t("Geri al düğmesi her adımı geri alır.", "The Undo button takes back every step.") : <><Kbd>Ctrl+Z</Kbd> {t("her adımı geri alır.", "takes back every step.")}</>}</Tip>
      </ul>
      <button onClick={() => setChoice("hintSeen", true)} className="mt-2.5 min-h-9 rounded-lg bg-action px-3 text-[13px] font-semibold text-white hover:bg-action-hover pointer-coarse:min-h-10">
        {t("Anladım", "Got it")}
      </button>
    </section>
  );
}

function Tip({ mark, children }: { mark: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <span className="flex w-[18px] shrink-0 justify-center text-mute">{mark}</span>
      <span>{children}</span>
    </li>
  );
}
