/** Asked once when files are opened over a project: start a new one, or add to this one? */
import { FilePlus2, Layers } from "lucide-react";
import { useT } from "@/lib/i18n";
import { groupNames } from "@/lib/persist";
import { openFiles, projectLabel } from "@/lib/project";
import { useStore } from "@/lib/store";
import Dialog from "./Dialog";

export default function OpenDialog() {
  const t = useT();
  const files = useStore((s) => s.waiting);
  const layers = useStore((s) => s.layers);
  const previous = useStore((s) => s.previous);
  const current = projectLabel(groupNames(layers));
  const close = () => useStore.getState().setDialog(null);
  const go = (mode: "add" | "replace") => {
    close();
    void openFiles(files, mode);
  };

  return (
    <Dialog title={t("Nasıl açılsın?", "How should it open?")} onClose={close}>
      <div className="space-y-3 px-5 py-4">
        <p className="text-[13.5px] leading-snug text-mute">
          {t("Açılacak:", "To open:")} <span className="break-all font-semibold text-ink">{files.map((f) => f.name).join(", ")}</span>
        </p>
        <button data-autofocus onClick={() => go("replace")} className="flex w-full items-start gap-3 rounded-xl bg-action p-3.5 text-left text-white hover:bg-action-hover">
          <FilePlus2 size={19} className="mt-0.5 shrink-0" />
          <span>
            <span className="block text-[14.5px] font-semibold">{t("Yeni proje olarak aç", "Open as a new project")}</span>
            <span className="block text-[12.5px] leading-snug text-white/85">
              {t(`Şimdiki proje (${current}) saklanır; “Öncekine dön” ile geri gelir.`, `The current project (${current}) is kept; “Back to the previous one” brings it back.`)}
            </span>
          </span>
        </button>
        <button onClick={() => go("add")} className="flex w-full items-start gap-3 rounded-xl border border-line p-3.5 text-left hover:bg-paper">
          <Layers size={19} className="mt-0.5 shrink-0 text-blueprint" />
          <span>
            <span className="block text-[14.5px] font-semibold">{t("Bu projeye ekle", "Add to this project")}</span>
            <span className="block text-[12.5px] leading-snug text-mute">{t("Dosya, açık olanların yanına yeni katmanlar olarak gelir.", "The file joins the open ones as new layers.")}</span>
          </span>
        </button>
        {previous && (
          <p className="text-[12.5px] leading-snug text-mute">
            {t(
              `Yalnız bir önceki proje saklanır. Yeni proje açarsan şu an saklanan ${projectLabel(previous.names)} silinir.`,
              `Only one previous project is kept. A new project replaces the one kept now, ${projectLabel(previous.names)}.`,
            )}
          </p>
        )}
      </div>
    </Dialog>
  );
}
