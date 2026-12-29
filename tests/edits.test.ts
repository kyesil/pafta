/** Edits on the map, as the map sends them to the store, and what an INP export makes of them. */
import { readFileSync } from "node:fs";
import type { LineString, Point, Position } from "geojson";
import { beforeEach, describe, expect, it } from "vitest";
import { buildInp, fromWgs84Fn, issueText, parseInp, toWgs84Fn, type Feat, type Layer, type NetworkRole } from "../src/lib/formats";
import { geodesicLength } from "../src/lib/formats/util";
import { moveVertex, type VertexPath } from "../src/lib/geo";
import { changeCrs, checkExport, placeLayers } from "../src/lib/project";
import { useStore } from "../src/lib/store";
import { followersOf } from "../src/lib/topology";

const SAMPLE = readFileSync("public/samples/ornek-sebeke.inp", "utf8");
const FILE = "ornek-sebeke.inp";
const st = useStore.getState;
const layerOf = (role: NetworkRole): Layer => st().layers.find((l) => l.role === role)!;
const byId = (layers: Layer[], role: NetworkRole, id: string): Feat => layers.find((l) => l.role === role)!.features.find((f) => f.properties.id === id)!;
const point = (f: Feat): Position => (f.geometry as Point).coordinates;
const line = (f: Feat): Position[] => (f.geometry as LineString).coordinates;
const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1];
const metres = fromWgs84Fn(5255);
const shift = (p: Position, east: number, north: number): Position => {
  const [x, y] = metres(p);
  return toWgs84Fn(5255)([x + east, y + north]);
};
const near = (a: Position, b: Position, tolerance = 0.002) => expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(tolerance);

function open(epsg = 5255): void {
  st().loadProject({ layers: [], files: {} });
  const raw = parseInp(SAMPLE, FILE);
  const { layers, info } = placeLayers(raw.layers, epsg);
  st().addDataset({ ...raw, layers }, { ...info, crsHow: "guess" });
}

/** What MapView does between pressing and releasing the mouse; `alt` is held when it is pressed. */
function drag(layer: Layer, f: Feat, path: VertexPath, to: Position, alt = false): void {
  const start = path.length ? line(f)[path[0]] : point(f);
  const followers = alt ? [] : followersOf(st().layers, { layerId: layer.id, featId: f.id }, path, start);
  st().updateGeometries(
    [
      { layerId: layer.id, featId: f.id, geometry: moveVertex(f.geometry, path, to) },
      ...followers.map((x) => ({ ...x.sel, geometry: moveVertex(x.base, x.path, to) })),
    ],
    "test",
  );
}

function exported() {
  const out = buildInp(st().layers, st().files[FILE].inp, metres);
  return { ...out, back: parseInp(out.text, "out.inp") };
}

/** Every pipe, pump and valve ends exactly on the nodes it names, and there are no doubled or missing ids. */
function expectSound(back: ReturnType<typeof parseInp>): void {
  expect(back.warnings.filter((w) => w.topic !== "crs")).toEqual([]);
  for (const role of ["junction", "pipe"] as const) {
    const ids = back.layers.find((l) => l.role === role)!.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(ids.length);
  }
}

const J = "J021";
/** Pipes on the junction, with the index of the end that sits on it. */
const pipesOn = (id: string) => {
  const p = point(byId(st().layers, "junction", id));
  return layerOf("pipe")
    .features.filter((f) => same(line(f)[0], p) || same(line(f).at(-1)!, p))
    .map((f) => ({ f, at: same(line(f)[0], p) ? 0 : line(f).length - 1 }));
};

