/** Opening, replacing and bringing back projects, and what is remembered about a file. */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, fail } = vi.hoisted(() => ({ db: new Map<string, unknown>(), fail: { writes: false } }));
vi.mock("idb-keyval", () => {
  const write = async (job: () => void) => {
    if (fail.writes) throw new Error("QuotaExceededError");
    job();
  };
  return {
    get: async (k: string) => db.get(k),
    set: (k: string, v: unknown) => write(() => db.set(k, structuredClone(v))),
    setMany: (all: [string, unknown][]) => write(() => all.forEach(([k, v]) => db.set(k, structuredClone(v)))),
    del: (k: string) => write(() => db.delete(k)),
    delMany: (ks: string[]) => write(() => ks.forEach((k) => db.delete(k))),
  };
});

import { useLang } from "../src/lib/i18n";
import { openWarnings } from "../src/lib/formats/report";
import { backToPrevious, checkExport, exportName, filesOf, newProject, openFiles, requestOpen } from "../src/lib/project";
import { useStore } from "../src/lib/store";

const st = useStore.getState;
const names = () => [...new Set(st().layers.map((l) => l.group))];
const inp = () => new File([readFileSync("public/samples/ornek-sebeke.inp")], "ornek-sebeke.inp");
const parcels = () => new File([readFileSync("public/samples/ornek-mahalle.geojson")], "ornek-mahalle.geojson");
const metresJson = () =>
  new File(
    [JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [500000, 4310000] } }, { type: "Feature", properties: {}, geometry: null }] })],
    "tahmin.geojson",
  );
const lastToast = () => st().toasts.at(-1)!;

beforeEach(() => {
  db.clear();
  fail.writes = false;
  useStore.setState({ previous: null, dialog: null, waiting: [], toasts: [] });
  st().loadProject({ layers: [], files: {} });
  useLang.setState({ lang: "tr" });
});

describe("opening over a project", () => {
  it("opens at once when nothing is loaded and asks when something is", async () => {
    await requestOpen([inp()]);
    expect(names()).toEqual(["ornek-sebeke.inp"]);
    expect(st().dialog).toBeNull();
    await requestOpen([parcels()]);
    expect(st().dialog).toBe("open");
    expect(st().waiting.map((f) => f.name)).toEqual(["ornek-mahalle.geojson"]);
    expect(names()).toEqual(["ornek-sebeke.inp"]);
    // Closing the dialog forgets the files.
    st().setDialog(null);
    expect(st().waiting).toEqual([]);
  });

  it("asks also when the second file is dropped while the first is still read", async () => {
    await Promise.all([requestOpen([inp()]), requestOpen([parcels()])]);
    expect(names()).toEqual(["ornek-sebeke.inp"]);
    expect(st().dialog).toBe("open");
  });

  it("replacing keeps the old project, with its edits, and going back swaps the two", async () => {
    await openFiles([inp()], "add");
    const pipes = st().layers.find((l) => l.role === "pipe")!;
    st().removeFeatures([{ layerId: pipes.id, featId: pipes.features[0].id }]);
    const edited = st().layers;

    await openFiles([parcels()], "replace");
    expect(names()).toEqual(["ornek-mahalle.geojson"]);
    expect(Object.keys(st().files)).toEqual(["ornek-mahalle.geojson"]);
    expect(st().past).toEqual([]);
    expect(st().previous).toMatchObject({ names: ["ornek-sebeke.inp"], stored: true });
    expect(lastToast().actions.map((a) => a.label)).toEqual(["Öncekine dön"]);
    expect(exportName(filesOf(st().layers, st().files))).toBe("ornek-mahalle");

    await backToPrevious();
    expect(st().layers).toEqual(edited);
    expect(st().files["ornek-sebeke.inp"].inp?.order).toContain("PATTERNS");
    expect(st().previous?.names).toEqual(["ornek-mahalle.geojson"]);
    await backToPrevious();
    expect(names()).toEqual(["ornek-mahalle.geojson"]);
  });

  it("leaves the project alone when the new file cannot be read", async () => {
    await openFiles([parcels()], "add");
    const before = st().layers;
    expect(await openFiles([new File(["{}"], "bozuk.geojson")], "replace")).toBe(false);
    expect(st().layers).toBe(before);
    expect(st().previous).toBeNull();
    expect(lastToast()).toMatchObject({ tone: "error" });
  });

  it("can still go back when the browser stores nothing, and says it lasts only while the page is open", async () => {
    await openFiles([inp()], "add");
    fail.writes = true;
    await openFiles([parcels()], "replace");
    expect(st().previous?.stored).toBe(false);
    expect(st().toasts.some((t) => t.tone === "warn")).toBe(true);
    await backToPrevious();
    expect(names()).toEqual(["ornek-sebeke.inp"]);
  });

  it("a new, empty project can be undone the same way", async () => {
    await openFiles([parcels()], "add");
    await newProject();
    expect(st().layers).toEqual([]);
    await backToPrevious();
    expect(names()).toEqual(["ornek-mahalle.geojson"]);
    expect(st().previous).toBeNull();
  });

  it("names an export after the files that are in it", async () => {
    await openFiles([inp(), parcels()], "add");
    const { layers, files } = st();
    expect(exportName(filesOf(layers, files))).toBe("ornek-sebeke+ornek-mahalle");
    expect(exportName(filesOf(layers.filter((l) => l.group === "ornek-mahalle.geojson"), files))).toBe("ornek-mahalle");
    st().removeGroup("ornek-sebeke.inp");
    expect(exportName(filesOf(st().layers, st().files))).toBe("ornek-mahalle");
    expect(Object.keys(st().files)).toEqual(["ornek-mahalle.geojson"]);
    st().undo();
    expect(st().files["ornek-sebeke.inp"].inp).toBeDefined();
  });
});

