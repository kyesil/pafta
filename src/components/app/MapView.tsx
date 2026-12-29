/**
 * The map: draws the layers of the store, and turns mouse and keyboard into
 * selection, drawing, vertex editing and snapping.
 *
 * MapLibre keeps one GeoJSON source per layer. While something is dragged only the small
 * overlay sources (selection, handles, draft) are redrawn; the layer's own source is
 * written once, when the mouse is released.
 */
import { useEffect, useRef, useState } from "react";
import {
  Map as MlMap,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
  type GeoJSONSource,
  type MapMouseEvent,
  type MapTouchEvent,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Feature, FeatureCollection, Geometry, Point, Position } from "geojson";
import type { Feat, Layer } from "@/lib/formats/types";
import { fromWgs84Fn, layersBounds } from "@/lib/formats/crs";
import { drawTarget, type DrawKind } from "@/lib/draw";
import { addStyleLayers, dimLayer, layerCollection, overlayColors, styleIds, styleOf } from "@/lib/mapstyle";
import { featureIndex, findFeature, useStore, type Sel } from "@/lib/store";
import { layerStyle } from "@/lib/style";
import {
  formatArea,
  formatLength,
  geometryArea,
  insertVertex,
  lineLength,
  listMidpoints,
  listVertices,
  moveVertex,
  removeVertex,
  translateGeometry,
  type VertexPath,
} from "@/lib/geo";
import { tNow } from "@/lib/i18n";
import { followersOf, type Follower } from "@/lib/topology";
import { getInsets, setDraftActions, setMap } from "@/lib/mapref";
import { useUi } from "@/lib/ui";
import EditHint from "./EditHint";

const MAX_HANDLES = 1500;
const SNAP_PX = 11;
/** How far from a handle a press still takes it: a finger needs more. */
const GRAB_PX = 8;
const TOUCH_PX = 20;

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

interface Synced {
  features: Feat[];
  key: string;
}

/** What is being dragged with the select tool. */
interface Drag {
  sel: Sel;
  path: VertexPath | null; // null: the whole feature moves
  start: Position;
  base: Geometry;
  /** Other line ends, and the node, that sit on the dragged vertex and move with it. */
  followers: Follower[];
  moved: boolean;
}

interface Status {
  lon: number;
  lat: number;
  zoom: number;
}

