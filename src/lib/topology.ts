/** What moves together on the map, and what a moved pipe does to its stated length. */
import type { Geometry, Position } from "geojson";
import type { Feat, Layer, Props } from "./formats/types";
import { lineLength, type VertexPath } from "./geo";

interface Ref {
  layerId: string;
  featId: string;
}

export interface Follower {
  sel: Ref;
  path: VertexPath;
  base: Geometry;
}

/** Same place within a tenth of a millimetre: ends that a file or a snap put on one point. */
const same = (a: Position, b: Position) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
const isNode = (l: Layer) => l.role === "junction" || l.role === "reservoir" || l.role === "tank";

/**
 * What of the same file sits on a dragged vertex and moves with it: line ends, and the network
 * node under them when it is an end (or the node itself) that is dragged.
 */
export function followersOf(layers: Layer[], sel: Ref, path: VertexPath, pos: Position): Follower[] {
  const home = layers.find((l) => l.id === sel.layerId);
  const dragged = home?.features.find((f) => f.id === sel.featId)?.geometry;
  if (!home || !dragged) return [];
  const isEnd = dragged.type === "Point" || (dragged.type === "LineString" && (path[0] === 0 || path[0] === dragged.coordinates.length - 1));
  const out: Follower[] = [];
  for (const l of layers) {
    if (l.group !== home.group) continue;
    const nodes = isEnd && isNode(l);
    if (l.kind !== "line" && !nodes) continue;
    for (const f of l.features) {
      if (f.id === sel.featId) continue;
      const ref = { layerId: l.id, featId: f.id };
      if (nodes && f.geometry.type === "Point") {
        if (same(f.geometry.coordinates, pos)) out.push({ sel: ref, path: [], base: f.geometry });
      } else if (f.geometry.type === "LineString") {
        const c = f.geometry.coordinates;
        if (same(c[0], pos)) out.push({ sel: ref, path: [0], base: f.geometry });
        else if (same(c[c.length - 1], pos)) out.push({ sel: ref, path: [c.length - 1], base: f.geometry });
      }
    }
  }
  return out;
}

/**
 * The attributes of a pipe after its drawing changed. A stated length that agreed with the old
 * drawing (within 2 %) is scaled with it; one that did not was entered on purpose and stays.
 */
export function followLength(f: Feat, geometry: Geometry): Props {
  const stated = f.properties.length;
  if (typeof stated !== "number" || stated <= 0 || f.geometry.type !== "LineString" || geometry.type !== "LineString") return f.properties;
  const was = lineLength(f.geometry.coordinates);
  const now = lineLength(geometry.coordinates);
  if (!was || !now || Math.abs(now - was) < 0.005 || Math.abs(stated - was) > Math.max(0.5, 0.02 * was)) return f.properties;
  return { ...f.properties, length: Math.round(((stated * now) / was) * 100) / 100 };
}
