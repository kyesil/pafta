/** The file report: what was read, in which coordinate system, what was not, and what that means later. */
import { crsName } from "@/lib/formats/crs";
import { FORMAT_NOTES, openWarnings, type CrsHow } from "@/lib/formats/report";
import type { LayerKind, Msg } from "@/lib/formats/types";
import { useT, type T } from "@/lib/i18n";
import { groupNames } from "@/lib/persist";
import { isDrawn, LOCAL_EPSG } from "@/lib/project";
import { useStore, type FileInfo } from "@/lib/store";
import { Caution } from "./parts";
import Dialog from "./Dialog";

/** The coordinate system of a file in words. */
export function crsText(epsg: number, t: T): string {
  return epsg === LOCAL_EPSG ? t("koordinat sistemi yok", "no coordinate system") : crsName(epsg, t("tr", "en") as "tr" | "en");
}

function howText(how: CrsHow | undefined, info: FileInfo, t: T): string {
  if (how === "sample") return t("Dosyada yazmıyor; Pafta'nın kendi örneği olduğu için biliniyor.", "Not named in the file; it is known because this is Pafta's own sample.");
  if (how === "user") return t("Sen seçtin ya da onayladın.", "You chose or confirmed it.");
  if (how === "guess") return t("Dosyada yazmıyor; koordinatlardan tahmin edildi ve henüz onaylanmadı.", "Not named in the file; guessed from the coordinates and not confirmed yet.");
  if (how === "unknown") return t("Dosyada yazmıyor ve anlaşılamadı; çizim kendi birimleriyle gösteriliyor.", "Not named in the file and not recognised; the drawing is shown in its own units.");
  if (how === "lonlat") return t("Dosyada yazmıyor; koordinatlar enlem / boylam aralığında.", "Not named in the file; the coordinates are in the range of latitude / longitude.");
  if (info.format === "kml") return t("KML her zaman WGS 84'tür.", "KML is always WGS 84.");
  if (info.format === "shp") return t("Dosyanın .prj'sinden okundu ve WGS 84'e çevrildi.", "Read from the file's .prj and converted to WGS 84.");
  return t("Dosyada yazıyor.", "Named in the file.");
}

export default function ReportDialog() {
  const t = useT();
  const layers = useStore((s) => s.layers);
  const files = useStore((s) => s.files);
  const asked = useStore((s) => s.reportGroup);
  const st = useStore.getState;
  const groups = groupNames(layers).filter((g) => files[g] && !isDrawn(g, files[g]));
  const group = asked && groups.includes(asked) ? asked : groups[0];
  const info = files[group];
  if (!info) return null;
  const { report } = info;
  const warnings = openWarnings(report, info.crsHow);
  const notes = FORMAT_NOTES[info.format];
  const kinds: [LayerKind, string][] = [
    ["line", t("çizgi", "lines")],
    ["point", t("nokta", "points")],
    ["polygon", t("alan", "areas")],
    ["text", t("yazı", "texts")],
  ];
  const found = report?.crs;

  return (
    <Dialog title={t("Dosya raporu", "File report")} onClose={() => st().setDialog(null)} wide>
      <div className="space-y-5 px-5 py-4 text-[13.5px] leading-snug">
        {groups.length > 1 ? (
          <select value={group} onChange={(e) => st().openReport(e.target.value)} className="w-full rounded-lg border border-line bg-paper px-2.5 py-2 font-semibold" aria-label={t("Dosya", "File")}>
            {groups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        ) : (
          <p className="break-all text-[14.5px] font-semibold">{group}</p>
        )}

        <Section title={t("Okunanlar", "What was read")}>
          {report ? (
            <p className="tabular-nums">
              {info.format.toUpperCase()} · {report.layers.toLocaleString(t("tr-TR", "en-US"))} {t("katman", "layers")}
              {kinds.map(([k, name]) => (report.counts[k] ? ` · ${report.counts[k].toLocaleString(t("tr-TR", "en-US"))} ${name}` : ""))}
            </p>
          ) : (
            <p className="text-mute">{t("Bu dosya raporlar gelmeden önce açılmış. Ayrıntı için dosyayı yeniden aç.", "This file was opened before reports existed. Open it again for the details.")}</p>
          )}
        </Section>

        <Section title={t("Koordinat sistemi", "Coordinate system")}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p>
                {crsText(info.epsg, t)}
                {info.epsg !== LOCAL_EPSG && ` · EPSG:${info.epsg}`}
              </p>
              {report && <p className="text-mute">{howText(info.crsHow, info, t)}</p>}
              {found?.epsg != null && found.epsg !== info.epsg && info.crsHow !== "sample" && (
                <p className="text-mute">
                  {found.source === "file" ? t("Dosyada yazan:", "Named in the file:") : t("İlk tahmin:", "First guess:")} {crsText(found.epsg, t)} · EPSG:{found.epsg}
                </p>
              )}
            </div>
            <button onClick={() => st().askCrs(group)} className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-[13px] font-medium hover:bg-paper">
              {t("Değiştir", "Change")}
            </button>
          </div>
        </Section>

        {report && (
          <Section title={warnings.length ? `${t("Uyarılar", "Warnings")} (${warnings.length})` : t("Uyarılar", "Warnings")}>
            {warnings.length ? (
              <Caution>
                <ul className="space-y-2">
                  {warnings.map((w) => (
                    <li key={w.tr}>{t(w.tr, w.en)}</li>
                  ))}
                </ul>
              </Caution>
            ) : (
              <p className="text-mute">{t("Bu dosya okunurken bir sorun çıkmadı.", "Nothing went wrong while this file was read.")}</p>
            )}
          </Section>
        )}

        <Section title={t("Bu biçimin sınırları", "Limits of this format")}>
          <Notes list={notes.limits} t={t} />
        </Section>
        <Section title={t("Dışa aktarırken", "When you export")}>
          <Notes list={notes.exports} t={t} />
        </Section>
      </div>
    </Dialog>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-[13px] font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Notes({ list, t }: { list: Msg[]; t: T }) {
  return (
    <ul className="list-disc space-y-1 pl-4">
      {list.map((m) => (
        <li key={m.tr}>{t(m.tr, m.en)}</li>
      ))}
    </ul>
  );
}
