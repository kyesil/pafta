/** Opening files into the project, changing projects, and writing them back out. */
import type { Position } from "geojson";
import { del, get } from "idb-keyval";
import { exportLayers, previewExport, readAny, detectFormat } from "./formats";
import { crsName, eachPosition, fromWgs84Fn, layersBounds, mapGeometry, toWgs84Fn } from "./formats/crs";
import type { CrsHow } from "./formats/report";
import { FormatError, msg, type ExportFormatId, type ExportResult, type InpIssue, type Layer, type Msg, type RawDataset } from "./formats/types";
import { baseName } from "./formats/util";
import { tNow } from "./i18n";
import { DRAWN_GROUP, layerLabel } from "./names";
import { foreignProject, groupNames, hasContent, loadCurrent, loadPrevious, loadPreviousInfo, storage, swapProjects, type SavedProject } from "./persist";
import { noteSaved, saveNow, useStore, type FileInfo, type ToastAction } from "./store";
import { claimTab, takeTab } from "./tabs";

/** Pseudo coordinate system for drawings that name none and fit nowhere: plain metres around 0°, 0°. */
export const LOCAL_EPSG = 0;
const M_PER_DEG = 111_319.49;

/** Local drawings are centred on the origin and shrunk if they would not fit on the globe: [centre x, centre y, scale]. */
type LocalFrame = [number, number, number];

function localFrame(layers: Layer[]): LocalFrame {
  const b = layersBounds(layers) ?? [0, 0, 1, 1];
  const span = Math.max(b[2] - b[0], b[3] - b[1], 1e-9);
  // Keep the drawing within about 20 km, so it is usable at city zoom levels.
  const k = span > 20_000 ? 20_000 / span : span < 50 ? 1000 / span : 1;
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, k];
}

/** File coordinates → lon/lat. */
function projectFn(epsg: number, [cx, cy, k]: LocalFrame): (p: Position) => Position {
  if (epsg !== LOCAL_EPSG) return toWgs84Fn(epsg);
  return (p) => [((p[0] - cx) * k) / M_PER_DEG, ((p[1] - cy) * k) / M_PER_DEG];
}

/** lon/lat → the coordinates a file is written in. */
export function unprojectFn(epsg: number, [cx, cy, k]: LocalFrame = [0, 0, 1]): (p: Position) => Position {
  if (epsg !== LOCAL_EPSG) return fromWgs84Fn(epsg);
  return (p) => [(p[0] * M_PER_DEG) / k + cx, (p[1] * M_PER_DEG) / k + cy];
}

const frameOf = (f: FileInfo | undefined): LocalFrame | undefined => (f?.origin ? [f.origin[0], f.origin[1], f.scale ?? 1] : undefined);
const mapLayers = (layers: Layer[], fn: (p: Position) => Position): Layer[] =>
  layers.map((l) => ({ ...l, features: l.features.map((f) => ({ ...f, geometry: mapGeometry(f.geometry, fn) })) }));

/** Raw layers → lon/lat, with what the store has to remember to turn them back. */
export function placeLayers(raw: Layer[], epsg: number): { layers: Layer[]; info: Pick<FileInfo, "epsg" | "origin" | "scale"> } {
  const frame = localFrame(raw);
  return {
    layers: mapLayers(raw, projectFn(epsg, frame)),
    info: epsg === LOCAL_EPSG ? { epsg, origin: [frame[0], frame[1]], scale: frame[2] } : { epsg },
  };
}

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { ok: (d: RawDataset) => void; fail: (e: Error) => void }>();

