/** Layer visibility, where drawings land, names in two languages, export previews and saving. */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, fail } = vi.hoisted(() => ({ db: new Map<string, unknown>(), fail: { with: "" } }));
vi.mock("idb-keyval", () => {
  const write = async (job: () => void) => {
    if (fail.with) throw Object.assign(new Error("no"), { name: fail.with });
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

import { drawTarget } from "../src/lib/draw";
import { exportLayers, previewExport, type ExportFormatId, type Layer } from "../src/lib/formats";
import { crsName } from "../src/lib/formats/crs";
import { openWarnings } from "../src/lib/formats/report";
import { useLang } from "../src/lib/i18n";
import { groupLabel, layerLabel } from "../src/lib/names";
import { foreignProject, loadCurrent, saveCurrent, storage } from "../src/lib/persist";
import { openFiles } from "../src/lib/project";
import { layerFields, saveNow, useStore } from "../src/lib/store";
import { COMPACT_DEFAULT, layoutOf, RAIL, useUi } from "../src/lib/ui";

const st = useStore.getState;
const role = (r: string) => st().layers.find((l) => l.role === r)!;
const visible = () => st().layers.filter((l) => l.visible).map((l) => l.role);
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(async () => {
  db.clear();
  fail.with = "";
  storage.readOnly = false;
  useLang.setState({ lang: "tr" });
  st().loadProject({ layers: [], files: {} });
  await openFiles([new File([readFileSync("public/samples/ornek-sebeke.inp")], "ornek-sebeke.inp")], "add");
});

describe("visibility", () => {
  it("shows one layer alone and brings back exactly what was visible", () => {
    st().patchLayer(role("valve").id, { visible: false });
    const before = visible();
    st().isolateLayer(role("pipe").id);
    expect(visible()).toEqual(["pipe"]);
    // Going on to another layer still remembers the first view.
    st().isolateLayer(role("tank").id);
    expect(visible()).toEqual(["tank"]);
    st().restoreVisibility();
    expect(visible()).toEqual(before);
    expect(st().isolation).toBeNull();
  });

  it("shows and hides a whole file, and undo leaves visibility alone", () => {
    const pipe = role("pipe");
    st().setProps([{ layerId: pipe.id, featId: pipe.features[0].id }], "not", "x");
    st().setVisible(st().layers.map((l) => l.id), false);
    expect(visible()).toEqual([]);
    st().undo();
    expect(role("pipe").features[0].properties.not).toBeUndefined();
    expect(visible()).toEqual([]);
  });
});

describe("where a drawing lands", () => {
  it("draws pipes and junctions in a network, whatever layer was clicked last", () => {
    for (const r of ["valve", "pump", "junction"]) expect(drawTarget(st().layers, role(r).id, "line")?.role).toBe("pipe");
    for (const r of ["tank", "pipe"]) expect(drawTarget(st().layers, role(r).id, "point")?.role).toBe("junction");
  });

  it("draws a valve when that layer was picked beside the tools", () => {
    expect(drawTarget(st().layers, role("pipe").id, "line", role("valve").id)?.role).toBe("valve");
    // A pick of another kind does not count.
    expect(drawTarget(st().layers, role("pipe").id, "line", role("tank").id)?.role).toBe("pipe");
  });

  it("uses the active layer of a plain file, else a layer of its own", () => {
    const plain = { ...role("pipe"), id: "p", role: undefined, group: "x.kml" } as Layer;
    expect(drawTarget([plain], "p", "line")?.id).toBe("p");
    expect(drawTarget([plain], "p", "polygon")).toBeNull();
  });
});

describe("names", () => {
  it("translates the names Pafta gave and no others", () => {
    expect(st().layers.map((l) => layerLabel(l, "en"))).toEqual(["Pipes", "Pumps", "Valves", "Junctions", "Reservoirs", "Tanks"]);
    expect(layerLabel({ name: "Ana Borular", kind: "line", role: "pipe", group: "a.inp" }, "en")).toBe("Ana Borular");
    expect(layerLabel({ name: "YOL (çizgi)", kind: "line", group: "a.kml" } as Layer, "en")).toBe("YOL (lines)");
    expect([groupLabel("Çizimlerim", "en"), groupLabel("a.inp", "en")]).toEqual(["My drawings", "a.inp"]);
    expect(crsName(32636, "en")).toBe("WGS 84 / UTM 36N (6°)");
    expect(crsName(32636)).toBe("WGS 84 / UTM 36K (6°)");
  });

  it("does not warn about the coordinate system of the sample, which is known", () => {
    const warning = { tr: "a", en: "a", topic: "crs" };
    const report = { ...st().files["ornek-sebeke.inp"].report!, warnings: [warning] } as never;
    expect(openWarnings(report, "guess")).toHaveLength(1);
    expect(openWarnings(report, "sample")).toHaveLength(0);
  });
});

describe("table and export", () => {
  it("lists a field that first appears after thousands of rows", () => {
    const pipe = role("pipe");
    const features = Array.from({ length: 5000 }, (_, i) => ({ ...pipe.features[0], id: `f${i}`, properties: { [i === 4999 ? "son" : "ilk"]: 1 } }));
    expect(layerFields({ ...pipe, features })).toEqual(["ilk", "son"]);
  });

  it("previews the same losses an export then reports", () => {
    for (const format of ["dxf", "shp", "geojson", "kml", "csv", "inp"] as ExportFormatId[]) {
      const layers = format === "csv" ? [role("pipe")] : st().layers;
      const opts = { format, epsg: 5255, fileName: "x", inp: st().files["ornek-sebeke.inp"].inp } as never;
      expect(previewExport(layers, opts).warnings, format).toEqual(exportLayers(layers, opts).warnings);
    }
  });
});

describe("saving", () => {
  it("says when it saved, and why it could not", async () => {
    saveNow();
    await settle();
    expect(st().save).toMatchObject({ state: "saved", at: expect.any(Number) });
    fail.with = "QuotaExceededError";
    saveNow();
    await settle();
    expect(st().save).toMatchObject({ state: "failed", why: "full" });
    fail.with = "InvalidStateError";
    saveNow();
    await settle();
    expect(st().save).toMatchObject({ state: "failed", why: "blocked" });
    fail.with = "";
    saveNow();
    await settle();
    expect(st().save.state).toBe("saved");
  });

  it("writes nothing from a tab that does not hold the project", async () => {
    saveNow();
    await settle();
    const before = structuredClone(db.get("pafta.project.v1"));
    storage.readOnly = true;
    st().removeLayer(role("tank").id);
    saveNow();
    await settle();
    expect(st().save.state).toBe("elsewhere");
    expect(db.get("pafta.project.v1")).toEqual(before);
  });

  it("notices a project another tab has written since", async () => {
    await saveCurrent({ layers: st().layers, files: st().files });
    expect(await foreignProject()).toBeNull();
    const other = { ...((await loadCurrent()) as object), stamp: "other" };
    db.set("pafta.project.v1", other);
    expect((await foreignProject())?.stamp).toBe("other");
  });
});

describe("layout", () => {
  const all = { layers: true, inspector: true, table: true };
  const has = { layers: true, selection: true };

  it("keeps both side panels on a 1366 px screen and one on a 1024 px screen", () => {
    const ui = useUi.getState();
    const wide = layoutOf({ ...ui, vw: 1366, vh: 768 }, has, all);
    expect([wide.leftOpen, wide.rightOpen]).toEqual([true, true]);
    for (const front of ["layers", "inspector"] as const) {
      const l = layoutOf({ ...ui, vw: 1024, vh: 768, front }, has, all);
      expect([l.leftOpen, l.rightOpen]).toEqual([front === "layers", front === "inspector"]);
      expect(1024 - l.left - l.right).toBeGreaterThan(560);
      expect(Math.min(l.left, l.right)).toBeGreaterThanOrEqual(RAIL);
    }
  });

  it("gives the compact table its own height", () => {
    const ui = { ...useUi.getState(), vw: 1366, vh: 768 };
    expect(layoutOf({ ...ui, compact: true, compactHeight: COMPACT_DEFAULT }, has, all).tableHeight).toBe(COMPACT_DEFAULT);
    expect(layoutOf({ ...ui, compact: false, tableHeight: 5000 }, has, all).tableHeight).toBeLessThan(768 * 0.7);
  });
});
