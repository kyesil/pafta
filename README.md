# Pafta

Netcad NCZ, EPANET INP, GeoJSON, Shapefile ve KML/KMZ dosyalarını tarayıcıda açan, düzenleyen ve dışa aktaran açık kaynak uygulama. Dosyalar cihazda işlenir; sunucuya hiçbir şey yüklenmez.

A free, open-source web app that opens, edits and converts Netcad NCZ, EPANET INP, GeoJSON, Shapefile and KML/KMZ files in the browser. Files never leave the device.

## Yapı

| Yol | Ne |
|---|---|
| `index.html`, `en/`, `gizlilik/` | Tanıtım sayfaları: düz HTML, çatı yok |
| `app/index.html`, `src/` | Uygulama: React tek sayfa uygulaması (`/app/`) |
| `src/lib/formats/` | Okuyucular ve yazıcılar (NCZ, INP, GeoJSON, Shapefile, KML, DXF, CSV), koordinat dönüşümleri |
| `src/components/app/` | Harita, katman paneli, öznitelik tablosu, pencereler |
| `public/` | Örnek veriler, `robots.txt`, `sitemap.xml`, `llms.txt` |
| `tests/` | Biçim testleri (vitest) |

Sunucu yok. `/donate` yönlendirmesi `vercel.json` içindedir.

## Geliştirme

```bash
npm install --legacy-peer-deps
npm run dev        # http://localhost:5173  (uygulama: /app/)
npm test           # biçim testleri
npm run build      # dist/
```

Gerçek dosya testi yalnızca `PAFTA_REAL_NCZ` bir NCZ dosyasını gösterdiğinde çalışır.

## Yayınlama (Vercel)

Depoyu Vercel'e bağlamak yeter; `vercel.json` derleme komutunu ve çıktı klasörünü tanımlar. Alan adı değişirse `https://pafta.yesil.dev` geçen yerleri güncelle: `index.html`, `en/index.html`, gizlilik sayfaları, `public/sitemap.xml`, `public/robots.txt`, `public/llms.txt`, `src/lib/site.ts`.

## Biçimler

| Biçim | Okur | Yazar | Not |
|---|---|---|---|
| Netcad NCZ | evet | hayır | Biçim yayımlanmış değil; Netcad 8 dosyalarından çözüldü. Çizgi, nokta, yazı okunur; blok ve çoklu çizgi okunmaz. |
| EPANET INP | evet | evet | Ayrıştırılmayan bölümler olduğu gibi korunur. |
| GeoJSON | evet | evet | |
| Shapefile (zip) | evet | evet | |
| KML / KMZ | evet | KML | |
| DXF (R12) | hayır | evet | Netcad'e geri dönüş yolu. |
| CSV | hayır | evet | Öznitelik tablosu. |

## Lisans

[GPL-3.0](LICENSE). Pafta'nın Netcad ile bir bağı yoktur.
