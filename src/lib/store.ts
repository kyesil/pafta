/**
 * The project in memory: layers, selection, tools and the undo history.
 *
 * Layers are never changed in place. Every edit makes a new `layers` array that shares
 * the untouched layers and features with the one before, so the history is simply the
 * list of earlier arrays and undo can never be "unavailable".
 */
import { create } from "zustand";
import type { Geometry } from "geojson";
import { layersBounds } from "./formats/crs";
import { importReport, type CrsHow, type ImportReport } from "./formats/report";
import type { Feat, InpDocument, Layer, LayerKind, Props, PropValue, RawDataset, FormatId } from "./formats/types";
import { LAYER_COLORS, newId } from "./formats/types";
import { tNow } from "./i18n";
import { DRAWN, DRAWN_GROUP } from "./names";
import { saveCurrent, storage, type PreviousInfo, type SavedProject } from "./persist";
import { readPref, writePref } from "./prefs";
import type { DrawKind } from "./draw";
import type { VertexPath } from "./geo";
import { followLength } from "./topology";

export type Tool = "select" | "point" | "line" | "polygon" | "measure";
export type Basemap = "light" | "dark" | "satellite" | "blueprint";

export interface Sel {
  layerId: string;
  featId: string;
}

/** What is remembered about an opened file. */
export interface FileInfo {
  name: string;
  format: FormatId;
  epsg: number;
  inp?: InpDocument;
  /** For "local" drawings without a coordinate system: the raw centre the drawing was moved from. */
  origin?: [number, number];
  /** And the factor it was scaled by to fit on the globe. */
  scale?: number;
  crsHow?: CrsHow;
  report?: ImportReport;
  /** The group of what was drawn here, not a file. */
  drawn?: true;
}

/** The coordinate system card: opened by itself for a guess, or by the person to correct a file. */
export interface CrsQuestion {
  group: string;
  asked: "app" | "user";
}

export interface Toast {
  id: string;
  text: string;
  tone: "info" | "ok" | "warn" | "error";
  actions: ToastAction[];
}

export interface ToastAction {
  label: string;
  run: () => void;
}

/** One layer shown alone: which, and what was visible before. */
export interface Isolation {
  layerId: string;
  before: Record<string, boolean>;
}

/** Whether the work is in the browser's storage. "elsewhere": another tab has the project and saves its own. */
export interface SaveStatus {
  state: "idle" | "saving" | "saved" | "failed" | "elsewhere";
  at: number | null;
  why?: "full" | "blocked";
}

/** The files belong to the step: a coordinate system only fits the geometry it was applied to. */
interface HistoryEntry {
  layers: Layer[];
  files: Record<string, FileInfo>;
  label: string;
}

const HISTORY_LIMIT = 100;

interface State {
  layers: Layer[];
  files: Record<string, FileInfo>;
  selection: Sel[];
  activeLayerId: string | null;
  tool: Tool;
  snap: boolean;
  basemap: Basemap;
  past: HistoryEntry[];
  future: HistoryEntry[];
  crsQuestions: CrsQuestion[];
  /** The project that was open before this one, if it is still kept. */
  previous: PreviousInfo | null;
  toasts: Toast[];
  busy: string | null;
  panel: { layers: boolean; inspector: boolean; table: boolean };
  dialog: null | "export" | "print" | "about" | "shortcuts" | "open" | "report";
  isolation: Isolation | null;
  save: SaveStatus;
  /** The vertex picked on the map, inside the one selected feature. */
  vertex: VertexPath | null;
  /** The next drags leave connected ends where they are, as Alt does. Lasts as long as the selection. */
  detach: boolean;
  /** The layers the person chose to draw into, by kind. */
  drawInto: Partial<Record<DrawKind, string>>;
  /** Files waiting for the answer "new project or this one?". */
  waiting: File[];
  /** The file whose report is open. */
  reportGroup: string | null;
  /** Set by the map so that panels can ask it to move. */
  fit: { bounds: [number, number, number, number]; nonce: number } | null;
  restored: boolean;