describe("file report", () => {
  it("keeps counts, the way the system was found and every warning, in both languages", async () => {
    await openFiles([metresJson()], "add");
    const info = st().files["tahmin.geojson"];
    expect(info.report).toMatchObject({ layers: 1, counts: { point: 1, line: 0, polygon: 0, text: 0 }, crs: { source: "guess" } });
    expect(info.report!.warnings).toHaveLength(2);
    for (const w of info.report!.warnings) expect(w.en).not.toBe(w.tr);
    expect(st().crsQuestions).toEqual([{ group: "tahmin.geojson", asked: "app" }]);
    expect(lastToast().text).toContain("2 uyarı");
    expect(lastToast().actions[0].label).toBe("Dosya raporunu aç");
    lastToast().actions[0].run();
    expect(st()).toMatchObject({ dialog: "report", reportGroup: "tahmin.geojson" });

    // Confirming the system settles that warning; the other one stays.
    expect(openWarnings(info.report, info.crsHow)).toHaveLength(2);
    st().answerCrs("tahmin.geojson", "user");
    expect(openWarnings(info.report, st().files["tahmin.geojson"].crsHow)).toHaveLength(1);
    expect(st().crsQuestions).toEqual([]);
  });

  it("speaks English when the app does, errors too", async () => {
    useLang.setState({ lang: "en" });
    await openFiles([new File(["nothing"], "a.bin")], "add");
    expect(lastToast().text).toContain("not a file type");
    await openFiles([inp()], "add");
    const all = { layerIds: st().layers.map((l) => l.id), epsg: 5255, fileName: "x" };
    for (const format of ["inp", "dxf", "shp", "kml", "geojson"] as const)
      for (const w of checkExport({ ...all, format }).warnings) expect(w.en, w.tr).not.toMatch(/[ışğİŞĞ]/);
  });
});

describe("starting the app", () => {
  /** A fresh page: new modules, so nothing is left in memory; also returns what was on screen, in order. */
  async function start(search: string) {
    vi.resetModules();
    vi.stubGlobal("window", { location: { search, pathname: "/app/" }, history: { replaceState: () => {} }, addEventListener: () => {} });
    vi.stubGlobal("fetch", async () => new Response(readFileSync("public/samples/ornek-sebeke.inp")));
    const store = (await import("../src/lib/store")).useStore;
    const project = await import("../src/lib/project");
    const shown: string[] = [];
    store.subscribe((s) => {
      const now = [...new Set(s.layers.map((l) => l.group))].join();
      if (now && shown.at(-1) !== now) shown.push(now);
    });
    await Promise.all([project.startApp(), project.startApp()]);
    vi.unstubAllGlobals();
    return { state: store.getState, shown, back: project.backToPrevious };
  }
  /** What the last visit left behind. */
  async function leaveBehind() {
    st().loadProject({ layers: [], files: {} });
    await openFiles([parcels()], "add");
    const { layers, files } = st();
    db.clear();
    db.set("pafta.project.v1", structuredClone({ layers, files }));
  }

  it("restores the last project and says so once", async () => {
    await leaveBehind();
    const { state, shown } = await start("");
    expect(shown).toEqual(["ornek-mahalle.geojson"]);
    expect(state().toasts).toHaveLength(1);
    expect(state().files["ornek-mahalle.geojson"].report?.counts.polygon).toBeGreaterThan(0);
  });

  it("a file handed over by the landing page wins; the saved project is never shown but can be brought back", async () => {
    await leaveBehind();
    db.set("pafta.handoff", [inp()]);
    const { state, shown, back } = await start("");
    expect(shown).toEqual(["ornek-sebeke.inp"]);
    expect(db.has("pafta.handoff")).toBe(false);
    expect(state().previous?.names).toEqual(["ornek-mahalle.geojson"]);
    expect(state().toasts.flatMap((t) => t.actions).map((a) => a.label)).toContain("Öncekine dön");
    await back();
    expect(shown).toEqual(["ornek-sebeke.inp", "ornek-mahalle.geojson"]);
  });

  it("the sample does the same, and a handed file that cannot be read leaves the saved project open", async () => {
    await leaveBehind();
    expect((await start("?ornek=1")).shown).toEqual(["ornek-sebeke.inp"]);
    await leaveBehind();
    db.set("pafta.handoff", [new File(["{}"], "bozuk.geojson")]);
    const { state, shown } = await start("");
    expect(shown).toEqual(["ornek-mahalle.geojson"]);
    expect(state().toasts.some((t) => t.tone === "error")).toBe(true);
  });
});
