/**
 * Find across the whole project: ids, attribute values and layer names.
 *
 * Every feature gets one folded string of its values, built on first use and kept as long as its
 * attributes do not change. A search is a pass over those strings in short slices, so typing and
 * the map stay responsive with a hundred thousand features.
 */
import type { Feat, Layer, Props } from "./formats/types";
import { foldAscii } from "./formats/util";
import { layerLabel } from "./names";

/** Lower case without accents: "İÇME", "ıçme" and "icme" are one. */
export function fold(text: string): string {
  return (/^[\x00-\x7f]*$/.test(text) ? text : foldAscii(text)).toLowerCase();
}

/** Fields that name a feature, best first; a hit in one of them ranks above the other fields. */
const ID_FIELDS = ["id", "ID", "Id", "AD", "ad", "Ad", "name", "NAME", "Name"];
const SEP = "\u0001";

function fieldOrder(p: Props): string[] {
  const own = ID_FIELDS.find((k) => p[k] != null && p[k] !== "");
  const keys = Object.keys(p).filter((k) => k !== own && p[k] != null && p[k] !== "");
  return own ? [own, ...keys] : keys;
}

const folded = new WeakMap<Props, string>();
/** "␁id␁value␁value␁"; the first value is empty when nothing names the feature. */
function haystack(p: Props): string {
  let s = folded.get(p);
  if (s === undefined) {
    const keys = fieldOrder(p);
    if (!ID_FIELDS.includes(keys[0])) s = SEP;
    else s = "";
    for (const k of keys) s += SEP + fold(String(p[k]));
    s += SEP;
    folded.set(p, s);
  }
  return s;
}

export interface Hit {
  layerId: string;
  featId: string;
  /** The attribute that matched, and its value. */
  field: string;
  value: string;
  /** What the feature is called, when another field matched. */
  name?: string;
}

export interface Found {
  layers: Layer[];
  hits: Hit[];
  /** Every matching feature, also those beyond the ones in `hits`. */
  total: number;
}

const RANKS = 7;

/** 0 the id itself, 1 an id that starts so, 2 inside an id, 3 a whole value, 4 the start of a value, 5 inside a value, 6 all words somewhere; -1 none. */
function rank(hay: string, q: string, words: string[]): number {
  if (hay.includes(q)) {
    if (hay.startsWith(SEP + q + SEP)) return 0;
    if (hay.startsWith(SEP + q)) return 1;
    if (hay.indexOf(q) < hay.indexOf(SEP, 1)) return 2;
    if (hay.includes(SEP + q + SEP)) return 3;
    return hay.includes(SEP + q) ? 4 : 5;
  }
  return words.length > 1 && words.every((w) => hay.includes(w)) ? 6 : -1;
}

function matched(f: Feat, r: number, q: string, words: string[]): Pick<Hit, "field" | "value" | "name"> {
  const fits = (v: string) => (r === 0 || r === 3 ? v === q : r === 1 || r === 4 ? v.startsWith(q) : v.includes(q));
  const keys = fieldOrder(f.properties);
  if (r === 6) {
    // The field that holds every word, else the field of each word.
    const has = (k: string, w: string) => fold(String(f.properties[k])).includes(w);
    const one = keys.find((k) => words.every((w) => has(k, w)));
    const used = one ? [one] : [...new Set(words.flatMap((w) => keys.find((k) => has(k, w)) ?? []))];
    const name = ID_FIELDS.includes(keys[0]) && !used.includes(keys[0]) ? String(f.properties[keys[0]]) : undefined;
    return { field: used.join(", "), value: used.map((k) => String(f.properties[k])).join(" · "), name };
  }
  const field = keys.find((k) => fits(fold(String(f.properties[k])))) ?? "";
  const name = ID_FIELDS.includes(keys[0]) && field !== keys[0] ? String(f.properties[keys[0]]) : undefined;
  return { field, value: String(f.properties[field] ?? ""), name };
}

/** Runs one search; yields now and then so the caller can let the page breathe. */
export function* searchSteps(layers: Layer[], query: string, limit = 200): Generator<void, Found> {
  let q = fold(query.trim());
  if (!q) return { layers: [], hits: [], total: 0 };
  // "110,5" as written in Turkish; numbers are held with a point.
  if (/^\d+,\d+$/.test(q)) q = q.replace(",", ".");
  const words = q.split(/\s+/);
  const byRank: { l: Layer; f: Feat }[][] = Array.from({ length: RANKS }, () => []);
  let total = 0;
  let n = 0;
  for (const l of layers)
    for (const f of l.features) {
      if (++n % 1000 === 0) yield;
      const r = rank(haystack(f.properties), q, words);
      if (r < 0) continue;
      total += 1;
      if (byRank[r].length < limit) byRank[r].push({ l, f });
    }
  const hits: Hit[] = [];
  for (let r = 0; r < RANKS; r++)
    for (const { l, f } of byRank[r]) {
      if (hits.length === limit) break;
      hits.push({ layerId: l.id, featId: f.id, ...matched(f, r, q, words) });
    }
  return { layers: layers.filter((l) => fold(layerLabel(l)).includes(q) || fold(l.name).includes(q)), hits, total };
}

/** Null when `signal` was aborted by a newer search. */
export async function search(layers: Layer[], query: string, signal: AbortSignal, limit?: number): Promise<Found | null> {
  const steps = searchSteps(layers, query, limit);
  for (;;) {
    const until = performance.now() + 8;
    do {
      const s = steps.next();
      if (s.done) return signal.aborted ? null : s.value;
    } while (performance.now() < until);
    await new Promise((go) => setTimeout(go));
    if (signal.aborted) return null;
  }
}
