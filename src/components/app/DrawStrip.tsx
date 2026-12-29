/** Under the tools while one of them draws: which layer it lands in, how to finish, and the size so far. */
import { ArrowRight } from "lucide-react";
import { drawTarget, type DrawKind } from "@/lib/draw";
import { useT } from "@/lib/i18n";
import { getDraftActions } from "@/lib/mapref";
import { groupLabel, layerLabel } from "@/lib/names";
import { useStore } from "@/lib/store";
import { useUi } from "@/lib/ui";

export default function DrawStrip() {
  const t = useT();
  const tool = useStore((s) => s.tool);
  const layers = useStore((s) => s.layers);
  const active = useStore((s) => s.activeLayerId);
  const drawInto = useStore((s) => s.drawInto);
  const draft = useUi((s) => s.draft);
  if (tool === "select") return null;

  const kind = tool === "measure" ? null : (tool as DrawKind);
  const target = kind && drawTarget(layers, active, kind, drawInto[kind]);
  const fitting = kind ? layers.filter((l) => l.kind === kind) : [];
  const groups = new Set(fitting.map((l) => l.group)).size;
  const how = {
    point: t("Nokta koymak için haritaya tıkla.", "Click the map to place a point."),
    line: t("Köşe eklemek için tıkla; çift tık ya da Enter bitirir.", "Click to add vertices; double-click or Enter finishes."),
    polygon: t("Köşe eklemek için tıkla; çift tık ya da Enter kapatır.", "Click to add vertices; double-click or Enter closes it."),
    measure: t("Ölçmek için tıkla; çift tık bitirir.", "Click to measure; double-click finishes."),
  }[tool];
  const enough = draft.points >= (tool === "polygon" ? 3 : 2);
  const button = "min-h-9 rounded-lg px-3 text-[13px] font-semibold";

  return (
    <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1.5 rounded-xl bg-note px-3 py-2 text-[13px] text-chalk shadow-lg">
      {kind && (
        <label className="flex min-w-0 items-center gap-1.5">
          <span className="whitespace-nowrap text-chalk/75">{t("Çizim katmanı", "Draws into")}</span>
          <ArrowRight size={14} className="shrink-0 text-chalk/60" />
          {target && <span className="h-3 w-3 shrink-0 rounded-sm ring-1 ring-white/40" style={{ background: target.color }} />}
          <select
            value={target?.id ?? ""}
            onChange={(e) => useStore.getState().setDrawInto(kind, e.target.value)}
            className="min-h-9 min-w-0 max-w-[210px] truncate rounded-lg bg-white/10 px-2 font-semibold focus-visible:outline-chalk [&>*]:bg-sheet [&>*]:text-ink"
          >
            {!target && <option value="">{t("yeni katman", "a new layer")}</option>}
            {fitting.map((l) => (
              <option key={l.id} value={l.id}>
                {layerLabel(l)}
                {groups > 1 ? ` (${groupLabel(l.group)})` : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {draft.size && <span className="font-semibold tabular-nums">{draft.size}</span>}
      {draft.points > 0 ? (
        <span className="flex gap-1.5">
          <button disabled={!enough} onClick={() => getDraftActions()?.finish()} className={`${button} bg-chalk text-graphite hover:bg-white disabled:opacity-40`}>
            {t("Bitir", "Finish")}
          </button>
          <button onClick={() => getDraftActions()?.undoPoint()} className={`${button} hover:bg-white/10`}>
            {t("Son köşeyi al", "Remove last")}
          </button>
          <button onClick={() => getDraftActions()?.cancel()} className={`${button} hover:bg-white/10`}>
            {t("Vazgeç", "Cancel")}
          </button>
        </span>
      ) : (
        <span className="flex items-center gap-2">
          <span className="text-chalk/85">{how}</span>
          <button onClick={() => useStore.getState().setTool("select")} className={`${button} hover:bg-white/10`}>
            {t("Çık (Esc)", "Leave (Esc)")}
          </button>
        </span>
      )}
    </div>
  );
}
