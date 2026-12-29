/** Autosave: a quiet line when all is well, a notice that stays when the work is not being kept. */
import { CircleCheck, CloudOff, TriangleAlert } from "lucide-react";
import { useT } from "@/lib/i18n";
import { saveHere } from "@/lib/project";
import { saveNow, useStore } from "@/lib/store";
import { tip } from "./parts";

const clock = (at: number, lang: string) => {
  const d = new Date(at);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(lang, today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** For the layer panel; `icon` is the short form for its rail. */
export function SaveLine({ icon }: { icon?: boolean }) {
  const t = useT();
  const save = useStore((s) => s.save);
  if (save.state === "idle") return null;
  const bad = save.state === "failed" || save.state === "elsewhere";
  const text =
    save.state === "saving"
      ? t("Kaydediliyor…", "Saving…")
      : save.state === "saved"
        ? `${t("Kaydedildi", "Saved")} ${save.at ? clock(save.at, t("tr-TR", "en-GB")) : ""}`
        : t("Kaydedilmiyor", "Not being saved");
  const mark = bad ? <CloudOff size={14} className="shrink-0 text-caution-ink" /> : <CircleCheck size={14} className={`shrink-0 ${save.state === "saved" ? "text-leaf" : "opacity-40"}`} />;
  if (icon)
    return (
      <span className="flex h-8 w-10 items-center justify-center" role="img" aria-label={text} {...tip(text, undefined, { side: "right" })}>
        {mark}
      </span>
    );
  return (
    <p className={`flex items-center gap-1.5 text-[12px] tabular-nums ${bad ? "font-semibold text-caution-ink" : "text-mute"}`} {...(save.state === "saved" ? tip(t("Çalışma bu tarayıcıda saklanır; başka yere gitmez.", "The work is kept in this browser and goes nowhere else.")) : {})}>
      {mark}
      {text}
    </p>
  );
}

export default function SaveNotice() {
  const t = useT();
  const save = useStore((s) => s.save);
  const some = useStore((s) => s.layers.length > 0);
  if (save.state !== "failed" && save.state !== "elsewhere") return null;
  const failed = save.state === "failed";
  const button = "min-h-9 rounded-lg px-3 text-[13px] font-semibold";
  return (
    <section role="alert" className="pointer-events-auto flex w-full max-w-[560px] items-start gap-3 rounded-xl border border-caution-line bg-caution px-4 py-3 text-[13.5px] leading-snug text-ink shadow-xl">
      <TriangleAlert size={18} className="mt-0.5 shrink-0 text-caution-ink" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{failed ? t("Çalışman kaydedilemiyor", "Your work is not being saved") : t("Pafta başka bir sekmede de açık", "Pafta is also open in another tab")}</p>
        <p className="mt-0.5">
          {!failed
            ? t(
                "Çalışmayı o sekme kaydediyor; burada yaptıkların saklanmıyor. Burada sürdürürsen öteki sekmenin kaydı “önceki proje” olarak kalır.",
                "That tab saves the work; what you do here is not kept. If you carry on here, what the other tab saved stays as the “previous project”.",
              )
            : save.why === "full"
              ? t("Tarayıcının deposu dolu. Sayfayı kapatmadan önce dışa aktar.", "The browser's storage is full. Export before you close the page.")
              : t("Tarayıcı saklamaya izin vermiyor (gizli pencere olabilir). Sayfayı kapatmadan önce dışa aktar.", "The browser does not allow storing (perhaps a private window). Export before you close the page.")}
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {failed ? (
            <>
              <button disabled={!some} onClick={() => useStore.getState().setDialog("export")} className={`${button} bg-action text-white hover:bg-action-hover disabled:opacity-40`}>
                {t("Dışa aktar", "Export")}
              </button>
              <button onClick={saveNow} className={`${button} border border-caution-line hover:bg-sheet`}>
                {t("Yeniden dene", "Try again")}
              </button>
            </>
          ) : (
            <button onClick={() => void saveHere()} className={`${button} bg-action text-white hover:bg-action-hover`}>
              {t("Burada sürdür", "Carry on here")}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
