/** About and Shortcuts dialogs. */
import { useState } from "react";
import { ChevronRight, ExternalLink, Heart } from "lucide-react";
import { useT } from "@/lib/i18n";
import { site } from "@/lib/site";
import { useStore } from "@/lib/store";
import { Logo } from "@/components/Logo";
import Dialog from "./Dialog";
import { Kbd } from "./parts";

// ---------------------------------------------------------------------------------------------- about

const COMPONENTS: [string, string, string][] = [
  ["MapLibre GL JS", "BSD-3-Clause", "https://maplibre.org"],
  ["React", "MIT", "https://react.dev"],
  ["proj4js", "MIT", "https://proj4js.org"],
  ["shpjs", "MIT", "https://github.com/calvinmetcalf/shapefile-js"],
  ["@tmcw/togeojson", "BSD-2-Clause", "https://github.com/placemark/togeojson"],
  ["fflate", "MIT", "https://github.com/101arrowz/fflate"],
  ["Zustand", "MIT", "https://github.com/pmndrs/zustand"],
  ["idb-keyval", "Apache-2.0", "https://github.com/jakearchibald/idb-keyval"],
  ["Lucide", "ISC", "https://lucide.dev"],
  ["Archivo, Instrument Sans", "OFL-1.1", "https://fontsource.org"],
  ["OpenFreeMap, OpenStreetMap", "ODbL", "https://openfreemap.org"],
];