describe("INP after edits on the map", () => {
  beforeEach(() => open());

  it("reports nothing for an untouched network", () => {
    const { issues, warnings, back } = exported();
    expect(issues).toEqual([]);
    expect(warnings).toEqual([]);
    expectSound(back);
  });

  it("(a) a moved junction takes its pipes along: coordinates, links and lengths follow", () => {
    const pipes = pipesOn(J);
    expect(pipes.length).toBeGreaterThan(2);
    const to = shift(point(byId(st().layers, "junction", J)), 30, 40);
    drag(layerOf("junction"), byId(st().layers, "junction", J), [], to);

    const { back, issues, warnings } = exported();
    expectSound(back);
    expect(issues).toEqual([]);
    near(point(byId(back.layers, "junction", J)), metres(to));
    for (const { f, at } of pipes) {
      const id = f.properties.id as string;
      const now = byId(back.layers, "pipe", id);
      expect([now.properties.node1, now.properties.node2]).toEqual([f.properties.node1, f.properties.node2]);
      near(line(now).at(at ? -1 : 0)!, metres(to));
      const drawn = geodesicLength(line(byId(st().layers, "pipe", id)));
      expect(Math.abs((now.properties.length as number) / drawn - 1)).toBeLessThan(0.005);
      expect(now.properties.length).not.toBe(f.properties.length);
    }
    expect(warnings.map((w) => w.tr).join()).toContain(`${pipes.length} borunun boyu`);
    st().undo();
    expect(byId(st().layers, "pipe", pipes[0].f.properties.id as string).properties).toEqual(pipes[0].f.properties);
  });

  it("(a) dragging a pipe end by default moves the junction and the other pipes with it", () => {
    const pipes = pipesOn(J);
    const to = shift(point(byId(st().layers, "junction", J)), -25, 10);
    drag(layerOf("pipe"), pipes[0].f, [pipes[0].at], to);
    expect(point(byId(st().layers, "junction", J))).toEqual(to);
    for (const { f, at } of pipes) expect(line(byId(st().layers, "pipe", f.properties.id as string)).at(at ? -1 : 0)).toEqual(to);
    const { back, issues } = exported();
    expect(issues).toEqual([]);
    expectSound(back);
    near(point(byId(back.layers, "junction", J)), metres(to));
  });

  it("(b) a detached pipe end gets its own junction, and the report says so", () => {
    const [{ f, at }] = pipesOn(J);
    const id = f.properties.id as string;
    const to = shift(line(f)[at], 12, 5);
    drag(layerOf("pipe"), f, [at], to, true);
    const { back, issues } = exported();
    expectSound(back);
    const made = issues.find((i) => i.kind === "created")!;
    expect(issues).toHaveLength(1);
    expect(made).toMatchObject({ id, was: J, featId: f.id });
    expect(made.away).toBeCloseTo(13, 0);
    const pipe = byId(back.layers, "pipe", id);
    expect(pipe.properties[at ? "node2" : "node1"]).toBe(made.node);
    expect(pipe.properties[at ? "node1" : "node2"]).toBe(f.properties[at ? "node1" : "node2"]);
    near(point(byId(back.layers, "junction", made.node)), metres(to));
    near(point(byId(back.layers, "junction", J)), metres(point(byId(st().layers, "junction", J))));
    expect(issueText(made).tr).toContain("13 m");
    expect(issueText(made).en).toContain("no longer connected");
  });

  it("(b) an end dropped on another junction is linked to that one", () => {
    const [{ f, at }] = pipesOn(J);
    const other = byId(st().layers, "junction", "J060");
    drag(layerOf("pipe"), f, [at], point(other), true);
    const { back, issues } = exported();
    expectSound(back);
    expect(issues).toMatchObject([{ kind: "relinked", was: J, node: "J060" }]);
    expect(byId(back.layers, "pipe", f.properties.id as string).properties[at ? "node2" : "node1"]).toBe("J060");
  });

  it("(c) a pipe drawn between two junctions is linked to them, and its defaults are named", () => {
    const [a, b] = ["J003", "J050"].map((id) => point(byId(st().layers, "junction", id)));
    st().addFeature(layerOf("pipe").id, { type: "LineString", coordinates: [a, b] });
    const { back, issues, warnings } = exported();
    expectSound(back);
    expect(issues).toEqual([]);
    const drawn = back.layers.find((l) => l.role === "pipe")!.features.at(-1)!;
    expect(drawn.properties).toMatchObject({ node1: "J003", node2: "J050", diameter: 100, roughness: 130 });
    expect(Math.abs((drawn.properties.length as number) - geodesicLength([a, b]))).toBeLessThan(0.01);
    expect(back.stats!.junctions).toBe(parseInp(SAMPLE, FILE).stats!.junctions);
    expect(warnings.map((w) => w.en).join()).toContain("diameter 100 mm for 1");
  });

  it("(d) a drawn pipe with a free end gets one junction there, listed with its place", () => {
    const a = point(byId(st().layers, "junction", "J003"));
    const free = shift(a, -40, -300);
    st().addFeature(layerOf("pipe").id, { type: "LineString", coordinates: [a, free] });
    const { back, issues, warnings } = exported();
    expectSound(back);
    expect(issues).toMatchObject([{ kind: "created", at: free }]);
    expect(issues[0].was).toBeUndefined();
    near(point(byId(back.layers, "junction", issues[0].node)), metres(free));
    expect(warnings.map((w) => w.tr).join()).toContain("1 kavşağın kotu yok");
  });

  it("says when a free end only touches a pipe, and leaves out a pipe that ends where it starts", () => {
    const long = layerOf("pipe").features.find((f) => line(f).length === 2 && (f.properties.length as number) > 60)!;
    const [p, q] = line(long).map((c) => metres(c));
    const middle = toWgs84Fn(5255)([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    const pipes = layerOf("pipe").id;
    st().addFeature(pipes, { type: "LineString", coordinates: [shift(middle, 0, 700), middle] });
    st().addFeature(pipes, { type: "LineString", coordinates: [middle, shift(middle, 5, 5), middle] }, { id: "HALKA" });
    const { issues, back } = exported();
    expect(issues.find((i) => i.kind === "created" && i.touches)).toMatchObject({ touches: long.properties.id });
    expect(issues.find((i) => i.kind === "loop")).toMatchObject({ id: "HALKA" });
    expect(byId(back.layers, "pipe", "HALKA")).toBeUndefined();
  });

  it("names elements that were deleted but are still used in other sections", () => {
    const pump = layerOf("pump").features[0];
    const used = (st().files[FILE].inp!.sections.CONTROLS ?? []).join("\n");
    st().removeFeatures([{ layerId: layerOf("pump").id, featId: pump.id }]);
    const text = exported().warnings.map((w) => w.tr).join("\n");
    if (used.includes(pump.properties.id as string)) expect(text).toContain(`${pump.properties.id} [CONTROLS]`);
    else expect(text).not.toContain("[CONTROLS]");
  });

  it("keeps two networks with the same ids apart", () => {
    const raw = parseInp(SAMPLE, "ikinci.inp");
    const moved = raw.layers.map((l) => ({
      ...l,
      features: l.features.map((f) => ({
        ...f,
        geometry: f.geometry.type === "Point" ? { type: "Point" as const, coordinates: [point(f)[0] + 5000, point(f)[1]] } : { type: "LineString" as const, coordinates: line(f).map((p) => [p[0] + 5000, p[1]]) },
      })),
    }));
    const { layers, info } = placeLayers(moved, 5255);
    st().addDataset({ ...raw, layers }, info);
    const { back, issues, warnings } = exported();
    expectSound(back);
    expect(issues.filter((i) => i.kind === "created")).toEqual([]);
    expect(back.stats!.pipes).toBe(raw.stats!.pipes * 2);
    // No pipe of one network reaches into the other, 5 km away.
    for (const f of back.layers.find((l) => l.role === "pipe")!.features) expect(Math.abs(line(f)[0][0] - line(f).at(-1)![0])).toBeLessThan(2000);
    expect(warnings.map((w) => w.en).join()).toContain("shared a name");
  });
});

describe("changing the coordinate system", () => {
  it("re-reads what is on the map now: moved and new features, attributes and lengths stay", () => {
    open(5254);
    const before = st().layers;
    const j = byId(before, "junction", J);
    const raw = fromWgs84Fn(5254);
    const to = toWgs84Fn(5254)([raw(point(j))[0] + 15, raw(point(j))[1]]);
    drag(layerOf("junction"), j, [], to);
    st().setProps([{ layerId: layerOf("junction").id, featId: j.id }], "demand", 99);
    const added = st().addFeature(layerOf("junction").id, { type: "Point", coordinates: shift(to, 1, 1) }, { id: "YENI" });
    const edited = st().layers;
    const fileXY = (epsg: number) => st().layers.flatMap((l) => l.features).map((f) => (f.geometry.type === "Point" ? point(f) : line(f)[0])).map(fromWgs84Fn(epsg));
    const was = fileXY(5254);

    // Through a system with a datum shift and back out: nothing may creep.
    for (const epsg of [2321, 32636, 5255]) expect(changeCrs(FILE, epsg)).toBe(true);
    expect(st().files[FILE]).toMatchObject({ epsg: 5255, crsHow: "user" });
    fileXY(5255).forEach((p, i) => near(p, was[i], 1e-5));
    expect(layerOf("junction").features.find((f) => f.id === added)?.properties.id).toBe("YENI");
    expect(byId(st().layers, "junction", J).properties.demand).toBe(99);
    expect(exported().issues).toEqual([]);

    // The history stays usable, and the system goes back together with the geometry.
    useStore.setState({ fit: null });
    for (let i = 0; i < 3; i++) st().undo();
    // The view follows the drawing to where it was.
    const [west, , east] = st().fit!.bounds;
    const x = point(byId(edited, "junction", J))[0];
    expect(west < x && x < east).toBe(true);
    expect(st().files[FILE].epsg).toBe(5254);
    expect(st().layers).toBe(edited);
    st().undo();
    expect(st().layers.flatMap((l) => l.features).some((f) => f.id === added)).toBe(false);
    for (let i = 0; i < 4; i++) st().redo();
    expect(st().files[FILE].epsg).toBe(5255);
  });

  it("refuses a system that would throw the drawing off the globe", () => {
    open();
    const { layers, files } = st();
    expect(changeCrs(FILE, 4326)).toBe(false);
    expect(st().layers).toBe(layers);
    expect(st().files).toBe(files);
  });

  it("goes to no system and back without losing the file's numbers", () => {
    open();
    const xy = metres(point(byId(st().layers, "junction", J)));
    expect(changeCrs(FILE, 0)).toBe(true);
    const id = byId(st().layers, "junction", J);
    drag(layerOf("junction"), id, [], [point(id)[0] + 10 / 111_319.49, point(id)[1]]);
    expect(changeCrs(FILE, 5255)).toBe(true);
    near(metres(point(byId(st().layers, "junction", J))), [xy[0] + 10, xy[1]], 0.001);
    expect(st().files[FILE].origin).toBeUndefined();
  });

  it("takes along what was drawn beside the only open file", () => {
    open();
    const id = st().addLayer("line");
    const a = point(byId(st().layers, "junction", "J003"));
    st().addFeature(id, { type: "LineString", coordinates: [a, shift(a, 50, 0)] });
    changeCrs(FILE, 5256);
    const drawn = st().layers.find((l) => l.id === id)!.features[0];
    expect(line(drawn)[0]).toEqual(point(byId(st().layers, "junction", "J003")));
  });

  it("an unconfirmed guess is named at export until it is confirmed", () => {
    open();
    const req = () => ({ format: "geojson" as const, layerIds: st().layers.map((l) => l.id), epsg: 4326, fileName: "x" });
    expect(checkExport(req()).warnings.some((w) => w.en.includes("not confirmed"))).toBe(true);
    st().answerCrs(FILE, "user");
    expect(checkExport(req()).warnings.some((w) => w.en.includes("not confirmed"))).toBe(false);
  });
});
