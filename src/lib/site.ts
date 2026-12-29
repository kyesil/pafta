/** The product's identity: name, version and links are defined only here. */
export const site = {
  name: "Pafta",
  version: "0.1.0",
  /** Public address. The landing pages name it too (canonical links, sitemap): change it there as well. */
  url: "https://pafta.yesil.dev",
  developer: { name: "yesil.dev", url: "https://yesil.dev" },
  source: "https://github.com/kyesil/pafta",
  license: { name: "GPL-3.0", url: "https://github.com/kyesil/pafta/blob/main/LICENSE" },
  issues: "https://github.com/kyesil/pafta/issues/new",
  /** /donate redirects to DONATE_URL and only records where the visitor came from. */
  donate: (from: "app" | "site") => `/donate?from=${from}`,
} as const;

export const FORMATS = [
  { id: "ncz", ext: ".ncz", name: "Netcad NCZ" },
  { id: "inp", ext: ".inp", name: "EPANET INP" },
  { id: "geojson", ext: ".geojson", name: "GeoJSON" },
  { id: "shp", ext: ".zip", name: "Shapefile" },
  { id: "kml", ext: ".kml / .kmz", name: "KML / KMZ" },
] as const;