  // project
  /** Adds the layers of a file (already in lon/lat); returns its group. */
  addDataset: (ds: RawDataset, info: Pick<FileInfo, "epsg" | "crsHow" | "origin" | "scale">, ask?: boolean) => string;
  /** Puts another project in place of this one. Its history starts here. */
  loadProject: (p: SavedProject) => void;
  /** Replaces layers and what is known about the files, as one step of the history. */
  commitProject: (layers: Layer[], files: Record<string, FileInfo>, label: string) => void;
  /** Closes the card and notes how sure the person is. */
  answerCrs: (group: string, how?: CrsHow) => void;
  askCrs: (group: string) => void;
  openReport: (group: string) => void;

  // layers
  patchLayer: (id: string, patch: Partial<Omit<Layer, "id" | "features">>, label?: string) => void;
  removeLayer: (id: string) => void;
  removeGroup: (group: string) => void;
  moveLayer: (id: string, dir: -1 | 1) => void;
  setVisible: (ids: string[], visible: boolean) => void;
  isolateLayer: (id: string) => void;
  restoreVisibility: () => void;
  addLayer: (kind: LayerKind, name?: string) => string;
  setActiveLayer: (id: string | null) => void;

  // features
  addFeature: (layerId: string, geometry: Geometry, properties?: Props) => string;
  updateGeometries: (changes: { layerId: string; featId: string; geometry: Geometry }[], label: string) => void;
  setProps: (targets: Sel[], key: string, value: PropValue) => void;
  renameField: (layerId: string, from: string, to: string) => void;
  removeField: (layerId: string, key: string) => void;
  removeFeatures: (targets: Sel[]) => void;

  // selection and tools
  select: (sel: Sel[], add?: boolean) => void;
  setVertex: (v: VertexPath | null) => void;
  setDetach: (on: boolean) => void;
  setDrawInto: (kind: DrawKind, layerId: string) => void;
  setTool: (t: Tool) => void;
  toggleSnap: () => void;
  setBasemap: (b: Basemap) => void;
  undo: () => void;
  redo: () => void;

  // ui
  toast: (text: string, tone?: Toast["tone"], ...actions: ToastAction[]) => void;
  dismissToast: (id: string) => void;
  setBusy: (text: string | null) => void;
  togglePanel: (p: keyof State["panel"], open?: boolean) => void;
  setDialog: (d: State["dialog"]) => void;
  requestFit: (bounds: [number, number, number, number] | null) => void;
}

/** A step over a change of coordinate system can put a file hundreds of kilometres away; the view goes along. */
function followMoved(before: Record<string, FileInfo>, now: { layers: Layer[]; files: Record<string, FileInfo> }): void {
  const moved = now.layers.filter((l) => before[l.group] && now.files[l.group] && before[l.group].epsg !== now.files[l.group].epsg);
  if (moved.length) useStore.getState().requestFit(layersBounds(moved));
}

/** What is visible is a way of looking, not an edit: a step through the history keeps it. */
function keepVisible(then: Layer[], now: Layer[]): Layer[] {
  const seen = new Map(now.map((l) => [l.id, l.visible]));
  const same = (l: Layer) => (seen.get(l.id) ?? l.visible) === l.visible;
  return then.every(same) ? then : then.map((l) => (same(l) ? l : { ...l, visible: !l.visible }));
}

function nextColor(layers: Layer[]): string {
  return LAYER_COLORS[layers.length % LAYER_COLORS.length];
}

/** Makes layer ids and the group name unique among the layers already open. */
function uniqueGroup(name: string, files: Record<string, FileInfo>): string {
  if (!files[name]) return name;
  let i = 2;
  while (files[`${name} (${i})`]) i++;
  return `${name} (${i})`;
}

/** The basemap the person picked. Without one, the basemap follows the system's theme. */
const BASEMAP_KEY = "pafta.basemap";
const darkQuery = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

function pickedBasemap(): Basemap | null {
  try {
    const v = window.localStorage.getItem(BASEMAP_KEY);
    return v === "light" || v === "dark" || v === "satellite" || v === "blueprint" ? v : null;
  } catch {
    return null; // no window (tests) or storage is blocked
  }
}

let basemapPicked = pickedBasemap() !== null;

function startBasemap(): Basemap {
  return pickedBasemap() ?? (darkQuery?.matches ? "dark" : "light");
}

