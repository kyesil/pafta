/** Colouring a layer by one of its fields: categories for text, a ramp for numbers. */
import type { Layer, PropValue } from "./formats/types";
import { fmt, useLang } from "./i18n";

export interface LegendItem {
  label: string;
  color: string;
}

export interface LayerStyle {
  /** A MapLibre expression, or a plain colour when the layer has no style field. */
  color: unknown;
  legend: LegendItem[];
  numeric: boolean;
}

const CATEGORY = ["#1470d6", "#e0a100", "#c2452d", "#1f9d7a", "#7a5cd6", "#d6468f", "#0f8b8d", "#8a6d3b", "#5b6ee1", "#4f6d1f", "#b3541e"];
/** Light to dark through water blues into the marker yellow's opposite: thin pipes pale, mains dark. */
const RAMP = ["#9bd3f5", "#4aa8ea", "#1470d6", "#143f9e", "#2a1a6e"];
const OTHER = "#8a949b";

const cache = new WeakMap<object, Map<string, LayerStyle>>();

function isNumber(v: PropValue): boolean {
  return typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v.replace(",", "."))));
}

export function layerStyle(layer: Layer): LayerStyle {
  const field = layer.styleField;
  if (!field) return { color: layer.color, legend: [], numeric: false };
  let perArray = cache.get(layer.features);
  if (!perArray) cache.set(layer.features, (perArray = new Map()));
  // The legend holds numbers as the language writes them.
  const cacheKey = `${useLang.getState().lang}:${field}`;
  const hit = perArray.get(cacheKey);
  if (hit) return hit;

  const counts = new Map<string, number>();
  const nums: number[] = [];
  let numeric = true;
  for (const f of layer.features) {
    const v = f.properties[field];
    if (v == null || v === "") continue;
    if (numeric && isNumber(v)) nums.push(typeof v === "number" ? v : Number(String(v).replace(",", ".")));
    else numeric = false;
    const k = String(v);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }

  let style: LayerStyle;
  if (numeric && nums.length && counts.size > CATEGORY.length) {
    // Breaks at quantiles, so a few very large values do not flatten the rest.
    nums.sort((a, b) => a - b);
    const q = (p: number) => nums[Math.min(nums.length - 1, Math.floor(p * (nums.length - 1)))];
    const stops = [...new Set([q(0), q(0.25), q(0.5), q(0.75), q(1)])];
    if (stops.length < 2) {
      style = { color: RAMP[2], legend: [{ label: String(stops[0]), color: RAMP[2] }], numeric: true };
    } else {
      const expr: unknown[] = ["interpolate", ["linear"], ["to-number", ["get", field], stops[0]]];
      const legend: LegendItem[] = [];
      stops.forEach((s, i) => {
        const c = RAMP[Math.round((i / (stops.length - 1)) * (RAMP.length - 1))];
        expr.push(s, c);
        legend.push({ label: fmt(s, 2), color: c });
      });
      style = { color: expr, legend, numeric: true };
    }
  } else if (counts.size) {
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    // Numbers read better in their own order than by how common they are.
    const shown = top.slice(0, CATEGORY.length);
    if (numeric) shown.sort((a, b) => Number(a[0]) - Number(b[0]));
    const expr: unknown[] = ["match", ["to-string", ["get", field]]];
    const legend: LegendItem[] = [];
    shown.forEach(([k, n], i) => {
      expr.push(k, CATEGORY[i]);
      legend.push({ label: `${k} (${fmt(n)})`, color: CATEGORY[i] });
    });
    expr.push(OTHER);
    if (top.length > shown.length) legend.push({ label: `+${top.length - shown.length}`, color: OTHER });
    style = { color: expr, legend, numeric };
  } else {
    style = { color: layer.color, legend: [], numeric: false };
  }
  perArray.set(cacheKey, style);
  return style;
}