export default function MapView() {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const synced = useRef(new Map<string, Synced>());
  const ready = useRef(false);
  const draft = useRef<Position[]>([]);
  const cursor = useRef<Position | null>(null);
  const drag = useRef<Drag | null>(null);
  const live = useRef(new Map<string, Geometry>());
  const dimmed = useRef(new Map<string, boolean>());
  const [status, setStatus] = useState<Status | null>(null);

  // ------------------------------------------------------------------ drawing the store

  /** Adds, updates and removes sources and style layers until the map shows `layers`. */
  const sync = () => {
    const map = mapRef.current;
    if (!map || !ready.current) return;
    const { layers, basemap } = useStore.getState();
    const ids = new Set(layers.map((l) => l.id));

    for (const [id] of synced.current) {
      if (ids.has(id)) continue;
      for (const sid of [`d-${id}-line`, `d-${id}-label`, `d-${id}-fill`, `d-${id}-edge`, `d-${id}-text`, `d-${id}-pt`])
        if (map.getLayer(sid)) map.removeLayer(sid);
      if (map.getSource(`s-${id}`)) map.removeSource(`s-${id}`);
      synced.current.delete(id);
    }

    // The first layer of the list is drawn last, so it lies on top as in the panel.
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      const src = `s-${l.id}`;
      const was = synced.current.get(l.id);
      if (!map.getSource(src)) {
        map.addSource(src, { type: "geojson", data: layerCollection(l), promoteId: "_id", tolerance: 0.2 });
      } else if (was?.features !== l.features) {
        (map.getSource(src) as GeoJSONSource).setData(layerCollection(l));
      }
      const st = layerStyle(l);
      const key = JSON.stringify([l.kind, l.color, l.visible, l.labelField, l.styleField, st.color]);
      if (was?.key !== key) {
        for (const sid of styleIds(l)) if (map.getLayer(sid)) map.removeLayer(sid);
        addStyleLayers(map, l, st.color, basemap);
        dimmed.current.delete(l.id);
      }
      for (const sid of styleIds(l)) if (map.getLayer(sid)) map.moveLayer(sid, "sel-fill");
      synced.current.set(l.id, { features: l.features, key });
    }
    drawSelection();
  };

  const drawSelection = () => {
    const map = mapRef.current;
    if (!map || !ready.current) return;
    const { layers, selection, tool, vertex } = useStore.getState();
    const feats: Feature[] = [];
    const byId = new Map(layers.map((l) => [l.id, l]));
    const inUse = new Set<string>();
    for (const s of selection) {
      const l = byId.get(s.layerId);
      const f = l && featureIndex(l).get(s.featId);
      if (l) inUse.add(l.id);
      if (f) feats.push({ type: "Feature", geometry: live.current.get(f.id) ?? f.geometry, properties: {} });
    }
    (map.getSource("sel") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: feats });
    for (const l of layers) {
      const dim = feats.length > 0 && !inUse.has(l.id);
      if ((dimmed.current.get(l.id) ?? false) === dim) continue;
      dimLayer(map, l, dim);
      dimmed.current.set(l.id, dim);
    }

    const handles: Feature[] = [];
    if (selection.length === 1 && tool === "select") {
      const f = findFeature(layers, selection[0]);
      const g = f && (live.current.get(f.id) ?? f.geometry);
      if (g) {
        const vs = listVertices(g);
        if (vs.length <= MAX_HANDLES) {
          const act = vertex?.join(",");
          for (const v of vs)
            handles.push({
              type: "Feature",
              geometry: { type: "Point", coordinates: v.position },
              properties: { kind: "v", path: v.path.join(","), active: v.path.join(",") === act },
            });
          if (!drag.current)
            for (const m of listMidpoints(g))
              handles.push({ type: "Feature", geometry: { type: "Point", coordinates: m.position }, properties: { kind: "m", path: m.path.join(",") } });
        }
      }
    }
    (map.getSource("handles") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: handles });
  };

  const drawDraft = (snapped?: Position | null) => {
    const map = mapRef.current;
    if (!map || !ready.current) return;
    const { tool } = useStore.getState();
    const pts = draft.current;
    const feats: Feature[] = [];
    const tip = cursor.current;
    const path = tip && pts.length ? [...pts, tip] : pts;
    if (path.length >= 2) {
      const closed = tool === "polygon" && path.length >= 3;
      feats.push({ type: "Feature", geometry: { type: "LineString", coordinates: closed ? [...path, path[0]] : path }, properties: {} });
      if (closed) feats.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...path, path[0]]] }, properties: {} });
    }
    for (const p of pts) feats.push({ type: "Feature", geometry: { type: "Point", coordinates: p }, properties: {} });
    (map.getSource("draft") as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: feats });
    (map.getSource("snap") as GeoJSONSource | undefined)?.setData(
      snapped ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: snapped }, properties: {} }] } : EMPTY,
    );

    const size =
      (tool === "measure" || tool === "line") && path.length >= 2
        ? formatLength(lineLength(path))
        : tool === "polygon" && path.length >= 3
          ? formatArea(geometryArea({ type: "Polygon", coordinates: [[...path, path[0]]] }))
          : null;
    const was = useUi.getState().draft;
    if (was.points !== pts.length || was.size !== size) useUi.setState({ draft: { points: pts.length, size } });
  };

  // ------------------------------------------------------------------ snapping and picking

  const dataLayerIds = (): string[] => {
    const map = mapRef.current!;
    const out: string[] = [];
    for (const l of useStore.getState().layers) {
      if (!l.visible) continue;
      const id = styleIds(l)[0];
      if (map.getLayer(id)) out.push(id);
    }
    return out;
  };

  /** The feature under a screen point: points before lines before areas. */
  const pick = (e: MapMouseEvent): Sel | null => {
    const map = mapRef.current!;
    const r = 6;
    const hits = map.queryRenderedFeatures(
      [
        [e.point.x - r, e.point.y - r],
        [e.point.x + r, e.point.y + r],
      ],
      { layers: dataLayerIds() },
    );
    if (!hits.length) return null;
    const rank = (t: string) => (t.includes("Point") ? 0 : t.includes("Line") ? 1 : 2);
    hits.sort((a, b) => rank(a.geometry.type) - rank(b.geometry.type));
    const h = hits[0];
    const layerId = h.properties?._l as string | undefined;
    const featId = h.properties?._id as string | undefined;
    return layerId && featId ? { layerId, featId } : null;
  };

  /** The nearest vertex, or else the nearest point on an edge, of anything near the cursor. */
  const snapTo = (e: MapMouseEvent | MapTouchEvent, skip?: Set<string>): Position | null => {
    const map = mapRef.current!;
    const { snap, layers } = useStore.getState();
    if (!snap || e.originalEvent.altKey) return null;
    const hits = map.queryRenderedFeatures(
      [
        [e.point.x - SNAP_PX, e.point.y - SNAP_PX],
        [e.point.x + SNAP_PX, e.point.y + SNAP_PX],
      ],
      { layers: dataLayerIds() },
    );
    const seen = new Set<string>();
    let bestV: { d: number; p: Position } | null = null;
    let bestE: { d: number; p: Position } | null = null;
    for (const h of hits) {
      const id = h.properties?._id as string;
      if (!id || seen.has(id) || skip?.has(id)) continue;
      seen.add(id);
      if (seen.size > 40) break;
      const f = findFeature(layers, { layerId: h.properties?._l as string, featId: id });
      if (!f) continue;
      const vs = listVertices(f.geometry);
      let prev: { x: number; y: number; ok: boolean } | null = null;
      let prevKey = "";
      for (const v of vs) {
        const s = map.project(v.position as [number, number]);
        const d = Math.hypot(s.x - e.point.x, s.y - e.point.y);
        if (d <= SNAP_PX && (!bestV || d < bestV.d)) bestV = { d, p: v.position };
        // An edge joins two vertices of the same part: same path but the last index.
        const key = v.path.slice(0, -1).join(",");
        if (prev && key === prevKey && f.geometry.type !== "MultiPoint") {
          const dx = s.x - prev.x, dy = s.y - prev.y;
          const ll = dx * dx + dy * dy;
          if (ll > 0) {
            const k = Math.max(0, Math.min(1, ((e.point.x - prev.x) * dx + (e.point.y - prev.y) * dy) / ll));
            const qx = prev.x + k * dx, qy = prev.y + k * dy;
            const de = Math.hypot(qx - e.point.x, qy - e.point.y);
            if (de <= SNAP_PX * 0.7 && (!bestE || de < bestE.d)) {
              const ll2 = map.unproject([qx, qy]);
              bestE = { d: de, p: [ll2.lng, ll2.lat] };
            }
          }
        }
        prev = { x: s.x, y: s.y, ok: true };
        prevKey = key;
      }
    }
    return bestV?.p ?? bestE?.p ?? null;
  };

  // ------------------------------------------------------------------ finishing a drawing

  /** Puts a finished drawing where the strip under the tools says it goes; that layer has to be visible. */
  const place = (kind: DrawKind, geometry: Geometry) => {
    const s = useStore.getState();
    const to = drawTarget(s.layers, s.activeLayerId, kind, s.drawInto[kind]);
    if (to && !to.visible) s.patchLayer(to.id, { visible: true });
    const id = to?.id ?? s.addLayer(kind);
    s.addFeature(id, geometry);
    s.setActiveLayer(id);
  };

  const finishDraft = () => {
    const { tool } = useStore.getState();
    const pts = draft.current;
    if (tool === "line" && pts.length >= 2) {
      place("line", { type: "LineString", coordinates: pts });
    } else if (tool === "polygon" && pts.length >= 3) {
      place("polygon", { type: "Polygon", coordinates: [[...pts, pts[0]]] });
    }
    draft.current = [];
    cursor.current = null;
    drawDraft();
    if (tool !== "measure") useStore.getState().setTool("select");
  };

  const cancelDraft = () => {
    draft.current = [];
    cursor.current = null;
    drawDraft();
  };

  const undoPoint = () => {
    draft.current = draft.current.slice(0, -1);
    if (!draft.current.length) cursor.current = null;
    drawDraft();
  };

  /** A measurement leaves nothing on the map: its result stays in a message. */
  const finish = () => {
    const { tool, toast } = useStore.getState();
    if (tool !== "measure") return finishDraft();
    const m = lineLength(draft.current);
    if (m > 0) toast(tNow(`Ölçülen uzunluk: ${formatLength(m)}`, `Measured length: ${formatLength(m)}`), "ok");
    cancelDraft();
  };

  // ------------------------------------------------------------------ set-up

  useEffect(() => {
    if (!box.current) return;
    setWorkerUrl("/maplibre-gl-worker.mjs");
    const s0 = useStore.getState();
    const map = new MlMap({
      container: box.current,
      style: styleOf(s0.basemap),
      center: [35.2, 39.0],
      zoom: 5.2,
      attributionControl: { compact: true },
      maxPitch: 0,
      dragRotate: false,
      boxZoom: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), "bottom-right");
    map.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");
    mapRef.current = map;
    setMap(map);
    setDraftActions({ finish, undoPoint, cancel: cancelDraft });

    const applyFit = (b: [number, number, number, number], animate: boolean) => {
      const [x0, y0, x1, y1] = b;
      const duration = animate ? 700 : 0;
      if (x0 === x1 && y0 === y1) map.easeTo({ center: [x0, y0], zoom: Math.max(map.getZoom(), 17), duration });
      else
        map.fitBounds(
          [
            [x0, y0],
            [x1, y1],
          ],
          { padding: fitPadding(), duration, maxZoom: 19 },
        );
    };
    let firstStyle = true;
    /** Room for the panels that lie over the map, so a fitted drawing is not hidden behind them. */
    const fitPadding = () => {
      const { clientWidth: w, clientHeight: h } = map.getContainer();
      const i = getInsets();
      const pad = { top: i.top + 30, bottom: i.bottom + 84, left: i.left + 40, right: i.right + 50 };
      // A small window with everything open leaves no room to pad.
      return w - pad.left - pad.right > 80 && h - pad.top - pad.bottom > 80 ? pad : { top: 20, bottom: 20, left: 20, right: 20 };
    };

    const onStyle = () => {
      // A new basemap style drops every source and layer: put ours back.
      synced.current.clear();
      dimmed.current.clear();
      const { ink, halo, casing, select } = overlayColors(useStore.getState().basemap);
      const add = (id: string) => {
        if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: EMPTY });
      };
      ["sel", "handles", "draft", "snap"].forEach(add);
      const shape = (type: string): ["==", ["geometry-type"], string] => ["==", ["geometry-type"], type];
      const line = { "line-cap": "round", "line-join": "round" } as const;
      map.addLayer({ id: "sel-fill", type: "fill", source: "sel", filter: shape("Polygon"), paint: { "fill-color": select, "fill-opacity": 0.22 } });
      map.addLayer({ id: "sel-case", type: "line", source: "sel", filter: ["!=", ["geometry-type"], "Point"], layout: line, paint: { "line-color": casing, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 7, 17, 11] } });
      map.addLayer({ id: "sel-line", type: "line", source: "sel", filter: ["!=", ["geometry-type"], "Point"], layout: line, paint: { "line-color": select, "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3.4, 17, 5.5] } });
      map.addLayer({ id: "sel-pt-case", type: "circle", source: "sel", filter: shape("Point"), paint: { "circle-radius": 7, "circle-opacity": 0, "circle-stroke-color": casing, "circle-stroke-width": 7 } });
      map.addLayer({ id: "sel-pt", type: "circle", source: "sel", filter: shape("Point"), paint: { "circle-radius": 9, "circle-opacity": 0, "circle-stroke-color": select, "circle-stroke-width": 3 } });
      map.addLayer({ id: "draft-fill", type: "fill", source: "draft", filter: shape("Polygon"), paint: { "fill-color": ink, "fill-opacity": 0.12 } });
      map.addLayer({ id: "draft-case", type: "line", source: "draft", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": halo, "line-width": 4, "line-opacity": 0.55 } });
      map.addLayer({ id: "draft-line", type: "line", source: "draft", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": ink, "line-width": 2, "line-dasharray": [2, 1.5] } });
      map.addLayer({ id: "draft-pt", type: "circle", source: "draft", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 4, "circle-color": halo, "circle-stroke-color": ink, "circle-stroke-width": 2 } });
      map.addLayer({ id: "handles-m", type: "circle", source: "handles", filter: ["==", ["get", "kind"], "m"], paint: { "circle-radius": 3.5, "circle-color": "#ffffff", "circle-opacity": 0.85, "circle-stroke-color": "#0e2a3b", "circle-stroke-width": 1 } });
      map.addLayer({ id: "handles-v", type: "circle", source: "handles", filter: ["==", ["get", "kind"], "v"], paint: { "circle-radius": ["case", ["get", "active"], 7, 5.5], "circle-color": ["case", ["get", "active"], "#e2543a", "#ffffff"], "circle-stroke-color": "#0e2a3b", "circle-stroke-width": 2 } });
      map.addLayer({ id: "snap-case", type: "circle", source: "snap", paint: { "circle-radius": 8, "circle-opacity": 0, "circle-stroke-color": "#0b1c2b", "circle-stroke-width": 5 } });
      map.addLayer({ id: "snap-pt", type: "circle", source: "snap", paint: { "circle-radius": 9, "circle-opacity": 0, "circle-stroke-color": "#ffc531", "circle-stroke-width": 3 } });
      ready.current = true;
      sync();
      drawDraft();
      if (firstStyle) {
        // Files opened before the map was ready (a restored project, a file handed over from the landing page).
        firstStyle = false;
        const st = useStore.getState();
        const b = st.fit?.bounds ?? layersBounds(st.layers);
        if (b) applyFit(b, false);
      }
    };
    map.on("style.load", onStyle);

    // ---- mouse and touch

    type Press = MapMouseEvent | MapTouchEvent;
    const byFinger = (e: Press): e is MapTouchEvent => "touches" in e.originalEvent;
    const handleAt = (e: Press, r = byFinger(e) ? TOUCH_PX : GRAB_PX) => {
      const hs = map.queryRenderedFeatures(
        [
          [e.point.x - r, e.point.y - r],
          [e.point.x + r, e.point.y + r],
        ],
        { layers: ["handles-v", "handles-m"].filter((id) => map.getLayer(id)) },
      );
      const far = (h: (typeof hs)[number]) => {
        const p = map.project((h.geometry as Point).coordinates as [number, number]);
        return Math.hypot(p.x - e.point.x, p.y - e.point.y);
      };
      hs.sort((a, b) => far(a) - far(b));
      const v = hs.find((h) => h.properties?.kind === "v" && far(h) <= GRAB_PX * 1.5) ?? hs[0];
      if (!v) return null;
      const raw = String(v.properties?.path ?? "");
      return { kind: v.properties?.kind as "v" | "m", path: raw === "" ? [] : raw.split(",").map(Number) };
    };

    const onDown = (e: Press) => {
      if (byFinger(e) ? e.points.length !== 1 : e.originalEvent.button !== 0) return;
      const st = useStore.getState();
      if (st.tool !== "select" || st.selection.length !== 1) return;
      const sel = st.selection[0];
      const f = findFeature(st.layers, sel);
      if (!f) return;
      const h = handleAt(e);
      if (h) {
        let base = f.geometry;
        let path = h.path;
        if (h.kind === "m") {
          const ll = map.unproject(e.point);
          base = insertVertex(base, path, [ll.lng, ll.lat]);
        }
        const start = base.type === "Point" ? base.coordinates : (listVertices(base).find((v) => v.path.join(",") === path.join(","))?.position ?? [e.lngLat.lng, e.lngLat.lat]);
        if (base.type === "Point") path = [];
        drag.current = {
          sel,
          path,
          start,
          base,
          followers: h.kind === "v" && st.snap && !st.detach && !e.originalEvent.altKey ? followersOf(st.layers, sel, path, start) : [],
          moved: h.kind === "m",
        };
        live.current.set(f.id, base);
        map.dragPan.disable();
        e.preventDefault();
        st.setVertex(path);
        drawSelection();
      }
    };

    const onMove = (e: Press) => {
      const st = useStore.getState();
      const d = drag.current;
      if (d) {
        const skip = new Set([d.sel.featId, ...d.followers.map((x) => x.sel.featId)]);
        const snapped = snapTo(e, skip);
        const to: Position = snapped ?? [e.lngLat.lng, e.lngLat.lat];
        d.moved = true;
        const g = d.path ? moveVertex(d.base, d.path, to) : translateGeometry(d.base, to[0] - d.start[0], to[1] - d.start[1]);
        live.current.set(d.sel.featId, g);
        for (const fw of d.followers) live.current.set(fw.sel.featId, moveVertex(fw.base, fw.path, to));
        (map.getSource("snap") as GeoJSONSource).setData(
          snapped ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: snapped }, properties: {} }] } : EMPTY,
        );
        drawSelection();
        return;
      }
      if (byFinger(e)) return; // a finger pans; it points only when it is lifted
      if (st.tool !== "select") {
        const snapped = snapTo(e);
        cursor.current = snapped ?? [e.lngLat.lng, e.lngLat.lat];
        drawDraft(snapped);
      } else {
        const over = handleAt(e) ? "move" : pick(e) ? "pointer" : "";
        map.getCanvas().style.cursor = over;
      }
      setStatus({ lon: e.lngLat.lng, lat: e.lngLat.lat, zoom: map.getZoom() });
    };

    const onUp = () => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      map.dragPan.enable();
      (map.getSource("snap") as GeoJSONSource).setData(EMPTY);
      const changes: { layerId: string; featId: string; geometry: Geometry }[] = [];
      if (d.moved) {
        const g = live.current.get(d.sel.featId);
        if (g) changes.push({ ...d.sel, geometry: g });
        for (const fw of d.followers) {
          const fg = live.current.get(fw.sel.featId);
          if (fg) changes.push({ ...fw.sel, geometry: fg });
        }
      }
      live.current.clear();
      if (changes.length) useStore.getState().updateGeometries(changes, tNow("Köşe taşındı", "Vertex moved"));
      else drawSelection();
    };

    const onClick = (e: MapMouseEvent) => {
      const st = useStore.getState();
      if (st.tool === "select") {
        if (handleAt(e)) return;
        const hit = pick(e);
        st.setVertex(null);
        if (hit) st.select([hit], e.originalEvent.shiftKey);
        else if (!e.originalEvent.shiftKey) st.select([]);
        return;
      }
      const p: Position = snapTo(e) ?? [e.lngLat.lng, e.lngLat.lat];
      if (st.tool === "point") {
        place("point", { type: "Point", coordinates: p });
        return;
      }
      // A double click sends two clicks to the same place: keep one.
      const last = draft.current[draft.current.length - 1];
      if (last && Math.abs(last[0] - p[0]) < 1e-10 && Math.abs(last[1] - p[1]) < 1e-10) return;
      draft.current = [...draft.current, p];
      drawDraft();
    };

    const onDbl = (e: MapMouseEvent) => {
      const st = useStore.getState();
      if (st.tool === "line" || st.tool === "polygon" || st.tool === "measure") {
        e.preventDefault();
        finish();
      }
    };

    const onContext = (e: MapMouseEvent) => {
      const st = useStore.getState();
      if (st.tool !== "select" || st.selection.length !== 1) return;
      const h = handleAt(e);
      if (!h || h.kind !== "v") return;
      e.preventDefault();
      const f = findFeature(st.layers, st.selection[0]);
      const g = f && removeVertex(f.geometry, h.path);
      if (f && g) {
        st.setVertex(null);
        st.updateGeometries([{ ...st.selection[0], geometry: g }], tNow("Köşe silindi", "Vertex removed"));
      } else st.toast(tNow("Bu köşe silinemez: nesne geçersiz olur.", "This vertex cannot be removed: the feature would no longer be valid."), "warn");
    };

    map.on("mousedown", onDown);
    map.on("mousemove", onMove);
    map.on("mouseup", onUp);
    // Let go over a panel, or outside the window.
    window.addEventListener("mouseup", onUp);
    map.on("touchstart", onDown);
    map.on("touchmove", onMove);
    map.on("touchend", (e) => {
      if (!drag.current) return;
      onUp();
      // Else the browser repeats the touch as a mouse press.
      if (e.originalEvent.cancelable) e.originalEvent.preventDefault();
    });
    map.on("touchcancel", onUp);
    map.on("click", onClick);
    map.on("dblclick", onDbl);
    map.on("contextmenu", onContext);
    map.on("zoomend", () => setStatus((s) => (s ? { ...s, zoom: map.getZoom() } : s)));

    // ---- keys that belong to the drawing in progress

    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      const st = useStore.getState();
      if (st.dialog) return;
      if (e.key === "Escape") {
        if (draft.current.length) cancelDraft();
        else if (st.tool !== "select") st.setTool("select");
        else st.select([]);
      } else if (e.key === "Enter" && draft.current.length) {
        finish();
      } else if (e.key === "Backspace" && draft.current.length) {
        e.preventDefault();
        undoPoint();
      } else if ((e.key === "Delete" || e.key === "Backspace") && st.tool === "select" && st.selection.length) {
        e.preventDefault();
        const av = st.vertex;
        if (av && av.length && st.selection.length === 1) {
          const f = findFeature(st.layers, st.selection[0]);
          const g = f && removeVertex(f.geometry, av);
          if (g) {
            st.setVertex(null);
            st.updateGeometries([{ ...st.selection[0], geometry: g }], tNow("Köşe silindi", "Vertex removed"));
            return;
          }
        }
        st.removeFeatures(st.selection);
      }
    };
    window.addEventListener("keydown", onKey);

    const unsub = useStore.subscribe((s, p) => {
      if (s.basemap !== p.basemap) {
        ready.current = false;
        map.setStyle(styleOf(s.basemap));
      }
      if (s.layers !== p.layers) sync();
      else if (s.selection !== p.selection || (s.vertex !== p.vertex && !drag.current)) drawSelection();
      if (s.tool !== p.tool) {
        cancelDraft();
        drawSelection();
        map.getCanvas().style.cursor = s.tool === "select" ? "" : "crosshair";
        if (s.tool === "select") map.doubleClickZoom.enable();
        else map.doubleClickZoom.disable();
      }
      // After the panels the same step opens have taken their place.
      if (s.fit && s.fit !== p.fit) setTimeout(() => mapRef.current === map && ready.current && applyFit(s.fit!.bounds, true));
    });

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(box.current);

    return () => {
      unsub();
      ro.disconnect();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onUp);
      map.remove();
      mapRef.current = null;
      setMap(null);
      setDraftActions(null);
      ready.current = false;
    };
    // The map is created once; everything it reads later comes from the store.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const epsg = useStore((s) => {
    const l = s.layers.find((x) => x.id === s.activeLayerId);
    return l ? (s.files[l.group]?.epsg ?? 4326) : 4326;
  });

  let projected: string | null = null;
  if (status && epsg !== 4326 && epsg !== 0) {
    try {
      const [x, y] = fromWgs84Fn(epsg)([status.lon, status.lat]);
      projected = `Y ${x.toFixed(2)}  X ${y.toFixed(2)}  ·  EPSG:${epsg}`;
    } catch {
      projected = null;
    }
  }

  return (
    <div className="absolute inset-0">
      {/* MapLibre sets its own position on this element, so the size is given inline. */}
      <div ref={box} style={{ position: "absolute", inset: 0 }} />
      <EditHint />
      {status && (
        <div className="map-inset @container pointer-events-none z-[1] hidden pl-2.5 pr-14 md:flex" style={{ bottom: "calc(var(--map-bottom) + 36px)" }}>
          <p className="flex gap-x-3 overflow-hidden whitespace-nowrap rounded-md bg-note/90 px-3 py-1 text-[12px] tabular-nums text-chalk @max-[190px]:hidden">
            {projected && <span>{projected}</span>}
            <span className={projected ? "@max-[470px]:hidden" : ""}>
              {status.lat.toFixed(6)}°, {status.lon.toFixed(6)}°
            </span>
            <span className="opacity-75 @max-[330px]:hidden">z{status.zoom.toFixed(1)}</span>
          </p>
        </div>
      )}
    </div>
  );
}