/** Reads a file off the main thread so that the page stays responsive. KML needs the DOM and is read here. */
function readInWorker(name: string, data: ArrayBuffer): Promise<RawDataset> {
  const format = detectFormat(name, new Uint8Array(data.slice(0, 2048)));
  if (format === "kml" || typeof Worker === "undefined") return readAny({ name, data });
  if (!worker) {
    worker = new Worker(new URL("./reader.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; ok?: RawDataset; error?: string; msg?: Msg }>) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.ok) w.ok(e.data.ok);
      else w.fail(e.data.msg ? new FormatError(e.data.msg.tr, e.data.msg.en) : new Error(e.data.error ?? "?"));
    };
    worker.onerror = () => {
      // The worker could not start (an old browser, a blocked script): read on the page instead.
      worker = null;
      for (const [, w] of waiting) w.fail(new Error("worker"));
      waiting.clear();
    };
  }
  return new Promise<RawDataset>((ok, fail) => {
    const id = ++seq;
    waiting.set(id, { ok, fail });
    worker!.postMessage({ id, name, data });
  }).catch((err: Error) => {
    if (err.message === "worker") return readAny({ name, data });
    throw err;
  });
}

/** A message in the language of the app. */
export function say(m: Msg): string {
  return tNow(m.tr, m.en);
}

function errorText(err: unknown): string {
  return err instanceof FormatError ? say(err.msg) : err instanceof Error ? err.message : String(err);
}

const num = (n: number) => n.toLocaleString(tNow("tr-TR", "en-US"));

// ---------------------------------------------------------------------------------------------- opening

/** One opening at a time, so that a file dropped while another is read still finds a project to ask about. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const p = queue.then(job);
  queue = p.catch(() => undefined);
  return p;
}

/** Opens files; asks first whether they start a new project when one is already open. */
export function requestOpen(files: File[]): Promise<void> {
  return inTurn(async () => {
    const st = useStore.getState();
    if (!hasContent(st)) await readFiles(files, "add");
    else useStore.setState({ waiting: [...st.waiting, ...files], dialog: "open" });
  });
}

/** `replace` keeps the project that was open as the previous one. */
export function openFiles(files: File[], mode: "add" | "replace"): Promise<boolean> {
  return inTurn(() => readFiles(files, mode));
}

interface OpenOptions {
  /** For files whose coordinate system is known beforehand (the built-in sample). */
  knownEpsg?: number;
  /** The saved project of the last visit, when it has not been put on screen. */
  before?: SavedProject | null;
}

/** False when nothing could be opened; the project is then left as it was. */
async function readFiles(files: File[], mode: "add" | "replace", { knownEpsg, before }: OpenOptions = {}): Promise<boolean> {
  const st = useStore.getState();
  const read: { raw: RawDataset; layers: Layer[]; info: Parameters<typeof st.addDataset>[1]; sure: boolean }[] = [];
  for (const file of files) {
    st.setBusy(tNow(`${file.name} okunuyor…`, `Reading ${file.name}…`));
    try {
      const data = await file.arrayBuffer();
      if (data.byteLength > 400 * 1024 * 1024) {
        st.toast(tNow(`${file.name} 400 MB'tan büyük; tarayıcı belleği yetmeyebilir.`, `${file.name} is over 400 MB; the browser may run out of memory.`), "warn");
      }
      const raw = await readInWorker(file.name, data);
      if (!raw.layers.some((l) => l.features.length)) {
        const why = raw.warnings[0];
        st.toast(`${file.name}: ${why ? say(why) : tNow("çizilecek bir şey bulunamadı.", "nothing to draw was found.")}`, "warn");
        continue;
      }
      // A file that names its system, or holds plain lon/lat, is trusted; anything else is shown for a check.
      const sure = knownEpsg != null || raw.crs.source === "file" || (raw.crs.source === "lonlat" && raw.format !== "inp");
      const placed = placeLayers(raw.layers, knownEpsg ?? raw.crs.epsg ?? LOCAL_EPSG);
      const crsHow: CrsHow = knownEpsg != null ? "sample" : raw.crs.source;
      read.push({ raw, layers: placed.layers, info: { ...placed.info, crsHow }, sure });
    } catch (err) {
      st.toast(`${file.name}: ${errorText(err)}`, "error");
    }
  }
  st.setBusy(null);
  if (!read.length) return false;

  const now = useStore.getState();
  const old: SavedProject = before ?? { layers: now.layers, files: now.files };
  const fresh = mode === "replace" || (!now.layers.length && !now.past.length);
  if (mode === "replace") now.loadProject({ layers: [], files: {} });
  const groups = read.map((r) => useStore.getState().addDataset({ ...r.raw, layers: r.layers }, r.info, !r.sure));
  // Opening the first file is where the history starts: undoing it would only empty the page.
  if (fresh) useStore.setState({ past: [], future: [] });
  if (read.some((r) => r.info.epsg === LOCAL_EPSG)) useStore.getState().setBasemap("blueprint");
  st.requestFit(layersBounds(read.flatMap((r) => r.layers)));

  const kept = mode === "replace" && hasContent(old);
  if (kept) await keepPrevious(old);
  announce(groups, kept);
  return true;
}

/** One short message for what was opened; the rest is in the file report. */
function announce(groups: string[], replaced: boolean): void {
  const s = useStore.getState();
  const reports = groups.map((g) => s.files[g].report!);
  const features = reports.reduce((n, r) => n + r.counts.point + r.counts.line + r.counts.polygon + r.counts.text, 0);
  const warnings = reports.reduce((n, r) => n + r.warnings.length, 0);
  const what = groups.length === 1 ? groups[0] : tNow(`${groups.length} dosya`, `${groups.length} files`);
  const text = [`${what}: ${tNow(`${num(features)} nesne`, `${num(features)} features`)}`];
  if (warnings) text.push(tNow(`${warnings} uyarı`, `${warnings} warning${warnings > 1 ? "s" : ""}`));
  const actions: ToastAction[] = [];
  if (warnings) {
    const first = groups[reports.findIndex((r) => r.warnings.length)];
    actions.push({ label: tNow("Dosya raporunu aç", "Open the file report"), run: () => useStore.getState().openReport(first) });
  }
  if (replaced) actions.push(backAction());
  s.toast(text.join(" · "), "ok", ...actions);
}

export async function openSample(path: string, name: string, epsg = 5255, before?: SavedProject | null): Promise<boolean> {
  const st = useStore.getState();
  st.setBusy(tNow("Örnek yükleniyor…", "Loading the sample…"));
  try {
    const res = await fetch(path);
    if (!res.ok) throw new Error(String(res.status));
    const file = new File([await res.blob()], name);
    return await inTurn(() => readFiles([file], before ? "replace" : "add", { knownEpsg: epsg, before }));
  } catch {
    st.toast(tNow("Örnek dosya indirilemedi.", "The sample file could not be downloaded."), "error");
    st.setBusy(null);
    return false;
  }
}

// ---------------------------------------------------------------------------------------------- projects

/** A project by its files: "a.inp", "a.inp + 2". */
export function projectLabel(names: string[]): string {
  return names.length > 1 ? `${names[0]} + ${names.length - 1}` : (names[0] ?? "");
}

function backAction(): ToastAction {
  return { label: tNow("Öncekine dön", "Back to the previous one"), run: () => void backToPrevious() };
}

/** Moves `old` to the "previous project" slot and saves what is on screen. */
async function keepPrevious(old: SavedProject, clear = false): Promise<void> {
  const { layers, files, isolation } = useStore.getState();
  const previous = await swapProjects({ layers, files, isolation }, old, clear);
  useStore.setState({ previous });
  if (storage.readOnly) return;
  if (storage.swapped) noteSaved(Date.now());
  else saveNow();
  if (previous && !previous.stored)
    useStore
      .getState()
      .toast(tNow("Önceki proje tarayıcıya sığmadı; yalnız bu sayfa açık kaldıkça geri alınabilir.", "The previous project did not fit in the browser's storage; it can be brought back only while this page stays open."), "warn");
}

/** Swaps the open project with the previous one, so neither is lost. */
export function backToPrevious(): Promise<void> {
  return inTurn(async () => {
    const s = useStore.getState();
    const back = await loadPrevious();
    if (!back) {
      useStore.setState({ previous: null });
      return s.toast(tNow("Önceki proje bu tarayıcıda artık yok.", "The previous project is no longer in this browser."), "warn");
    }
    const { layers, files, isolation } = useStore.getState();
    const old: SavedProject = { layers, files, isolation };
    s.loadProject(back);
    s.requestFit(layersBounds(back.layers));
    await keepPrevious(old, true);
    const label = projectLabel(groupNames(back.layers));
    s.toast(tNow(`${label} geri açıldı`, `${label} is open again`), "ok", ...(hasContent(old) ? [backAction()] : []));
  });
}

/** Starts an empty project; the one that was open can be brought back. */
export function newProject(): Promise<void> {
  return inTurn(async () => {
    const { layers, files, loadProject, toast } = useStore.getState();
    loadProject({ layers: [], files: {} });
    await keepPrevious({ layers, files });
    if (hasContent({ layers, files })) toast(tNow("Yeni, boş proje açıldı", "A new, empty project is open"), "ok", backAction());
  });
}

/** Another tab took the project over: this one stops saving and says so. */
function lostTab(): void {
  storage.readOnly = true;
  useStore.setState({ save: { state: "elsewhere", at: null } });
}

/** Saves from this tab from now on. What the other tab has stored becomes the previous project. */
export function saveHere(): Promise<void> {
  return inTurn(async () => {
    if (!(await takeTab(lostTab))) return;
    storage.readOnly = false;
    const other = await foreignProject();
    if (other) await keepPrevious(other);
    else saveNow();
  });
}

/** Files dropped on the landing page are left in the browser's storage under this key. */
const HANDOFF_KEY = "pafta.handoff";
let started = false;

/** Runs once per page: opens what the person just chose elsewhere, else the project of the last visit. */
export async function startApp(): Promise<void> {
  if (started) return;
  started = true;
  const st = useStore.getState();
  if (!(await claimTab(lostTab))) lostTab();
  await inTurn(async () => useStore.setState({ previous: await loadPreviousInfo() }));
  const handed = (await get(HANDOFF_KEY).catch(() => undefined)) as File[] | undefined;
  const sample = /[?&](ornek|sample)=/.test(window.location.search);
  const saved = await loadCurrent();
  if (handed?.length || sample) {
    // The saved project is not put on screen; it goes straight to the previous slot.
    const before = saved ?? { layers: [], files: {} };
    let opened: boolean;
    if (handed?.length) {
      await del(HANDOFF_KEY);
      opened = await inTurn(() => readFiles(handed, "replace", { before }));
    } else {
      window.history.replaceState(null, "", window.location.pathname);
      opened = await openSample("/samples/ornek-sebeke.inp", "ornek-sebeke.inp", undefined, before);
    }
    if (opened) return;
  }
  st.loadProject(saved?.layers?.length ? { ...saved, files: saved.files ?? {} } : { layers: [], files: {} });
  if (!saved?.layers?.length) return;
  // The map may have been ready before the project was.
  st.requestFit(layersBounds(saved.layers));
  st.toast(tNow("Önceki çalışman bu tarayıcıdan geri yüklendi.", "Your previous work was restored from this browser."));
}

// ---------------------------------------------------------------------------------------------- coordinate system

/** The group of features drawn here; it belongs to no file. Projects saved earlier do not carry the mark. */
export function isDrawn(group: string, info: FileInfo | undefined): boolean {
  return Boolean(info?.drawn) || (!info?.report && info?.format === "geojson" && DRAWN_GROUP.includes(group));
}

/**
 * Reads the coordinates of a file in another system. It works on what is on the map now, turned back
 * into the file's own numbers, so edits, new features and attributes stay. One step of the history.
 * With one file open, what was drawn over it moves along. Returns false when the system does not fit.
 */
export function changeCrs(group: string, epsg: number): boolean {
  const s = useStore.getState();
  const info = s.files[group];
  if (!info || info.epsg === epsg) return Boolean(info);
  const drawn = groupNames(s.layers).filter((g) => isDrawn(g, s.files[g]));
  const alone = groupNames(s.layers).every((g) => g === group || drawn.includes(g));
  const moving = new Set(alone ? [group, ...drawn] : [group]);

  const back = unprojectFn(info.epsg, frameOf(info));
  const forth = projectFn(info.epsg, frameOf(info) ?? [0, 0, 1]);
  // The way back through a datum shift is off by up to a millimetre; one correction removes that.
  const toFile = (p: Position): Position => {
    const a = back(p);
    if (info.epsg === LOCAL_EPSG || info.epsg === 4326) return a;
    const b = back(forth(a));
    return p.length > 2 ? [2 * a[0] - b[0], 2 * a[1] - b[1], p[2]] : [2 * a[0] - b[0], 2 * a[1] - b[1]];
  };
  const raw = mapLayers(s.layers.filter((l) => moving.has(l.group)), toFile);
  // The frame of a drawing without a system comes from the file itself, not from what was drawn beside it.
  const own = placeLayers(raw.filter((l) => l.group === group), epsg);
  const frame = frameOf({ ...info, ...own.info }) ?? [0, 0, 1];
  const placed = mapLayers(raw, projectFn(epsg, frame));

  // Outside the reach of a projection numbers run off the globe and could never be turned back.
  let lost = 0;
  for (const l of placed)
    for (const f of l.features)
      eachPosition(f.geometry, ([x, y]) => {
        if (!(Math.abs(x) <= 180 && Math.abs(y) <= 90)) lost += 1;
      });
  if (lost) {
    s.toast(
      tNow(
        `${epsg === LOCAL_EPSG ? "Bu seçenek" : crsName(epsg)} bu dosyaya uymuyor: ${num(lost)} köşe dünyanın dışına düşüyor. Değişiklik yapılmadı.`,
        `${epsg === LOCAL_EPSG ? "This choice" : crsName(epsg, "en")} does not fit this file: ${num(lost)} vertices fall outside the globe. Nothing was changed.`,
      ),
      "warn",
    );
    return false;
  }

  const byId = new Map(placed.map((l) => [l.id, l]));
  const { origin: _o, scale: _s, ...rest } = info;
  s.commitProject(
    s.layers.map((l) => byId.get(l.id) ?? l),
    { ...s.files, [group]: { ...rest, ...own.info, crsHow: "user" } },
    tNow("Koordinat sistemi değişti", "Coordinate system changed"),
  );
  if (epsg === LOCAL_EPSG) s.setBasemap("blueprint");
  s.requestFit(layersBounds(placed.filter((l) => l.group === group)));
  if (!alone && drawn.length)
    s.toast(tNow("Yalnız bu dosya taşındı; elle çizdiklerin yerinde kaldı.", "Only this file was moved; what you drew yourself stayed where it is."));
  return true;
}

// ---------------------------------------------------------------------------------------------- export

export interface ExportRequest {
  format: ExportFormatId;
  layerIds: string[];
  epsg: number;
  fileName: string;
}

/** The files the layers came from, in layer order; what was drawn here is no file. */
export function filesOf(layers: Layer[], files: Record<string, FileInfo>): FileInfo[] {
  return groupNames(layers)
    .filter((g) => files[g] && !isDrawn(g, files[g]))
    .map((g) => files[g]);
}

/** A name that says which files are inside: "a", "a+b", "a+2". */
export function exportName(files: FileInfo[]): string {
  const names = files.map((f) => baseName(f.name));
  if (names.length <= 2) return names.join("+") || "pafta";
  return `${names[0]}+${names.length - 1}`;
}

export interface ExportCheck {
  warnings: Msg[];
  issues: InpIssue[];
}

/** What the export would leave out or decide by itself. */
export function checkExport(req: ExportRequest): ExportCheck {
  try {
    const { warnings, issues = [] } = runExport(req, true);
    return { warnings: [...projectWarnings(req), ...warnings], issues };
  } catch (err) {
    const text = errorText(err);
    return { warnings: [msg(text, text)], issues: [] };
  }
}

/** What the files brought with them that matters to whoever gets the export. */
function projectWarnings(req: ExportRequest): Msg[] {
  const s = useStore.getState();
  const files = filesOf(s.layers.filter((l) => req.layerIds.includes(l.id)), s.files);
  const out: Msg[] = [];
  const list = (f: FileInfo[]) => f.map((x) => x.name).join(", ");
  const guessed = files.filter((f) => f.crsHow === "guess" || f.crsHow === "unknown");
  if (guessed.length)
    out.push(
      msg(
        `Koordinat sistemi tahmin edildi ve onaylanmadı: ${list(guessed)}. Çizimin haritada doğru yerde durduğunu kontrol et.`,
        `The coordinate system was guessed and not confirmed: ${list(guessed)}. Check that the drawing sits in the right place on the map.`,
      ),
    );
  const ncz = files.filter((f) => f.format === "ncz");
  if (ncz.length)
    out.push(
      msg(
        `NCZ'den okunmayan nesneler (bloklar, çoklu çizgiler, taramalar, öznitelik tabloları) bu çıktıda da yok: ${list(ncz)}.`,
        `What is not read from NCZ (blocks, polylines, hatches, attribute tables) is missing from this export too: ${list(ncz)}.`,
      ),
    );
  const inp = files.filter((f) => f.inp);
  if (req.format === "inp" && inp.length > 1)
    out.push(
      msg(
        `Desenler, eğriler, kontroller ve seçenekler yalnız ${inp[0].name} dosyasından alındı; şunlarınkiler yazılmadı: ${list(inp.slice(1))}.`,
        `Patterns, curves, controls and options were taken from ${inp[0].name} only; those of these files were not written: ${list(inp.slice(1))}.`,
      ),
    );
  return out;
}

function runExport(req: ExportRequest, preview?: false): ExportResult;
function runExport(req: ExportRequest, preview: true): Pick<ExportResult, "warnings" | "issues">;
function runExport(req: ExportRequest, preview = false) {
  const s = useStore.getState();
  // The file carries the names that are on screen.
  const layers = s.layers.filter((l) => req.layerIds.includes(l.id)).map((l) => (layerLabel(l) === l.name ? l : { ...l, name: layerLabel(l) }));
  const files = filesOf(layers, s.files);
  const local = req.epsg === LOCAL_EPSG;
  return (preview ? previewExport : exportLayers)(layers, {
    format: req.format,
    epsg: local ? 4326 : req.epsg,
    fileName: req.fileName,
    inp: files.find((f) => f.inp)?.inp,
    project: local ? unprojectFn(LOCAL_EPSG, frameOf(files.find((f) => f.epsg === LOCAL_EPSG))) : undefined,
  });
}

/** False when it failed; the reason is on screen. */
export function download(req: ExportRequest): boolean {
  const st = useStore.getState();
  try {
    const out = runExport(req);
    const blob = new Blob([out.data as BlobPart], { type: out.mime });
    saveBlob(blob, out.fileName);
    st.toast(tNow(`${out.fileName} indirildi`, `${out.fileName} downloaded`), "ok");
    return true;
  } catch (err) {
    st.toast(tNow("Dışa aktarılamadı: ", "Could not export: ") + errorText(err), "error");
    return false;
  }
}

export function saveBlob(blob: Blob, name: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