export const useStore = create<State>((set, get_) => {
  /** Replaces the layers and records the previous ones for undo. */
  const commit = (layers: Layer[], label: string, extra: Partial<State> = {}) => {
    const s = get_();
    const past = [...s.past, { layers: s.layers, files: s.files, label }];
    if (past.length > HISTORY_LIMIT) past.shift();
    set({ layers, past, future: [], ...extra });
    scheduleSave();
  };

  /** The files that still have a layer. */
  const filesOf = (layers: Layer[]) => {
    const used = new Set(layers.map((l) => l.group));
    return Object.fromEntries(Object.entries(get_().files).filter(([g]) => used.has(g)));
  };

  const mapLayer = (id: string, fn: (l: Layer) => Layer): Layer[] => get_().layers.map((l) => (l.id === id ? fn(l) : l));

  return {
    layers: [],
    files: {},
    selection: [],
    activeLayerId: null,
    tool: "select",
    snap: true,
    basemap: startBasemap(),
    past: [],
    future: [],
    crsQuestions: [],
    previous: null,
    toasts: [],
    busy: null,
    panel: { layers: readPref("layersOpen", typeof window === "undefined" || window.innerWidth >= 640), inspector: readPref("inspectorOpen", true), table: false },
    dialog: null,
    isolation: null,
    save: { state: "idle", at: null },
    vertex: null,
    detach: false,
    drawInto: {},
    waiting: [],
    reportGroup: null,
    fit: null,
    restored: false,

    addDataset: (ds, info, ask) => {
      const s = get_();
      const group = uniqueGroup(ds.name, s.files);
      const layers = ds.layers.map((l) => ({ ...l, id: newId("l"), group }));
      const files = { ...s.files, [group]: { ...info, name: ds.name, format: ds.format, inp: ds.inp, report: importReport(ds) } };
      commit([...s.layers, ...layers], tNow("Dosya açıldı", "File opened"), {
        files,
        activeLayerId: s.activeLayerId ?? layers.find((l) => l.kind !== "text")?.id ?? layers[0]?.id ?? null,
        crsQuestions: ask ? [...s.crsQuestions, { group, asked: "app" }] : s.crsQuestions,
      });
      return group;
    },

    loadProject: ({ layers, files, isolation, savedAt }) => {
      set({
        layers,
        files,
        selection: [],
        activeLayerId: layers.find((l) => l.kind !== "text")?.id ?? layers[0]?.id ?? null,
        past: [],
        future: [],
        crsQuestions: [],
        reportGroup: null,
        restored: true,
        isolation: isolation ?? null,
        vertex: null,
        detach: false,
        drawInto: {},
        save: storage.readOnly ? { state: "elsewhere", at: null } : { state: savedAt ? "saved" : "idle", at: savedAt ?? null },
      });
    },

    commitProject: (layers, files, label) => commit(layers, label, { files }),

    answerCrs: (group, how) => {
      const s = get_();
      const crsQuestions = s.crsQuestions.filter((q) => q.group !== group);
      const now = s.files[group];
      if (!how || !now) return set({ crsQuestions });
      // The answer holds for every step of the history that has the file in this system.
      const mark = (files: Record<string, FileInfo>) => (files[group]?.epsg === now.epsg ? { ...files, [group]: { ...files[group], crsHow: how } } : files);
      const all = (h: HistoryEntry[]) => h.map((e) => ({ ...e, files: mark(e.files) }));
      set({ crsQuestions, files: mark(s.files), past: all(s.past), future: all(s.future) });
      scheduleSave();
    },
    askCrs: (group) => set({ crsQuestions: [{ group, asked: "user" }, ...get_().crsQuestions.filter((q) => q.group !== group)], dialog: null }),
    openReport: (group) => set({ reportGroup: group, dialog: "report" }),

    patchLayer: (id, patch, label) => {
      const layers = mapLayer(id, (l) => ({ ...l, ...patch }));
      if (label) commit(layers, label);
      else {
        set({ layers });
        scheduleSave();
      }
    },

    removeLayer: (id) => {
      const s = get_();
      const layers = s.layers.filter((l) => l.id !== id);
      commit(layers, tNow("Katman silindi", "Layer removed"), {
        files: filesOf(layers),
        selection: s.selection.filter((x) => x.layerId !== id),
        activeLayerId: s.activeLayerId === id ? (layers[0]?.id ?? null) : s.activeLayerId,
      });
    },

    removeGroup: (group) => {
      const s = get_();
      const gone = new Set(s.layers.filter((l) => l.group === group).map((l) => l.id));
      const layers = s.layers.filter((l) => !gone.has(l.id));
      commit(layers, tNow("Dosya kapatıldı", "File closed"), {
        files: filesOf(layers),
        selection: s.selection.filter((x) => !gone.has(x.layerId)),
        activeLayerId: s.activeLayerId && gone.has(s.activeLayerId) ? (layers[0]?.id ?? null) : s.activeLayerId,
      });
    },

    moveLayer: (id, dir) => {
      const layers = [...get_().layers];
      const i = layers.findIndex((l) => l.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= layers.length) return;
      [layers[i], layers[j]] = [layers[j], layers[i]];
      set({ layers });
      scheduleSave();
    },

    setVisible: (ids, visible) => {
      const set_ = new Set(ids);
      set({ layers: get_().layers.map((l) => (set_.has(l.id) && l.visible !== visible ? { ...l, visible } : l)), isolation: null });
      scheduleSave();
    },
    isolateLayer: (id) => {
      const s = get_();
      const before = s.isolation?.before ?? Object.fromEntries(s.layers.map((l) => [l.id, l.visible]));
      set({ layers: s.layers.map((l) => (l.visible === (l.id === id) ? l : { ...l, visible: l.id === id })), isolation: { layerId: id, before }, activeLayerId: id });
      scheduleSave();
    },
    restoreVisibility: () => {
      const { isolation, layers } = get_();
      if (!isolation) return;
      const was = (l: Layer) => isolation.before[l.id] ?? l.visible;
      set({ layers: layers.map((l) => (l.visible === was(l) ? l : { ...l, visible: was(l) })), isolation: null });
      scheduleSave();
    },

    addLayer: (kind, name) => {
      const s = get_();
      const id = newId("l");
      // One group for all drawings, also after the language was changed.
      const group = DRAWN_GROUP.find((g) => s.files[g]) ?? tNow(...DRAWN_GROUP);
      const layer: Layer = { id, name: name ?? tNow(...DRAWN[kind]), kind, color: nextColor(s.layers), visible: true, features: [], group };
      const files = s.files[group] ? s.files : { ...s.files, [group]: { name: group, format: "geojson" as const, epsg: 4326, drawn: true as const } };
      commit([...s.layers, layer], tNow("Katman eklendi", "Layer added"), { files, activeLayerId: id });
      return id;
    },

    setActiveLayer: (id) => set({ activeLayerId: id }),

    addFeature: (layerId, geometry, properties = {}) => {
      const feat: Feat = { id: newId(), geometry, properties };
      commit(
        mapLayer(layerId, (l) => ({ ...l, features: [...l.features, feat] })),
        tNow("Nesne çizildi", "Feature drawn"),
        { selection: [{ layerId, featId: feat.id }], vertex: null, detach: false },
      );
      return feat.id;
    },

    updateGeometries: (changes, label) => {
      const byLayer = new Map<string, Map<string, Geometry>>();
      for (const c of changes) {
        if (!byLayer.has(c.layerId)) byLayer.set(c.layerId, new Map());
        byLayer.get(c.layerId)!.set(c.featId, c.geometry);
      }
      const layers = get_().layers.map((l) => {
        const m = byLayer.get(l.id);
        if (!m) return l;
        const pipe = l.role === "pipe";
        return {
          ...l,
          features: l.features.map((f) => {
            const geometry = m.get(f.id);
            return geometry ? { ...f, geometry, properties: pipe ? followLength(f, geometry) : f.properties } : f;
          }),
        };
      });
      commit(layers, label);
    },

    setProps: (targets, key, value) => {
      const byLayer = new Map<string, Set<string>>();
      for (const t of targets) {
        if (!byLayer.has(t.layerId)) byLayer.set(t.layerId, new Set());
        byLayer.get(t.layerId)!.add(t.featId);
      }
      const layers = get_().layers.map((l) => {
        const ids = byLayer.get(l.id);
        if (!ids) return l;
        return {
          ...l,
          features: l.features.map((f) => (ids.has(f.id) ? { ...f, properties: { ...f.properties, [key]: value } } : f)),
        };
      });
      commit(layers, tNow("Öznitelik değişti", "Attribute changed"));
    },

    renameField: (layerId, from, to) => {
      if (!to || from === to) return;
      commit(
        mapLayer(layerId, (l) => ({
          ...l,
          labelField: l.labelField === from ? to : l.labelField,
          styleField: l.styleField === from ? to : l.styleField,
          features: l.features.map((f) => {
            if (!(from in f.properties)) return f;
            const p: Props = {};
            for (const [k, v] of Object.entries(f.properties)) p[k === from ? to : k] = v;
            return { ...f, properties: p };
          }),
        })),
        tNow("Alan adı değişti", "Field renamed"),
      );
    },

    removeField: (layerId, key) => {
      commit(
        mapLayer(layerId, (l) => ({
          ...l,
          labelField: l.labelField === key ? undefined : l.labelField,
          styleField: l.styleField === key ? undefined : l.styleField,
          features: l.features.map((f) => {
            if (!(key in f.properties)) return f;
            const p = { ...f.properties };
            delete p[key];
            return { ...f, properties: p };
          }),
        })),
        tNow("Alan silindi", "Field removed"),
      );
    },

    removeFeatures: (targets) => {
      if (!targets.length) return;
      const byLayer = new Map<string, Set<string>>();
      for (const t of targets) {
        if (!byLayer.has(t.layerId)) byLayer.set(t.layerId, new Set());
        byLayer.get(t.layerId)!.add(t.featId);
      }
      const layers = get_().layers.map((l) => {
        const ids = byLayer.get(l.id);
        return ids ? { ...l, features: l.features.filter((f) => !ids.has(f.id)) } : l;
      });
      commit(layers, tNow("Nesne silindi", "Feature deleted"), { selection: [], vertex: null, detach: false });
      const n = targets.length;
      get_().toast(tNow(`${n} nesne silindi`, `${n} feature${n > 1 ? "s" : ""} deleted`), "info", {
        label: tNow("Geri al", "Undo"),
        run: () => get_().undo(),
      });
    },

    select: (sel, add) => {
      const cur = get_().selection;
      // Picking the same feature again keeps the vertex and the detaching.
      const same = !add && sel.length === 1 && cur.length === 1 && cur[0].featId === sel[0].featId;
      if (!same) set({ vertex: null, detach: false });
      if (!add) return set({ selection: sel, activeLayerId: sel[0]?.layerId ?? get_().activeLayerId });
      const key = (x: Sel) => `${x.layerId}/${x.featId}`;
      const have = new Set(cur.map(key));
      const incoming = new Set(sel.map(key));
      // Shift-click on something already selected takes it out again.
      const kept = cur.filter((x) => !incoming.has(key(x)));
      const fresh = sel.filter((x) => !have.has(key(x)));
      set({ selection: [...kept, ...fresh] });
    },

    setVertex: (vertex) => set({ vertex }),
    setDetach: (detach) => set({ detach }),
    setDrawInto: (kind, layerId) => set({ drawInto: { ...get_().drawInto, [kind]: layerId } }),
    setTool: (tool) => set({ tool }),
    toggleSnap: () => set({ snap: !get_().snap }),
    setBasemap: (basemap) => {
      basemapPicked = true;
      try {
        window.localStorage.setItem(BASEMAP_KEY, basemap);
      } catch {
        /* storage is blocked: the choice holds until the page is closed */
      }
      set({ basemap });
    },

    undo: () => {
      const s = get_();
      const last = s.past[s.past.length - 1];
      if (!last) return;
      set({
        layers: keepVisible(last.layers, s.layers),
        vertex: null,
        files: last.files,
        past: s.past.slice(0, -1),
        future: [...s.future, { layers: s.layers, files: s.files, label: last.label }],
        selection: pruneSelection(s.selection, last.layers),
        activeLayerId: last.layers.some((l) => l.id === s.activeLayerId) ? s.activeLayerId : (last.layers[0]?.id ?? null),
      });
      scheduleSave();
      followMoved(s.files, last);
    },

    redo: () => {
      const s = get_();
      const next = s.future[s.future.length - 1];
      if (!next) return;
      set({
        layers: keepVisible(next.layers, s.layers),
        vertex: null,
        files: next.files,
        future: s.future.slice(0, -1),
        past: [...s.past, { layers: s.layers, files: s.files, label: next.label }],
        selection: pruneSelection(s.selection, next.layers),
      });
      scheduleSave();
      followMoved(s.files, next);
    },

    toast: (text, tone = "info", ...actions) => {
      const id = newId("t");
      set({ toasts: [...get_().toasts.slice(-3), { id, text, tone, actions }] });
      setTimeout(() => get_().dismissToast(id), actions.length ? 14000 : tone === "error" || tone === "warn" ? 9000 : 5000);
    },
    dismissToast: (id) => set({ toasts: get_().toasts.filter((t) => t.id !== id) }),
    setBusy: (busy) => set({ busy }),
    togglePanel: (p, open) => {
      const on = open ?? !get_().panel[p];
      set({ panel: { ...get_().panel, [p]: on } });
      if (p !== "table") writePref(`${p}Open`, on);
    },
    setDialog: (dialog) => set({ dialog, waiting: dialog === "open" ? get_().waiting : [] }),
    requestFit: (bounds) => {
      if (bounds) set({ fit: { bounds, nonce: Date.now() } });
    },
  };
});

