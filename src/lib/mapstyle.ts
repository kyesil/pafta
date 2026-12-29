/** How layers look on a map: shared by the map on screen and the one drawn for the printer. */
import type { Map as MlMap, StyleSpecification } from "maplibre-gl";
import type { Feature, FeatureCollection } from "geojson";
import type { Feat, Layer } from "./formats/types";
import type { Basemap } from "./store";

const FONT = ["Noto Sans Regular"];
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
/** The dimming of other layers fades, unless the person asked for less motion. */
const FADE = { duration: typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 180 };

const BLUEPRINT: StyleSpecification = {
  version: 8,
  glyphs: GLYPHS,
  sources: {},
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#123a6b" } }],
};

const SATELLITE: StyleSpecification = {
  version: 8,
  glyphs: GLYPHS,
  sources: {
    sat: {
      type: "raster",
      tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Esri, Maxar, Earthstar Geographics",
    },
  },
  layers: [{ id: "sat", type: "raster", source: "sat" }],
};

export function styleOf(b: Basemap): StyleSpecification | string {
  if (b === "blueprint") return BLUEPRINT;
  if (b === "satellite") return SATELLITE;
  return `https://tiles.openfreemap.org/styles/${b === "dark" ? "dark" : "positron"}`;
}

/**
 * Colours of what is drawn over the map, chosen by the basemap and not by the theme of the panels.
 * A selection is a cyan line in a casing as far from the ground as can be: it reads by its casing
 * even where a layer has the same cyan.
 */
export function overlayColors(b: Basemap) {
  return b === "light"
    ? { onDark: false, ink: "#0e2a3b", halo: "#ffffff", casing: "#0b1c2b", select: "#2fd9f7" }
    : { onDark: true, ink: "#ffffff", halo: "#0b1c2b", casing: "#ffffff", select: "#0092b3" };
}

function toFeature(f: Feat, layerId: string): Feature {
  return { type: "Feature", id: f.id, geometry: f.geometry, properties: { ...f.properties, _id: f.id, _l: layerId } };
}

export function layerCollection(l: Layer): FeatureCollection {
  return { type: "FeatureCollection", features: l.features.map((f) => toFeature(f, l.id)) };
}

/** Ids of the style layers that draw one data layer; the first one is the one that is clicked. */
export function styleIds(l: Layer): string[] {
  const p = `d-${l.id}`;
  if (l.kind === "line") return [`${p}-line`, `${p}-label`];
  if (l.kind === "polygon") return [`${p}-fill`, `${p}-edge`, `${p}-label`];
  if (l.kind === "text") return [`${p}-text`];
  return [`${p}-pt`, `${p}-label`];
}

/** Steps a layer back while something in another one is selected. */
export function dimLayer(map: MlMap, l: Layer, dim: boolean): void {
  const k = dim ? 0.38 : 1;
  const set = (id: string, props: Record<string, number>) => {
    if (map.getLayer(id)) for (const [name, v] of Object.entries(props)) map.setPaintProperty(id, name as "line-opacity", v);
  };
  const p = `d-${l.id}`;
  set(`${p}-line`, { "line-opacity": k });
  set(`${p}-fill`, { "fill-opacity": 0.22 * k });
  set(`${p}-edge`, { "line-opacity": k });
  set(`${p}-pt`, { "circle-opacity": k, "circle-stroke-opacity": k });
  set(`${p}-text`, { "text-opacity": k });
  set(`${p}-label`, { "text-opacity": k });
}

/** Writing keeps its layer's hue, made lighter or darker only when it would sink into this basemap. */
function textColorOn(color: unknown, onDark: boolean): unknown {
  const part = (i: number) => ["at", i, ["var", "c"]];
  const luma = ["+", ["*", 0.299, part(0)], ["*", 0.587, part(1)], ["*", 0.114, part(2)]];
  const shift = (i: number) => (onDark ? ["+", ["*", 0.35, part(i)], 165] : ["*", 0.4, part(i)]);
  const sinks = onDark ? ["<", luma, 140] : [">", luma, 150];
  return ["let", "c", ["to-rgba", ["to-color", color]], ["case", sinks, ["rgb", shift(0), shift(1), shift(2)], ["to-color", color]]];
}

