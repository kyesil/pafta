/** Project-wide search: what it finds, in which order, and how long it takes. */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { parseInp, type Feat, type Layer, type Props } from "../src/lib/formats";
import { useLang } from "../src/lib/i18n";
import { fold, search, searchSteps, type Found } from "../src/lib/search";

const layer = (name: string, props: Props[], more: Partial<Layer> = {}): Layer =>
  ({ id: name, name, kind: "point", group: "t.geojson", visible: true, color: "#000", features: props.map((properties, i): Feat => ({ id: `${name}-${i}`, geometry: { type: "Point", coordinates: [33, 39] }, properties })), ...more }) as Layer;

function run(layers: Layer[], query: string, limit?: number): Found {
  const steps = searchSteps(layers, query, limit);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

beforeEach(() => useLang.setState({ lang: "tr" }));

describe("search", () => {
  const sample = parseInp(readFileSync("public/samples/ornek-sebeke.inp", "utf8"), "ornek-sebeke.inp").layers;

  it("finds a pipe by its id, before anything else that holds it", () => {
    const r = run(sample, "b110");
    expect(r.hits[0]).toMatchObject({ field: "id", value: "B110" });
  });

  it("ranks the id, then its parts, then whole values, then parts of values", () => {
    const l = layer("a", [{ ad: "x", not: "a 110 b" }, { ad: "y", cap: 110 }, { ad: "B110" }, { ad: "110-A" }, { ad: "110" }, { ad: "z", cap: "1100" }]);
    expect(run([l], "110").hits.map((h) => h.value)).toEqual(["110", "110-A", "B110", "110", "1100", "a 110 b"]);
    expect(run([l], "110").hits[3]).toMatchObject({ field: "cap", name: "y" });
  });

  it("makes no difference between capitals and Turkish letters", () => {
    expect(new Set(["İÇME SUYU", "ıçme suyu", "icme suyu"].map(fold)).size).toBe(1);
    const l = layer("a", [{ cins: "İçme Suyu" }]);
    for (const q of ["ICME", "içme", "suyu İÇME"]) expect(run([l], q).total).toBe(1);
  });

  it("matches words found in different fields and says which", () => {
    const l = layer("a", [{ MALZEME: "PVC", CAP: 110 }, { MALZEME: "PE", CAP: 110 }, { ETIKET: "110 lük PVC", CAP: 90 }]);
    const r = run([l], "pvc 110");
    expect(r.total).toBe(2);
    expect(r.hits.map((h) => [h.field, h.value])).toEqual([["MALZEME, CAP", "PVC · 110"], ["ETIKET", "110 lük PVC"]]);
  });

  it("finds a decimal written with a comma, layer names in either language, and hidden layers", () => {
    expect(run([layer("a", [{ kot: 96.4 }], { visible: false })], "96,4").total).toBe(1);
    useLang.setState({ lang: "en" });
    expect(run(sample, "valves").layers.map((l) => l.role)).toEqual(["valve"]);
    expect(run(sample, "vanalar").layers.map((l) => l.role)).toEqual(["valve"]);
  });

  it("counts everything but returns no more than asked", () => {
    const r = run([layer("a", Array.from({ length: 500 }, () => ({ cap: 110 })))], "110", 200);
    expect([r.hits.length, r.total]).toEqual([200, 500]);
    expect(run(sample, "  ")).toEqual({ layers: [], hits: [], total: 0 });
  });

  it("sees an attribute that was changed", () => {
    const l = layer("a", [{ ad: "eski" }]);
    expect(run([l], "yeni").total).toBe(0);
    const f = { ...l.features[0], properties: { ad: "yeni" } };
    expect(run([{ ...l, features: [f] }], "yeni").total).toBe(1);
  });

  it("gives way to a newer search", async () => {
    const stop = new AbortController();
    const slow = search([layer("a", Array.from({ length: 60_000 }, (_, i) => ({ ad: `Boru ${i}`, cins: "PVC" })))], "boru", stop.signal);
    stop.abort();
    expect(await slow).toBeNull();
  });

  it("searches 100,000 features in slices that leave the page free", () => {
    const l = layer("a", Array.from({ length: 100_000 }, (_, i) => ({ ad: `B${i}`, cap: 110, cins: "PVC", yil: 2000 + (i % 25), semt: "Örnek Mahalle" })));
    run([l], "x"); // builds the index
    const steps = searchSteps([l], "b99999");
    const from = performance.now();
    let longest = 0;
    for (let at = from; ; at = performance.now()) {
      const s = steps.next();
      longest = Math.max(longest, performance.now() - at);
      if (s.done) {
        expect(s.value.hits[0].value).toBe("B99999");
        break;
      }
    }
    // Far above what it takes; only a search that has become quadratic or unsliced fails.
    expect(performance.now() - from).toBeLessThan(1500);
    expect(longest).toBeLessThan(200);
  });
});
