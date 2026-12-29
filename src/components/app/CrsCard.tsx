/**
 * Shown when a file does not name its coordinate system, or when the person opens it to correct
 * one. The drawing is already on the map; picking another system moves it at once, so the check is
 * "does it sit on the right streets?" rather than a question about EPSG codes. It can be answered
 * later: a system that was not confirmed stays marked as a guess.
 */
import { useState } from "react";
import { Check, CircleHelp, Focus, MapPinned, Satellite, X } from "lucide-react";
import { CRS_LIST, crsName, layersBounds } from "@/lib/formats/crs";
import { useLang, useT } from "@/lib/i18n";
import { changeCrs, LOCAL_EPSG } from "@/lib/project";
import { useStore } from "@/lib/store";
import { tip } from "./parts";

export default function CrsCard() {
  const question = useStore((s) => s.crsQuestions.find((q) => s.layers.some((l) => l.group === q.group)));
  // A new question starts with the guidance closed.
  return question ? <Card key={question.group} group={question.group} byPerson={question.asked === "user"} /> : null;
}

function Card({ group, byPerson }: { group: string; byPerson: boolean }) {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const info = useStore((s) => s.files[group]);
  const basemap = useStore((s) => s.basemap);
  const [unsure, setUnsure] = useState(false);
  const st = useStore.getState;
  if (!info) return null;
  const candidates = info.report?.crs.candidates ?? [];
  const rest = CRS_LIST.filter((c) => !candidates.includes(c.epsg));
  const named = info.report?.crs.source === "file";
  const button = "flex min-h-10 items-center gap-1.5 rounded-lg border border-line bg-sheet px-3 text-[13px] font-medium hover:bg-paper";

  return (
    <section
      aria-label={t("Koordinat sistemi", "Coordinate system")}
      className="thin-scroll pointer-events-auto max-h-[calc(100vh-var(--bar)-var(--map-bottom)-24px)] w-full max-w-[460px] overflow-y-auto rounded-xl bg-sheet p-4 shadow-2xl ring-2 ring-caution-line"
    >
      <div className="flex items-start gap-3">
        <MapPinned className="mt-0.5 shrink-0 text-blueprint" size={22} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-[15px] font-semibold">
              {byPerson ? t("Koordinat sistemini düzelt", "Correct the coordinate system") : t("Çizim doğru yerde mi?", "Is the drawing in the right place?")}
            </h2>
            {byPerson && (
              <button onClick={() => st().answerCrs(group)} className="-mr-2 -mt-2 flex h-10 w-10 items-center justify-center rounded-lg text-mute hover:bg-paper" aria-label={t("Kapat", "Close")}>
                <X size={15} />
              </button>
            )}
          </div>
          <p className="truncate text-[12.5px] text-mute" {...tip(group, undefined, { cut: true })}>
            {group}
          </p>
          <p className="mt-1.5 text-[13px] leading-snug text-mute">
            {byPerson
              ? t(
                  "Seçtiğin anda çizim yeni yerine taşınır. Yaptığın düzenlemeler korunur; Geri al eski yerine döndürür.",
                  "The drawing moves as soon as you choose. Your edits are kept; Undo puts it back.",
                )
              : t(
                  "Bu dosya koordinat sistemini söylemiyor. En olası olanı seçildi; çizim yanlış yerdeyse aşağıdan değiştir, harita hemen güncellenir.",
                  "This file does not name its coordinate system. The most likely one is chosen; if the drawing sits in the wrong place, change it below and the map updates at once.",
                )}
          </p>
          <select
            value={info.epsg}
            onChange={(e) => changeCrs(group, Number(e.target.value))}
            className="mt-3 w-full rounded-lg border border-line bg-paper px-2.5 py-2 text-[13.5px]"
            aria-label={t("Koordinat sistemi", "Coordinate system")}
          >
            {candidates.length > 0 && (
              <optgroup label={t("Bu koordinatlara uyanlar", "Systems that fit these coordinates")}>
                {candidates.map((c) => (
                  <option key={c} value={c}>
                    {crsName(c, lang)} · EPSG:{c}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label={t("Diğerleri", "Others")}>
              {rest.map((c) => (
                <option key={c.epsg} value={c.epsg}>
                  {crsName(c.epsg, lang)} · EPSG:{c.epsg}
                </option>
              ))}
              <option value={LOCAL_EPSG}>{t("Koordinat sistemi yok (şematik çizim)", "No coordinate system (schematic drawing)")}</option>
            </optgroup>
          </select>

          {unsure && (
            <div className="mt-3 rounded-lg bg-paper px-3 py-2.5 text-[12.5px] leading-snug">
              <p className="font-semibold">{t("Nasıl anlarsın?", "How to tell")}</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                <li>{t("Uydu görüntüsünü aç ve yaklaş. Hatlar sokakları izliyor mu?", "Turn on the satellite image and zoom in. Do the lines follow the streets?")}</li>
                <li>
                  {t(
                    "Çizim başka bir ilde ya da denizdeyse dilim yanlış: listeden aynı adlı sistemin başka TM'sini dene.",
                    "If it sits in another province or in the sea, the zone is wrong: try another TM of the same system in the list.",
                  )}
                </li>
                <li>
                  {t(
                    "Sokakların yaklaşık 200 m yanına düşüyorsa datum yanlış: TUREF yerine ED50'yi ya da tersini dene.",
                    "If it lies about 200 m beside the streets, the datum is wrong: try ED50 instead of TUREF, or the other way round.",
                  )}
                </li>
                <li>{t("Yine de belli olmuyorsa dosyayı gönderene sor: “ITRF96 mı ED50 mi, orta meridyen kaç?”", "Still unclear? Ask whoever sent the file: “ITRF96 or ED50, and which central meridian?”")}</li>
              </ul>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {basemap !== "satellite" && (
                  <button onClick={() => st().setBasemap("satellite")} className={button}>
                    <Satellite size={14} /> {t("Uydu görüntüsü", "Satellite image")}
                  </button>
                )}
                <button onClick={() => st().requestFit(layersBounds(st().layers.filter((l) => l.group === group)))} className={button}>
                  <Focus size={14} /> {t("Çizime yaklaş", "Zoom to the drawing")}
                </button>
              </div>
            </div>
          )}

          <div className="mt-3 flex flex-wrap justify-end gap-2">
            {!unsure ? (
              <button onClick={() => setUnsure(true)} className={button}>
                <CircleHelp size={15} /> {t("Emin değilim", "I am not sure")}
              </button>
            ) : (
              <button
                onClick={() => {
                  st().answerCrs(group, named ? undefined : "guess");
                  st().toast(
                    t("Koordinat sistemi kesinleşmedi. Katman panelinden dilediğin zaman düzeltebilirsin.", "The coordinate system is still open. You can correct it at any time from the layer panel."),
                  );
                }}
                className={button}
              >
                {t("Şimdilik böyle bırak", "Leave it for now")}
              </button>
            )}
            <button onClick={() => st().answerCrs(group, "user")} className="flex items-center gap-1.5 min-h-10 rounded-lg bg-action px-3.5 text-[13.5px] font-semibold text-white hover:bg-action-hover">
              <Check size={15} /> {t("Doğru yerde", "It is in the right place")}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