export function addStyleLayers(map: MlMap, l: Layer, color: unknown, basemap: Basemap): void {
  const over = overlayColors(basemap);
  const src = `s-${l.id}`;
  const vis = l.visible ? "visible" : "none";
  const p = `d-${l.id}`;
  const c = color as string;
  const label = l.labelField
    ? {
        "text-field": ["to-string", ["get", l.labelField]] as unknown as string,
        "text-font": FONT,
        "text-size": 11.5,
        "text-max-width": 12,
        visibility: vis,
      }
    : null;
  const labelPaint = { "text-color": over.ink, "text-halo-color": over.halo, "text-halo-width": 1.6, "text-opacity-transition": FADE };

  if (l.kind === "line") {
    map.addLayer({
      id: `${p}-line`,
      type: "line",
      source: src,
      layout: { "line-cap": "round", "line-join": "round", visibility: vis },
      paint: { "line-color": c, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.9, 13, 1.6, 17, 3.2], "line-opacity-transition": FADE },
    } as Parameters<MlMap["addLayer"]>[0]);
    if (label)
      map.addLayer({
        id: `${p}-label`,
        type: "symbol",
        source: src,
        minzoom: 14,
        layout: { ...label, "symbol-placement": "line-center", "text-offset": [0, -0.7] },
        paint: labelPaint,
      } as Parameters<MlMap["addLayer"]>[0]);
  } else if (l.kind === "polygon") {
    map.addLayer({ id: `${p}-fill`, type: "fill", source: src, layout: { visibility: vis }, paint: { "fill-color": c, "fill-opacity": 0.22, "fill-opacity-transition": FADE } } as Parameters<MlMap["addLayer"]>[0]);
    map.addLayer({ id: `${p}-edge`, type: "line", source: src, layout: { visibility: vis }, paint: { "line-color": c, "line-width": 1.4, "line-opacity-transition": FADE } } as Parameters<MlMap["addLayer"]>[0]);
    if (label) map.addLayer({ id: `${p}-label`, type: "symbol", source: src, minzoom: 13, layout: label, paint: labelPaint } as Parameters<MlMap["addLayer"]>[0]);
  } else if (l.kind === "text") {
    map.addLayer({
      id: `${p}-text`,
      type: "symbol",
      source: src,
      minzoom: 14.5,
      layout: {
        "text-field": ["to-string", ["get", l.labelField ?? "text"]],
        "text-font": FONT,
        "text-size": ["interpolate", ["linear"], ["zoom"], 14.5, 9.5, 18, 13],
        "text-rotate": ["-", 0, ["to-number", ["get", "angle"], 0]],
        "text-rotation-alignment": "map",
        "text-anchor": "bottom-left",
        "text-allow-overlap": false,
        "text-padding": 1,
        visibility: vis,
      },
      paint: { "text-color": textColorOn(color, over.onDark), "text-halo-color": over.halo, "text-halo-width": 1.2, "text-opacity-transition": FADE },
    } as Parameters<MlMap["addLayer"]>[0]);
  } else {
    map.addLayer({
      id: `${p}-pt`,
      type: "circle",
      source: src,
      layout: { visibility: vis },
      paint: {
        "circle-color": c,
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 1.6, 13, 3, 17, 6],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 11, 0, 14, 1.2],
        "circle-opacity-transition": FADE,
        "circle-stroke-opacity-transition": FADE,
      },
    } as Parameters<MlMap["addLayer"]>[0]);
    if (label)
      map.addLayer({
        id: `${p}-label`,
        type: "symbol",
        source: src,
        minzoom: 15,
        layout: { ...label, "text-offset": [0, 0.9], "text-anchor": "top" },
        paint: labelPaint,
      } as Parameters<MlMap["addLayer"]>[0]);
  }
}
