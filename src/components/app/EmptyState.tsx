/** The first screen of the app: an invitation to drop a file, and a sample to try without one. */
import { FolderOpen, History } from "lucide-react";
import { useT } from "@/lib/i18n";
import { backToPrevious, openSample, projectLabel } from "@/lib/project";
import { useStore } from "@/lib/store";

export default function EmptyState({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const previous = useStore((s) => s.previous);
  const formats: [string, string][] = [
    ["Netcad NCZ", t("Netcad olmadan açılır; boru etiketleri hatlara taşınır.", "Opens without Netcad; pipe labels are moved onto the lines.")],
    ["EPANET INP", t("Düğüm, boru, pompa, vana, depo. Yeniden INP olarak çıkar.", "Junctions, pipes, pumps, valves, tanks. Exports back to INP.")],
    ["GeoJSON", t("Her tür geometri, öznitelikleriyle.", "Any geometry with its attributes.")],
    ["Shapefile", t(".shp, .dbf ve .prj'yi tek zip içinde bırak.", "Drop .shp, .dbf and .prj in one zip.")],
    ["KML / KMZ", t("Google Earth klasörleri katman olur.", "Google Earth folders become layers.")],
    ["DXF", t("Yalnız dışa aktarma: Netcad'e geri dönüş yolu.", "Export only: the way back into Netcad.")],
  ];
  return (
    <div className="grid-ozalit absolute inset-0 z-[5] flex items-center justify-center overflow-auto p-6 pt-24">
      <div className="w-full max-w-[640px] text-chalk">
        <h1 className="display text-[clamp(2rem,5vw,3.25rem)] font-bold leading-[1.02]">{t("Çizimini buraya bırak.", "Drop your drawing here.")}</h1>
        <p className="mt-4 max-w-[52ch] text-[16px] leading-relaxed text-chalk/80">
          {t(
            "Netcad NCZ, EPANET INP, GeoJSON, Shapefile (zip) ve KML / KMZ dosyaları açılır. Dosya bu bilgisayardan çıkmaz; her şey tarayıcında okunur.",
            "Netcad NCZ, EPANET INP, GeoJSON, zipped Shapefile and KML / KMZ files open here. The file never leaves this computer; everything is read in your browser.",
          )}
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <button onClick={onOpen} className="flex items-center gap-2 rounded-xl bg-signal px-5 py-3 text-[15px] font-semibold text-graphite hover:brightness-105">
            <FolderOpen size={18} />
            {t("Dosya seç", "Choose a file")}
          </button>
          <button onClick={() => void openSample("/samples/ornek-sebeke.inp", "ornek-sebeke.inp")} className="rounded-xl border border-chalk/35 px-5 py-3 text-[15px] font-medium hover:bg-white/10">
            {t("Örnek şebekeyi aç", "Open the sample network")}
          </button>
          <button
            onClick={() => {
              useStore.getState().addLayer("line");
              useStore.getState().setTool("line");
            }}
            className="rounded-xl border border-chalk/35 px-5 py-3 text-[15px] font-medium hover:bg-white/10"
          >
            {t("Boş sayfada çizmeye başla", "Start drawing on an empty sheet")}
          </button>
        </div>
        {previous && (
          <button onClick={() => void backToPrevious()} className="mt-4 flex items-center gap-2 text-left text-[14px] text-chalk/85 underline underline-offset-4 hover:text-chalk">
            <History size={16} className="shrink-0" />
            {t("Önceki projeye dön:", "Back to the previous project:")} {projectLabel(previous.names)}
          </button>
        )}

        <dl className="mt-10 grid grid-cols-2 gap-x-8 gap-y-4 border-t border-chalk/20 pt-6 text-[13.5px] sm:grid-cols-3">
          {formats.map(([k, v]) => (
            <div key={k}>
              <dt className="font-semibold text-signal">{k}</dt>
              <dd className="mt-0.5 leading-snug text-chalk/75">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
