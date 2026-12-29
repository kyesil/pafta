/** Draws the current view once more, off screen, at the size and sharpness of a printed sheet. */
import { Map as MlMap } from "maplibre-gl";
import type { Layer } from "./formats/types";
import { getInsets, getMap } from "./mapref";
import { addStyleLayers, layerCollection, styleOf } from "./mapstyle";
import type { Basemap } from "./store";
import { layerStyle } from "./style";

export interface Shot {
  url: string;
  /** Ground metres under one millimetre of paper. */
  metresPerMm: number;
  /** The basemap could not be loaded; only the drawing is there. */
  bare: boolean;
}

const PX_PER_MM = 96 / 25.4;
/** About 240 dots per inch. */
const SHARP = 2.5;
const PATIENCE = 20_000;

/** The corners of the part of the map that no panel covers. */
export function viewBounds(): [number, number, number, number] | null {
  const map = getMap();
  if (!map) return null;
  const { clientWidth: w, clientHeight: h } = map.getContainer();
  const i = getInsets();
  const a = map.unproject([i.left, i.top]), b = map.unproject([w - i.right, h - i.bottom]);
  return [Math.min(a.lng, b.lng), Math.min(a.lat, b.lat), Math.max(a.lng, b.lng), Math.max(a.lat, b.lat)];
}

export async function shootMap(opts: { width: number; height: number; bounds: [number, number, number, number]; layers: Layer[]; basemap: Basemap | "paper"; signal: AbortSignal }): Promise<Shot> {
  const { width, height, bounds, layers, signal } = opts;
  const paper = { ...(styleOf("blueprint") as object), layers: [{ id: "bg", type: "background", paint: { "background-color": "#ffffff" } }] } as Exclude<ReturnType<typeof styleOf>, string>;
  const box = document.createElement("div");
  box.style.cssText = `position:fixed;left:-20000px;top:0;width:${Math.round(width * PX_PER_MM)}px;height:${Math.round(height * PX_PER_MM)}px`;
  document.body.appendChild(box);
  let bare = opts.basemap === "paper";
  const map = new MlMap({
    container: box,
    style: bare ? paper : styleOf(opts.basemap as Basemap),
    bounds: [bounds[0], bounds[1], bounds[2], bounds[3]],
    fitBoundsOptions: { padding: 0 },
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    pixelRatio: SHARP,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  try {
    await new Promise<void>((done, fail) => {
      const late = setTimeout(done, PATIENCE);
      const over = (run: () => void) => () => {
        clearTimeout(late);
        run();
      };
      signal.addEventListener("abort", over(() => fail(new DOMException("aborted", "AbortError"))));
      let drawn = false;
      map.on("style.load", () => {
        for (const l of [...layers].reverse()) {
          map.addSource(`s-${l.id}`, { type: "geojson", data: layerCollection(l), tolerance: 0.2 });
          addStyleLayers(map, l, layerStyle(l).color, opts.basemap === "paper" ? "light" : opts.basemap);
        }
        drawn = true;
        map.once("idle", over(done));
      });
      map.on("error", () => {
        // Without the basemap's style (offline) the drawing still prints, on white.
        if (drawn || bare) return;
        bare = true;
        map.setStyle(paper);
      });
    });
    const blob = await new Promise<Blob | null>((ok) => map.getCanvas().toBlob(ok, "image/png"));
    if (!blob) throw new Error("canvas");
    const lat = (map.getCenter().lat * Math.PI) / 180;
    const metresPerPx = (40_075_016.686 * Math.cos(lat)) / (512 * 2 ** map.getZoom());
    return { url: URL.createObjectURL(blob), metresPerMm: metresPerPx * PX_PER_MM, bare: bare && opts.basemap !== "paper" };
  } finally {
    map.remove();
    box.remove();
  }
}

/** A round length whose bar is between 25 and 62 mm long, in the units given per millimetre. */
export function scaleLength(perMm: number): number {
  const most = perMm * 62;
  const step = 10 ** Math.floor(Math.log10(most));
  return [5, 2, 1].map((k) => k * step).find((n) => n <= most)!;
}