function pruneSelection(sel: Sel[], layers: Layer[]): Sel[] {
  return sel.filter((x) => findFeature(layers, x) !== undefined);
}

/** Feature lookup tables, one per features array, built on first use. */
const indexes = new WeakMap<Feat[], Map<string, Feat>>();

export function featureIndex(layer: Layer): Map<string, Feat> {
  let m = indexes.get(layer.features);
  if (!m) {
    m = new Map(layer.features.map((f) => [f.id, f]));
    indexes.set(layer.features, m);
  }
  return m;
}

export function findFeature(layers: Layer[], sel: Sel): Feat | undefined {
  const l = layers.find((x) => x.id === sel.layerId);
  return l ? featureIndex(l).get(sel.featId) : undefined;
}

/** Field names of a layer in first-seen order, from every feature. */
const fieldCache = new WeakMap<Feat[], string[]>();
export function layerFields(layer: Layer): string[] {
  let f = fieldCache.get(layer.features);
  if (!f) {
    const seen = new Set<string>();
    for (const x of layer.features) for (const k in x.properties) seen.add(k);
    f = [...seen];
    fieldCache.set(layer.features, f);
  }
  return f;
}

darkQuery?.addEventListener("change", (e) => {
  if (!basemapPicked) useStore.setState({ basemap: e.matches ? "dark" : "light" });
});

let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** The time of a save made elsewhere (projects swapped), for the status line. */
export function noteSaved(at: number): void {
  if (!saveTimer) useStore.setState({ save: { state: "saved", at } });
}

export function saveNow(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (storage.readOnly) return useStore.setState({ save: { state: "elsewhere", at: null } });
  const { layers, files, isolation } = useStore.getState();
  saveCurrent({ layers, files, isolation }).then(noteSaved, (err: unknown) => {
    // Storage full or blocked: the work stays in memory, and a notice stays up until a save works.
    if (!saveTimer) useStore.setState({ save: { state: "failed", at: null, why: err instanceof Error && err.name === "QuotaExceededError" ? "full" : "blocked" } });
  });
}

/** Saves the project in the browser a moment after the last change. */
function scheduleSave(): void {
  if (typeof window === "undefined") return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 1200);
  // A failure stays on screen until a later save has worked.
  const { state } = useStore.getState().save;
  if (state === "idle" || state === "saved") useStore.setState({ save: { state: "saving", at: null } });
}

// A page that is left within that moment saves at once.
if (typeof window !== "undefined") window.addEventListener("pagehide", () => saveTimer && saveNow());