export function AboutDialog() {
  const t = useT();
  const lang = t("tr", "en");
  const [components, setComponents] = useState(false);
  const close = () => useStore.getState().setDialog(null);

  const link = (label: string, value: string, url: string) => (
    <a href={url} target="_blank" rel="noopener noreferrer" className="flex min-h-[50px] items-center justify-between gap-3 border-b border-line/70 px-4 py-2 last:border-0 hover:bg-paper">
      <span className="text-[14.5px]">{label}</span>
      <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-water">
        {value} <ExternalLink size={14} />
      </span>
    </a>
  );

  return (
    <Dialog title={t("Hakkında", "About")} onClose={close}>
      <div className="space-y-4 px-5 py-5">
        <div>
          <Logo className="h-11 text-[26px]" />
          <p className="mt-1.5 text-[13.5px] text-mute">{t(`Sürüm ${site.version}`, `Version ${site.version}`)}</p>
        </div>
        <p className="text-[14.5px] leading-relaxed">
          {t(
            "Netcad NCZ, EPANET INP, GeoJSON, Shapefile ve KML dosyalarını açan, düzenleyen ve dışa aktaran açık kaynak bir uygulama. Dosyalar cihazında okunur, hiçbir yere yüklenmez.",
            "An open-source app that opens, edits and exports Netcad NCZ, EPANET INP, GeoJSON, Shapefile and KML files. Files are read on your device and uploaded nowhere.",
          )}
        </p>

        <div className="rounded-xl border border-line p-4">
          <p className="text-[13.5px] leading-snug text-mute">
            {t("Uygulama ücretsiz ve reklamsız. Beğendiysen geliştirilmesine destek olabilirsin.", "The app is free and has no ads. If you like it, you can support its development.")}
          </p>
          <a href={site.donate("app")} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-2 rounded-lg border border-line px-4 py-2 text-[14px] font-semibold hover:bg-paper">
            <Heart size={16} className="fill-[#e0245e] text-[#e0245e]" />
            {t("Destek ol", "Support")}
          </a>
        </div>

        <div className="overflow-hidden rounded-xl border border-line">
          {link(t("Geliştirici", "Developer"), site.developer.name, site.developer.url)}
          {link(t("Kaynak kodu", "Source code"), "GitHub", site.source)}
          {link(t("Lisans", "License"), site.license.name, site.license.url)}
          {link(t("Hata bildir veya özellik iste", "Report a bug or request a feature"), "GitHub", site.issues)}
          {link(t("Gizlilik", "Privacy"), t("Oku", "Read"), lang === "tr" ? "/gizlilik/" : "/en/privacy/")}
          <button onClick={() => setComponents(!components)} className="flex min-h-[50px] w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-paper" aria-expanded={components}>
            <span>
              <span className="block text-[14.5px]">{t("Açık kaynak bileşenler", "Open-source components")}</span>
              <span className="block text-[12.5px] text-mute">{t("MapLibre, proj4js ve diğer kitaplıklar", "MapLibre, proj4js and other libraries")}</span>
            </span>
            <ChevronRight size={17} className={`text-mute transition-transform ${components ? "rotate-90" : ""}`} />
          </button>
          {components && (
            <ul className="border-t border-line/70 bg-paper/60 px-4 py-2 text-[13px]">
              {COMPONENTS.map(([n, lic, url]) => (
                <li key={n} className="flex justify-between gap-3 py-1">
                  <a href={url} target="_blank" rel="noopener noreferrer" className="underline decoration-line underline-offset-2 hover:decoration-ink">
                    {n}
                  </a>
                  <span className="text-mute">{lic}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="text-[13.5px] leading-snug text-mute">
          {t(
            "NCZ okuyucusu Netcad'in yayımlamadığı bir biçimi tersine çözerek yazıldı ve Netcad ile bir bağı yoktur. Okunan çizimi, özellikle çap ve malzeme eşleştirmelerini, kullanmadan önce asıl dosyayla karşılaştır.",
            "The NCZ reader was written by working out a format Netcad does not publish, and is not affiliated with Netcad. Check a drawing read this way against the original before relying on it, the diameter and material matches above all.",
          )}
        </p>
        <p className="text-[13.5px] text-mute">{t("Birlikte geliştiren: Claude", "Built together with: Claude")}</p>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------- shortcuts

export function ShortcutsDialog() {
  const t = useT();
  const rows: [string, string][] = [
    ["V", t("Seç ve düzenle", "Select and edit")],
    ["P", t("Nokta çiz", "Draw a point")],
    ["L", t("Çizgi çiz", "Draw a line")],
    ["A", t("Alan çiz", "Draw an area")],
    ["M", t("Ölç", "Measure")],
    ["S", t("Yakalamayı aç / kapat", "Snapping on / off")],
    ["T", t("Öznitelik tablosu", "Attribute table")],
    ["Enter", t("Çizimi bitir", "Finish the drawing")],
    ["Backspace", t("Son köşeyi geri al (çizerken)", "Remove the last vertex (while drawing)")],
    ["Esc", t("Çizimi iptal et, seçimi bırak", "Cancel the drawing, clear the selection")],
    ["Delete", t("Seçili köşeyi ya da nesneyi sil", "Delete the selected vertex or feature")],
    [t("Sağ tık", "Right-click"), t("Köşeyi sil", "Remove the vertex")],
    ["Shift + " + t("tık", "click"), t("Seçime ekle ya da çıkar", "Add to or remove from the selection")],
    ["Alt + " + t("sürükle", "drag"), t("Yakalamadan ve bağlı uçları taşımadan düzenle", "Edit without snapping or moving connected ends")],
    ["Ctrl + Z / Y", t("Geri al / yinele", "Undo / redo")],
    ["Ctrl + F", t("Projede bul", "Find in the project")],
    ["Ctrl + O", t("Dosya aç", "Open a file")],
    ["Ctrl + S", t("Dışa aktar", "Export")],
    ["Ctrl + P", t("Yazdır", "Print")],
    ["?", t("Bu liste", "This list")],
  ];
  return (
    <Dialog title={t("Klavye kısayolları", "Keyboard shortcuts")} onClose={() => useStore.getState().setDialog(null)}>
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-5 gap-y-2 px-5 py-4 text-[13.5px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>
              <Kbd>{k}</Kbd>
            </dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
