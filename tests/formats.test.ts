import { existsSync, readFileSync } from "node:fs";
import { unzipSync, zipSync } from "fflate";
import type { LineString, Point, Polygon, Position } from "geojson";
import { describe, expect, it } from "vitest";
import {
  detectFormat,
  exportLayers,
  fromWgs84Fn,
  guessCrs,
  layersBounds,
  parseGeoJson,
  parseInp,
  parseKml,
  parseNcz,
  parseShpZip,
  readAny,
  toWgs84,
  writeCsv,
  writeDxf,
  writeGeoJson,
  writeInp,
  writeKml,
  writeShpZip,
  type Layer,
  type Props,
} from "../src/lib/formats";
import { aciColor, dxfLayerNames, encodeDxf } from "../src/lib/formats/dxf";
import { parseLabel } from "../src/lib/formats/ncz";
import { dbfFieldNames, parseDbf, prjWkt } from "../src/lib/formats/shp";

const SAMPLE_INP = readFileSync("public/samples/ornek-sebeke.inp", "utf8");
const SAMPLE_GEOJSON = readFileSync("public/samples/ornek-mahalle.geojson", "utf8");
const REAL_NCZ = process.env.PAFTA_REAL_NCZ ?? "";

const utf8 = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;
const arrayBuffer = (d: Uint8Array): ArrayBuffer => d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) as ArrayBuffer;
const byName = (layers: Layer[], name: string): Layer => {
  const layer = layers.find((l) => l.name === name);
  if (!layer) throw new Error(`no layer ${name}: ${layers.map((l) => l.name).join(", ")}`);
  return layer;
};
const byRole = (layers: Layer[], role: string): Layer => {
  const layer = layers.find((l) => l.role === role);
  if (!layer) throw new Error(`no layer with role ${role}`);
  return layer;
};

let ids = 0;
function layer(name: string, kind: Layer["kind"], features: { geometry: Layer["features"][number]["geometry"]; properties: Props }[], extra: Partial<Layer> = {}): Layer {
  return {
    id: `t${ids++}`, name, kind, color: "#1470d6", visible: true, group: "test",
    features: features.map((f) => ({ id: `tf${ids++}`, ...f })), ...extra,
  };
}

/** A few features around 33°E 39°N in lon/lat, with Turkish text. */
function demoLayers(): Layer[] {
  return [
    layer("Vanalar ve Çeşmeler", "point", [
      { geometry: { type: "Point", coordinates: [33.001, 39.001] }, properties: { AD: "Şadırvan Çeşmesi", KOT: 1051.25, sayı: 3, açık: true } },
      { geometry: { type: "Point", coordinates: [33.002, 39.0015] }, properties: { AD: "İğdır Vanası", KOT: 1049, sayı: 7, açık: false } },
    ]),
    layer("Şebeke", "line", [
      { geometry: { type: "LineString", coordinates: [[33.001, 39.001], [33.0015, 39.0012], [33.002, 39.0015]] }, properties: { CAP: 110, MALZEME: "PVC", "çok uzun alan adı": "ğüşiöç" } },
      { geometry: { type: "MultiLineString", coordinates: [[[33.0, 39.0], [33.001, 39.0]], [[33.002, 39.0], [33.003, 39.0]]] }, properties: { CAP: 63, MALZEME: "PE", "çok uzun alan adı": null } },
    ], { color: "#c2452d" }),
    layer("Parseller", "polygon", [
      {
        geometry: { type: "Polygon", coordinates: [[[33.0, 39.0], [33.004, 39.0], [33.004, 39.003], [33.0, 39.003], [33.0, 39.0]], [[33.001, 39.001], [33.001, 39.002], [33.002, 39.002], [33.002, 39.001], [33.001, 39.001]]] },
        properties: { ad: "Ada 101 <merkez> & \"köşe\"", alan_m2: 1250.5 },
      },
    ]),
    layer("Notlar", "text", [
      { geometry: { type: "Point", coordinates: [33.0025, 39.0005] }, properties: { text: "110 PVC şebeke", angle: 30, height: 2.5 } },
    ]),
  ];
}

function maxShift(a: Position[], b: Position[]): number {
  expect(a.length).toBe(b.length);
  return Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));
}

// ------------------------------------------------------------------------------------------ INP

const SMALL_INP = `[TITLE]
Küçük ağ

[JUNCTIONS]
;ID\tElev\tDemand\tPattern
 J1\t100\t1.5\tP1\t;ilk kavşak
 J2  102  0.5
 J3  104  0   ;koordinatı yok

[PIPES]
;ID Node1 Node2 Length Diameter Roughness MinorLoss Status
 P1 R1 J1 120 150 130 0 Open ;besleme
 P2 J1 J2 80.5 100 140 0.2 CV
 P3 J2 J3 50 100 140 0 Open
 P4 J2 T1 60 100 140 0 Open

[COORDINATES]
 R1  0 0
 J1  100  0
 J2  100  80
 T1  160  80

[RESERVOIRS]
 R1 130

[TANKS]
 T1 120 2 0.5 4 10 0

[PUMPS]
 PU1 R1 J1 HEAD C1 SPEED 1.1

[VALVES]
 V1 J1 J2 100 prv 25 0

[VERTICES]
 P2 110 40
 P2 105 60

[CURVES]
 C1 10 40

[PATTERNS]
 P1 1.0 1.2 0.8

[OPTIONS]
 Units LPS
 Headloss H-W

[END]
`;

describe("INP", () => {
  it("reads elements into role layers, tolerating comments, tabs and any section order", () => {
    const ds = parseInp(SMALL_INP, "kucuk.inp");
    expect(ds.format).toBe("inp");
    expect(ds.layers.map((l) => `${l.name}:${l.role}:${l.kind}:${l.features.length}`).sort()).toEqual(
      ["Borular:pipe:line:3", "Depolar:tank:point:1", "Kavşaklar:junction:point:2", "Kaynaklar:reservoir:point:1", "Pompalar:pump:line:1", "Vanalar:valve:line:1"].sort(),
    );
    expect(ds.layers.every((l) => l.visible && l.group === "kucuk.inp" && /^#[0-9a-f]{6}$/.test(l.color))).toBe(true);
    expect(byRole(ds.layers, "junction").features[0].properties).toEqual({ id: "J1", elevation: 100, demand: 1.5, pattern: "P1" });
    const p2 = byRole(ds.layers, "pipe").features.find((f) => f.properties.id === "P2");
    expect(p2?.properties).toEqual({ id: "P2", node1: "J1", node2: "J2", length: 80.5, diameter: 100, roughness: 140, minorLoss: 0.2, status: "CV" });
    expect((p2?.geometry as LineString).coordinates).toEqual([[100, 0], [110, 40], [105, 60], [100, 80]]);
    expect(byRole(ds.layers, "tank").features[0].properties).toMatchObject({ id: "T1", elevation: 120, initLevel: 2, minLevel: 0.5, maxLevel: 4, diameter: 10, minVol: 0 });
    expect(byRole(ds.layers, "reservoir").features[0].properties).toMatchObject({ id: "R1", head: 130 });
    expect(byRole(ds.layers, "pump").features[0].properties).toEqual({ id: "PU1", node1: "R1", node2: "J1", parameters: "HEAD C1 SPEED 1.1" });
    expect(byRole(ds.layers, "valve").features[0].properties).toMatchObject({ type: "PRV", setting: 25, diameter: 100 });
    // J3 has no coordinates: the node and the pipe to it are skipped, with a sentence each.
    expect(ds.warnings.some((w) => w.tr.includes("J3"))).toBe(true);
    expect(ds.warnings.some((w) => w.tr.includes("P3"))).toBe(true);
    // Every section is kept, the parsed ones too.
    expect(ds.inp?.order).toEqual(["TITLE", "JUNCTIONS", "PIPES", "COORDINATES", "RESERVOIRS", "TANKS", "PUMPS", "VALVES", "VERTICES", "CURVES", "PATTERNS", "OPTIONS", "END"]);
    expect(ds.inp?.sections.PIPES).toContain(" P1 R1 J1 120 150 130 0 Open ;besleme");
    expect(ds.inp?.sections.CURVES).toEqual([" C1 10 40", ""]);
  });

  it("refuses text that is not an EPANET file", () => {
    expect(() => parseInp("hello\nworld", "x.inp")).toThrow(/EPANET/);
  });

  it("reads the sample network", () => {
    const ds = parseInp(SAMPLE_INP, "ornek-sebeke.inp");
    expect(ds.stats).toMatchObject({ reservoirs: 1, tanks: 2, pumps: 1, valves: 3 });
    expect(ds.stats?.pipes).toBeGreaterThanOrEqual(350);
    expect(ds.stats?.pipes).toBeLessThanOrEqual(500);
    // The title names the system; without that note the zone can only be guessed.
    expect(ds.crs).toEqual({ epsg: 5255, source: "file" });
    const unnamed = parseInp(SAMPLE_INP.replace("EPSG:5255", "TM33"), "ornek-sebeke.inp");
    expect(unnamed.crs.source).toBe("guess");
    expect(unnamed.crs.candidates).toContain(5255);
    const diameters = byRole(ds.layers, "pipe").features.map((f) => f.properties.diameter as number);
    expect(Math.min(...diameters)).toBe(63);
    expect(Math.max(...diameters)).toBe(315);
  });

  it("round-trips the sample: same elements, coordinates within 1 cm, other sections untouched", () => {
    const raw = parseInp(SAMPLE_INP, "ornek-sebeke.inp");
    const ds = toWgs84(raw, 5255);
    const [lon, lat] = (byRole(ds.layers, "tank").features[0].geometry as Point).coordinates;
    expect(lon).toBeGreaterThan(32.9);
    expect(lon).toBeLessThan(33.1);
    expect(lat).toBeGreaterThan(38.9);
    expect(lat).toBeLessThan(39.1);

    const text = writeInp(ds.layers, ds.inp, fromWgs84Fn(5255));
    const again = parseInp(text, "ornek-sebeke.inp");
    expect(again.warnings).toEqual([]);
    expect(again.stats).toEqual(raw.stats);
    expect(again.inp?.order).toEqual(raw.inp?.order);
    for (const role of ["junction", "reservoir", "tank", "pipe", "pump", "valve"]) {
      const a = byRole(raw.layers, role).features;
      const b = byRole(again.layers, role).features;
      expect(b.map((f) => f.properties)).toEqual(a.map((f) => f.properties));
      a.forEach((f, i) => {
        const pa = f.geometry.type === "Point" ? [f.geometry.coordinates] : (f.geometry as LineString).coordinates;
        const g = b[i].geometry;
        const pb = g.type === "Point" ? [g.coordinates] : (g as LineString).coordinates;
        expect(maxShift(pa, pb)).toBeLessThan(0.01);
      });
    }
    const generated = ["JUNCTIONS", "RESERVOIRS", "TANKS", "PIPES", "PUMPS", "VALVES", "COORDINATES", "VERTICES"];
    for (const name of raw.inp?.order ?? []) {
      if (generated.includes(name)) continue;
      expect(again.inp?.sections[name], name).toEqual(raw.inp?.sections[name]);
      // Byte for byte in the text too.
      if (name !== "END") expect(text).toContain(`[${name}]\n${raw.inp?.sections[name].join("\n")}\n`);
    }
  });

  it("writes plain layers as pipes and junctions, snapping line ends to shared nodes", () => {
    const layers = [
      layer("çizgiler", "line", [
        { geometry: { type: "LineString", coordinates: [[33.0, 39.0], [33.0005, 39.0002], [33.001, 39.0]] }, properties: { CAP: 160 } },
        { geometry: { type: "LineString", coordinates: [[33.001, 39.0], [33.002, 39.0]] }, properties: { id: "ANA 1", length: 91.5 } },
      ]),
      layer("noktalar", "point", [{ geometry: { type: "Point", coordinates: [33.002, 39.0] }, properties: { AD: "son", KOT: 1010.5 } }]),
      layer("parseller", "polygon", []),
    ];
    const text = writeInp(layers, undefined, fromWgs84Fn(5255));
    const ds = parseInp(text, "yeni.inp");
    expect(ds.stats).toMatchObject({ junctions: 3, pipes: 2, reservoirs: 0 });
    const pipes = byRole(ds.layers, "pipe").features.map((f) => f.properties);
    expect(pipes[0]).toMatchObject({ diameter: 160, roughness: 130, status: "Open" });
    // Length measured on the globe when none is given: two legs of about 48.6 m.
    expect(pipes[0].length as number).toBeGreaterThan(96);
    expect(pipes[0].length as number).toBeLessThan(98.5);
    expect(pipes[1]).toMatchObject({ id: "ANA_1", length: 91.5, diameter: 100 });
    expect(pipes[0].node2).toBe(pipes[1].node1);
    const end = byRole(ds.layers, "junction").features.find((f) => f.properties.id === pipes[1].node2);
    expect(end?.properties.elevation).toBe(1010.5);
    expect(ds.inp?.sections.OPTIONS.join("\n")).toMatch(/Units\s+LPS[\s\S]*Headloss\s+H-W/);
    expect(ds.inp?.order).toEqual(["TITLE", "JUNCTIONS", "PIPES", "OPTIONS", "TIMES", "REPORT", "COORDINATES", "VERTICES", "END"]);
    expect(text.trimEnd().endsWith("[END]")).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------ GeoJSON

describe("GeoJSON", () => {
  it("splits by geometry family and explodes collections", () => {
    const text = JSON.stringify({
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { a: 1, nested: { x: 1 } }, geometry: { type: "Point", coordinates: [33, 39] } },
        { type: "Feature", properties: { a: 2 }, geometry: { type: "MultiLineString", coordinates: [[[33, 39], [33.1, 39.1]]] } },
        { type: "Feature", properties: { a: 3 }, geometry: { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [33.2, 39.2] }, { type: "Polygon", coordinates: [[[33, 39], [33.1, 39], [33.1, 39.1], [33, 39]]] }] } },
        { type: "Feature", properties: { a: 4 }, geometry: null },
        { type: "Feature", properties: { a: 5 }, geometry: { type: "LineString", coordinates: [[33, 39]] } },
      ],
    });
    const ds = parseGeoJson(text, "veri.geojson");
    expect(ds.layers.map((l) => `${l.name}:${l.kind}:${l.features.length}`)).toEqual(["veri (nokta):point:2", "veri (çizgi):line:1", "veri (alan):polygon:1"]);
    expect(ds.layers[0].features[0].properties).toEqual({ a: 1, nested: '{"x":1}' });
    expect(ds.crs).toEqual({ epsg: 4326, source: "lonlat" });
    expect(ds.warnings.length).toBe(2);
  });

  it("splits by a layer property and honours a legacy crs member", () => {
    const text = JSON.stringify({
      type: "FeatureCollection",
      crs: { type: "name", properties: { name: "urn:ogc:def:crs:EPSG::5256" } },
      features: [
        { type: "Feature", properties: { KATMAN: "ANA HAT" }, geometry: { type: "LineString", coordinates: [[487000, 4202000], [487100, 4202050]] } },
        { type: "Feature", properties: { KATMAN: "ŞEBEKE" }, geometry: { type: "LineString", coordinates: [[487100, 4202050], [487200, 4202000]] } },
        { type: "Feature", properties: { KATMAN: "ŞEBEKE" }, geometry: { type: "Point", coordinates: [487200, 4202000] } },
      ],
    });
    const ds = parseGeoJson(text, "ag.json");
    expect(ds.layers.map((l) => `${l.name}:${l.kind}`)).toEqual(["ANA HAT:line", "ŞEBEKE (çizgi):line", "ŞEBEKE (nokta):point"]);
    expect(ds.crs).toEqual({ epsg: 5256, source: "file" });
  });

  it("accepts a single Feature and a bare geometry, and refuses other JSON", () => {
    expect(parseGeoJson('{"type":"Feature","properties":null,"geometry":{"type":"Point","coordinates":[33,39]}}', "a.geojson").layers[0].features.length).toBe(1);
    expect(parseGeoJson('{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]}', "b.geojson").layers[0].kind).toBe("polygon");
    expect(() => parseGeoJson('{"hello":1}', "c.json")).toThrow(/GeoJSON/);
    expect(() => parseGeoJson("not json", "d.json")).toThrow(/JSON/);
  });

  it("reads the sample parcels and hydrants", () => {
    const ds = parseGeoJson(SAMPLE_GEOJSON, "ornek-mahalle.geojson");
    expect(ds.layers.map((l) => `${l.kind}:${l.features.length}`)).toEqual(["polygon:40", "point:15"]);
    expect(ds.layers[0].features[0].properties).toMatchObject({ ad: "Ada 101" });
    expect(ds.layers[1].features[0].properties).toMatchObject({ tip: "hidrant", no: "YM-01" });
    expect(ds.crs.epsg).toBe(4326);
  });

  it("round-trips layers through writeGeoJson", () => {
    const layers = demoLayers();
    const text = writeGeoJson(layers);
    expect(JSON.parse(text).features.length).toBe(6);
    const ds = parseGeoJson(text, "out.geojson");
    expect(ds.layers.map((l) => `${l.name}:${l.kind}`)).toEqual(["Vanalar ve Çeşmeler:point", "Şebeke:line", "Parseller:polygon", "Notlar:point"]);
    layers.forEach((l, i) => {
      expect(ds.layers[i].features.map((f) => f.geometry)).toEqual(l.features.map((f) => f.geometry));
      expect(ds.layers[i].features.map((f) => f.properties)).toEqual(l.features.map((f) => ({ ...f.properties, layer: l.name })));
    });
  });
});

// ------------------------------------------------------------------------------------------ KML

const SMALL_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
<Style id="red"><LineStyle><color>ff0000ff</color><width>3</width></LineStyle></Style>
<Folder><name>Hatlar</name>
<Placemark><name>Ana hat</name><description>İsale</description><styleUrl>#red</styleUrl>
<ExtendedData><Data name="CAP"><value>200</value></Data><Data name="kod"><value>007</value></Data></ExtendedData>
<LineString><coordinates>33.0,39.0,0 33.1,39.1,0</coordinates></LineString></Placemark>
<Placemark><name>Yan hat</name><styleUrl>#red</styleUrl><LineString><coordinates>33.1,39.1 33.2,39.1</coordinates></LineString></Placemark>
</Folder>
<Placemark><name>Depo</name><Point><coordinates>33.05,39.05</coordinates></Point></Placemark>
<Placemark><name>Boş</name></Placemark>
</Document></kml>`;

describe("KML", () => {
  it("groups by folder, keeps data, drops style but keeps a shared stroke as layer colour", () => {
    const ds = parseKml(utf8(SMALL_KML), "veri.kml");
    expect(ds.crs).toEqual({ epsg: 4326, source: "file" });
    expect(ds.layers.map((l) => `${l.name}:${l.kind}:${l.features.length}`)).toEqual(["Hatlar:line:2", "veri:point:1"]);
    expect(ds.layers[0].color).toBe("#ff0000");
    expect(ds.layers[0].features[0].properties).toEqual({ name: "Ana hat", description: "İsale", CAP: 200, kod: "007" });
    expect(ds.layers[1].features[0].properties).toEqual({ name: "Depo" });
    expect(ds.warnings.length).toBe(1);
  });

  it("reads KMZ", () => {
    const kmz = zipSync({ "files/icon.png": new Uint8Array([1, 2, 3]), "doc.kml": new TextEncoder().encode(SMALL_KML) });
    const ds = parseKml(arrayBuffer(kmz), "veri.kmz");
    expect(ds.layers.length).toBe(2);
  });

  it("refuses what is not KML", () => {
    expect(() => parseKml(utf8("<html><body>x</body></html>"), "x.kml")).toThrow(/KML/);
  });

  it("round-trips layers through writeKml", () => {
    const layers = demoLayers();
    const text = writeKml(layers);
    expect(text).toContain("<Folder>\n<name>Şebeke</name>");
    expect(text).toContain("ff2d45c2"); // #c2452d as aabbggrr
    expect(text).toContain("Ada 101 &lt;merkez&gt; &amp; &quot;köşe&quot;");
    const ds = parseKml(utf8(text), "out.kml");
    expect(ds.layers.map((l) => `${l.name}:${l.kind}:${l.features.length}`)).toEqual(["Vanalar ve Çeşmeler:point:2", "Şebeke:line:2", "Parseller:polygon:1", "Notlar:point:1"]);
    expect(ds.layers.map((l) => l.color)).toEqual(["#1470d6", "#c2452d", "#1470d6", "#1470d6"]);
    expect(ds.layers[0].features[0].properties).toEqual({ AD: "Şadırvan Çeşmesi", KOT: 1051.25, sayı: 3, açık: "true" });
    expect(ds.layers[1].features[0].properties).toEqual({ CAP: 110, MALZEME: "PVC", "çok uzun alan adı": "ğüşiöç" });
    expect(ds.layers[2].features[0].properties).toEqual({ ad: "Ada 101 <merkez> & \"köşe\"", alan_m2: 1250.5 });
    expect(ds.layers[1].features[0].geometry).toEqual(layers[1].features[0].geometry);
    expect(ds.layers[1].features[1].geometry.type).toBe("MultiLineString");
    expect((ds.layers[2].features[0].geometry as Polygon).coordinates.length).toBe(2);
    expect(ds.layers[3].features[0].properties).toMatchObject({ text: "110 PVC şebeke", angle: 30 });
  });
});

// ------------------------------------------------------------------------------------------ SHP

describe("Shapefile", () => {
  it("round-trips layers through writeShpZip in a projected system", () => {
    const layers = demoLayers();
    const zip = writeShpZip(layers, fromWgs84Fn(5255), 5255);
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(
      ["Notlar", "Parseller", "Sebeke", "Vanalar_ve_Cesmeler"].flatMap((n) => ["cpg", "dbf", "prj", "shp", "shx"].map((e) => `${n}.${e}`)).sort(),
    );
    expect(new TextDecoder().decode(files["Sebeke.prj"])).toContain('PARAMETER["Central_Meridian",33]');

    const ds = parseShpZip(arrayBuffer(zip), "out.zip");
    expect(ds.crs).toEqual({ epsg: 4326, source: "file" });
    expect(ds.warnings).toEqual([]);
    const points = byName(ds.layers, "Vanalar_ve_Cesmeler");
    expect(points.kind).toBe("point");
    expect(points.features.map((f) => f.properties)).toEqual([
      { AD: "Şadırvan Çeşmesi", KOT: 1051.25, sayi: 3, acik: true },
      { AD: "İğdır Vanası", KOT: 1049, sayi: 7, acik: false },
    ]);
    expect(maxShift([(points.features[0].geometry as Point).coordinates], [[33.001, 39.001]])).toBeLessThan(1e-7);

    const lines = byName(ds.layers, "Sebeke");
    expect(lines.kind).toBe("line");
    expect(lines.features[0].properties).toEqual({ CAP: 110, MALZEME: "PVC", cok_uzun_a: "ğüşiöç" });
    expect(lines.features[1].properties).toEqual({ CAP: 63, MALZEME: "PE", cok_uzun_a: "" });
    expect(maxShift((lines.features[0].geometry as LineString).coordinates, (layers[1].features[0].geometry as LineString).coordinates)).toBeLessThan(1e-7);
    expect(lines.features[1].geometry.type).toBe("MultiLineString");

    const polygon = byName(ds.layers, "Parseller").features[0];
    expect(polygon.properties).toEqual({ ad: "Ada 101 <merkez> & \"köşe\"", alan_m2: 1250.5 });
    const rings = (polygon.geometry as Polygon).coordinates;
    expect(polygon.geometry.type).toBe("Polygon");
    expect(rings.length).toBe(2);
    expect(rings[0].length).toBe(5);

    expect(byName(ds.layers, "Notlar").features[0].properties).toEqual({ text: "110 PVC şebeke", angle: 30, height: 2.5 });
  });

  it("writes rings the shapefile way: outer clockwise, holes counter-clockwise", () => {
    const zip = writeShpZip([demoLayers()[2]], (p) => p, 4326);
    const shp = unzipSync(zip)["Parseller.shp"];
    const dv = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
    expect(dv.getInt32(0)).toBe(9994);
    expect(dv.getInt32(24) * 2).toBe(shp.length);
    expect(dv.getInt32(32, true)).toBe(5);
    const record = 108;
    expect(dv.getInt32(record + 36, true)).toBe(2); // parts
    expect(dv.getInt32(record + 40, true)).toBe(10); // points
    const area = (from: number, n: number) => {
      let sum = 0;
      for (let i = 0; i < n - 1; i++) {
        const o = from + 16 * i;
        sum += (dv.getFloat64(o + 16, true) - dv.getFloat64(o, true)) * (dv.getFloat64(o + 24, true) + dv.getFloat64(o + 8, true));
      }
      return sum; // positive = clockwise
    };
    const pointsAt = record + 44 + 8;
    expect(area(pointsAt, 5)).toBeGreaterThan(0);
    expect(area(pointsAt + 80, 5)).toBeLessThan(0);
  });

  it("without a .prj leaves coordinates alone and guesses the system", () => {
    const zip = writeShpZip([demoLayers()[1]], fromWgs84Fn(5255), null);
    expect(Object.keys(unzipSync(zip)).some((n) => n.endsWith(".prj"))).toBe(false);
    const ds = parseShpZip(arrayBuffer(zip), "out.zip");
    expect(ds.crs.source).toBe("guess");
    expect(ds.crs.candidates).toContain(5255);
    const [x, y] = (ds.layers[0].features[0].geometry as LineString).coordinates[0];
    expect(x).toBeGreaterThan(499000);
    expect(y).toBeGreaterThan(4300000);
  });

  it("reads a lone .shp and warns that there is no table", () => {
    const files = unzipSync(writeShpZip([demoLayers()[0]], (p) => p, 4326));
    const ds = parseShpZip(arrayBuffer(files["Vanalar_ve_Cesmeler.shp"]), "vanalar.shp");
    expect(ds.layers.map((l) => `${l.name}:${l.kind}:${l.features.length}`)).toEqual(["vanalar:point:2"]);
    expect(ds.warnings.some((w) => w.tr.includes(".dbf"))).toBe(true);
    expect(ds.crs).toEqual({ epsg: 4326, source: "lonlat" });
  });

  it("reads Turkish text from a table without .cpg as code page 1254, and honours .cpg", () => {
    const files = unzipSync(writeShpZip([demoLayers()[0]], (p) => p, 4326));
    const dbf = files["Vanalar_ve_Cesmeler.dbf"].slice();
    // Overwrite the first AD value with "İŞĞ" in Windows-1254 (dd de d0).
    const headerLen = new DataView(dbf.buffer).getUint16(8, true);
    dbf.fill(0x20, headerLen + 1, headerLen + 1 + dbf[32 + 16]);
    dbf.set([0xdd, 0xde, 0xd0, 0x20, 0xfd, 0xfe, 0xf0], headerLen + 1);
    expect(parseDbf(dbf).rows[0].AD).toBe("İŞĞ ışğ");
    expect(parseDbf(dbf).encoding).toBe("windows-1254");
    expect(parseDbf(dbf, "ANSI 1254").rows[0].AD).toBe("İŞĞ ışğ");
    expect(parseDbf(files["Vanalar_ve_Cesmeler.dbf"], "UTF-8").rows[1].AD).toBe("İğdır Vanası");

    const zip = zipSync({ "a/vana.shp": files["Vanalar_ve_Cesmeler.shp"], "a/vana.dbf": dbf });
    const ds = parseShpZip(arrayBuffer(zip), "vana.zip");
    expect(ds.layers[0].features[0].properties.AD).toBe("İŞĞ ışğ");
    expect(ds.warnings.some((w) => w.tr.includes("1254"))).toBe(true);
  });

  it("makes DBF field names short, unique and ASCII, and has WKT for every known system", () => {
    expect(dbfFieldNames(["çok uzun alan adı", "çok uzun alan soyadı", "KOT", "1.kat", "şğü"])).toEqual(["cok_uzun_a", "cok_uzun_1", "KOT", "_1_kat", "sgu"]);
    expect(prjWkt(4326)).toMatch(/^GEOGCS/);
    expect(prjWkt(3857)).toContain("Mercator_Auxiliary_Sphere");
    expect(prjWkt(5256)).toContain('PARAMETER["Central_Meridian",36]');
    expect(prjWkt(2320)).toContain("TOWGS84[-84.1");
    expect(prjWkt(32636)).toMatch(/Central_Meridian",33\].*Scale_Factor",0.9996/);
    expect(prjWkt(99999)).toBeNull();
    // Web Mercator comes back to the same place through its .prj.
    const zip = writeShpZip([demoLayers()[0]], fromWgs84Fn(3857), 3857);
    const back = parseShpZip(arrayBuffer(zip), "m.zip");
    expect(maxShift([(back.layers[0].features[0].geometry as Point).coordinates], [[33.001, 39.001]])).toBeLessThan(1e-7);
  });

  it("refuses what is neither a zip nor a .shp", () => {
    expect(() => parseShpZip(utf8("hello there, this is text"), "x.shp")).toThrow(/Shapefile/);
    expect(() => parseShpZip(arrayBuffer(zipSync({ "a.txt": new Uint8Array([1]) })), "x.zip")).toThrow(/\.shp/);
  });
});

// ------------------------------------------------------------------------------------------ DXF / CSV

describe("DXF", () => {
  it("writes R12 entities, a layer table with colours and texts", () => {
    const dxf = writeDxf(demoLayers(), fromWgs84Fn(5255));
    const pairs = dxf.trimEnd().split("\r\n");
    expect(pairs.length % 2).toBe(0);
    const entity = (name: string) => pairs.filter((v, i) => i % 2 === 1 && pairs[i - 1] === "0" && v === name).length;
    expect(dxf).toContain("AC1009");
    expect(entity("LAYER")).toBe(4);
    expect(entity("POINT")).toBe(2);
    expect(entity("POLYLINE")).toBe(5); // 1 line + 2 parts + outer ring + hole
    expect(entity("SEQEND")).toBe(5);
    expect(entity("VERTEX")).toBe(3 + 2 + 2 + 4 + 4);
    expect(entity("TEXT")).toBe(1);
    expect(pairs[pairs.length - 1]).toBe("EOF");
    expect(dxf).toContain("VANALAR_VE_CESMELER");
    expect(dxf).toContain("SEBEKE");
    const text = pairs.indexOf("TEXT");
    const group = (code: string) => pairs[pairs.indexOf(code, text) + 1];
    expect(group("1")).toBe("110 PVC şebeke");
    expect(Number(group("40"))).toBe(2.5);
    expect(Number(group("50"))).toBe(30);
    expect(Number(group("10"))).toBeGreaterThan(499000);
    // Closed polylines carry flag 1.
    expect(dxf).toContain("POLYLINE\r\n8\r\nPARSELLER\r\n66\r\n1\r\n70\r\n1");
  });

  it("writes a drawing of municipal size", () => {
    const long = layer("hat", "line", [{ geometry: { type: "LineString", coordinates: Array.from({ length: 60_000 }, (_, i) => [33 + i * 1e-6, 39]) }, properties: {} }]);
    expect(writeDxf([long], (p) => p).match(/VERTEX/g)?.length).toBe(60_000);
  });

  it("names layers by DXF rules, picks close colours and encodes Turkish text as code page 1254", () => {
    expect(dxfLayerNames(["İçme Suyu / Şebeke", "içme suyu - şebeke", "", "0"])).toEqual(["ICME_SUYU_SEBEKE", "ICME_SUYU_-_SEBEKE", "KATMAN", "0"]);
    expect(dxfLayerNames(["a b", "a_b"])).toEqual(["A_B", "A_B_2"]);
    expect(aciColor("#ff0000")).toBe(1);
    expect(aciColor("#0000ff")).toBe(5);
    expect(aciColor("#00ff00")).toBe(3);
    expect(aciColor("#808080")).toBe(8);
    expect(Array.from(encodeDxf("Aşğİı€→"))).toEqual([0x41, 0xfe, 0xf0, 0xdd, 0xfd, 0x80, 0x3f]);
  });
});

describe("CSV", () => {
  it("writes points with x / y and other geometries as WKT, quoted where needed", () => {
    const [points, lines, polygons] = demoLayers();
    const csv = writeCsv(points, fromWgs84Fn(5255));
    expect(csv.startsWith("\ufeffAD;KOT;sayı;açık;x;y\r\n")).toBe(true);
    const rows = csv.slice(1).trimEnd().split("\r\n");
    expect(rows.length).toBe(3);
    expect(rows[1]).toMatch(/^Şadırvan Çeşmesi;1051\.25;3;true;5000\d\d\.\d+;43\d+\.\d+$/);
    const wkt = writeCsv(lines, (p) => p).slice(1).split("\r\n");
    expect(wkt[0]).toBe("CAP;MALZEME;çok uzun alan adı;wkt");
    expect(wkt[1]).toBe("110;PVC;ğüşiöç;LINESTRING (33.001 39.001, 33.0015 39.0012, 33.002 39.0015)");
    expect(wkt[2]).toBe("63;PE;;MULTILINESTRING ((33 39, 33.001 39), (33.002 39, 33.003 39))");
    expect(writeCsv(polygons, (p) => p)).toContain('"Ada 101 <merkez> & ""köşe""";1250.5;POLYGON ((33 39, 33.004 39,');
    const tricky = layer("x", "point", [{ geometry: { type: "Point", coordinates: [1, 2] }, properties: { not: "a;b\nc", x: " pad " } }]);
    expect(writeCsv(tricky, (p) => p)).toBe('\ufeffnot;x;x_geom;y\r\n"a;b\nc";" pad ";1;2\r\n');
  });
});

// ------------------------------------------------------------------------------------------ index

describe("detectFormat / readAny / exportLayers", () => {
  const none = new Uint8Array(0);
  const bytes = (text: string) => new TextEncoder().encode(text);

  it("goes by extension first", () => {
    expect(detectFormat("A.NCZ", none)).toBe("ncz");
    expect(detectFormat("ag.inp", none)).toBe("inp");
    expect(detectFormat("a.geojson", none)).toBe("geojson");
    expect(detectFormat("a.JSON", none)).toBe("geojson");
    expect(detectFormat("a.zip", none)).toBe("shp");
    expect(detectFormat("a.shp", none)).toBe("shp");
    expect(detectFormat("a.kml", none)).toBe("kml");
    expect(detectFormat("a.kmz", none)).toBe("kml");
    expect(detectFormat("a.docx", none)).toBeNull();
  });

  it("then by content", () => {
    expect(detectFormat("veri", bytes('  {"type":"FeatureCollection"}'))).toBe("geojson");
    expect(detectFormat("veri", bytes(SMALL_KML))).toBe("kml");
    expect(detectFormat("veri.txt", bytes(SMALL_INP))).toBe("inp");
    expect(detectFormat("veri", zipSync({ "doc.kml": bytes(SMALL_KML) }))).toBe("kml");
    expect(detectFormat("veri", writeShpZip([demoLayers()[0]], (p) => p, 4326))).toBe("shp");
    expect(detectFormat("veri", unzipSync(writeShpZip([demoLayers()[0]], (p) => p, 4326))["Vanalar_ve_Cesmeler.shp"])).toBe("shp");
    expect(detectFormat("veri", bytes("\u0001xxxxNC_DEFAULT"))).toBe("ncz");
    expect(detectFormat("veri", bytes("just some words"))).toBeNull();
    expect(detectFormat("veri", bytes("<html></html>"))).toBeNull();
  });

  it("readAny dispatches and reports unknown files in Turkish", async () => {
    expect((await readAny({ name: "ornek-sebeke.inp", data: utf8(SAMPLE_INP) })).format).toBe("inp");
    expect((await readAny({ name: "ornek-mahalle.geojson", data: utf8(SAMPLE_GEOJSON) })).format).toBe("geojson");
    expect((await readAny({ name: "a.kml", data: utf8(SMALL_KML) })).format).toBe("kml");
    expect((await readAny({ name: "a.zip", data: arrayBuffer(writeShpZip(demoLayers(), (p) => p, 4326)) })).layers.length).toBe(4);
    await expect(readAny({ name: "a.bin", data: utf8("nothing") })).rejects.toThrow(/tanınmayan/);
    // An INP saved in the Turkish Windows code page is still read.
    const cp1254 = Uint8Array.from("[TITLE]\n\u00dd\u00e7me suyu\n[JUNCTIONS]\n J1 1\n[COORDINATES]\n J1 1 2\n", (c) => c.charCodeAt(0));
    expect((await readAny({ name: "eski.inp", data: arrayBuffer(cp1254) })).inp?.sections.TITLE[0]).toBe("İçme suyu");
  });

  it("exportLayers writes every format with a fitting name, type and warnings", () => {
    const raw = parseInp(SAMPLE_INP, "ornek-sebeke.inp");
    const ds = toWgs84(raw, 5255);
    const all = [...ds.layers, ...demoLayers()];
    const run = (format: Parameters<typeof exportLayers>[1]["format"], epsg = 5255) =>
      exportLayers(all, { format, epsg, fileName: "ornek-sebeke.inp", inp: ds.inp });

    const geojson = run("geojson");
    expect(geojson.fileName).toBe("ornek-sebeke.geojson");
    expect(typeof geojson.data).toBe("string");
    expect(geojson.warnings.some((w) => w.tr.includes("EPANET"))).toBe(true);
    expect(parseGeoJson(geojson.data as string, "x.geojson").layers.length).toBe(all.length);

    const kml = run("kml");
    expect(kml.fileName).toBe("ornek-sebeke.kml");
    expect(parseKml(utf8(kml.data as string), "x.kml").layers.length).toBe(all.length);

    const shp = run("shp");
    expect(shp.fileName).toBe("ornek-sebeke.zip");
    expect(shp.data).toBeInstanceOf(Uint8Array);
    expect(shp.warnings.some((w) => w.tr.includes("çok uzun alan adı → cok_uzun_a"))).toBe(true);
    expect(parseShpZip(arrayBuffer(shp.data as Uint8Array), "x.zip").layers.length).toBe(all.length);

    const inp = run("inp");
    expect(inp.fileName).toBe("ornek-sebeke.inp");
    expect(inp.warnings.some((w) => w.tr.includes("atlandı"))).toBe(true);
    const again = parseInp(inp.data as string, "x.inp");
    expect(again.stats?.pipes).toBe((raw.stats?.pipes ?? 0) + 3);
    expect(again.inp?.sections.CONTROLS).toEqual(raw.inp?.sections.CONTROLS);

    const dxf = run("dxf");
    expect(dxf.fileName).toBe("ornek-sebeke.dxf");
    expect(dxf.data).toBeInstanceOf(Uint8Array);
    expect(dxf.warnings.some((w) => w.tr.includes("öznitelik"))).toBe(true);

    const csv = run("csv");
    expect(csv.fileName).toBe("ornek-sebeke.csv");
    expect(csv.warnings.some((w) => w.tr.includes("tek katman"))).toBe(true);
    expect((csv.data as string).split("\r\n").length).toBe(all[0].features.length + 2);

    // A custom projection replaces the EPSG conversion; a shapefile then gets no .prj.
    const shifted = exportLayers([demoLayers()[0]], { format: "shp", epsg: 5255, fileName: "x", project: (p) => [p[0] * 1000, p[1] * 1000] });
    expect(shifted.fileName).toBe("x.zip");
    expect(Object.keys(unzipSync(shifted.data as Uint8Array)).some((n) => n.endsWith(".prj"))).toBe(false);
    expect(() => exportLayers([], { format: "csv", epsg: 4326, fileName: "x" })).toThrow();
    expect(() => exportLayers(all, { format: "dxf", epsg: 123456, fileName: "x" })).toThrow(/EPSG:123456/);
  });
});

// ------------------------------------------------------------------------------------------ CRS

describe("guessCrs", () => {
  it("offers TM33 for the sample and both TM36 and TM33 for a central-Anatolian point (eastings repeat in every 3° zone)", () => {
    const sample = guessCrs(layersBounds(parseInp(SAMPLE_INP, "ornek-sebeke.inp").layers));
    expect(sample.source).toBe("guess");
    expect(sample.candidates).toContain(5255);
    expect(guessCrs([32.9, 38.9, 33.1, 39.1])).toEqual({ epsg: 4326, source: "lonlat" });
    expect(guessCrs(null)).toEqual({ epsg: null, source: "unknown" });
    const central = guessCrs([487000, 4202000, 487500, 4202500]);
    expect(central.source).toBe("guess");
    expect(central.candidates).toContain(5256);
    expect(central.candidates).toContain(5255);
  });
});

// ------------------------------------------------------------------------------------------ NCZ

/** A tiny drawing in the layout the reader expects: layer table, then point / line / text records. */
function fakeNcz(): ArrayBuffer {
  const out: number[] = [];
  const push = (...b: number[]) => out.push(...b);
  const f64 = (v: number) => push(...new Uint8Array(new Float64Array([v]).buffer));
  const f32 = (v: number) => push(...new Uint8Array(new Float32Array([v]).buffer));
  const ascii = (s: string) => push(...Array.from(s, (c) => c.charCodeAt(0)));
  const pair = (x: number, y: number) => {
    f64(y);
    f64(x);
  };
  push(1, 0x78, 0, 0);
  ascii("....8.0.1.1687....<SRS>EPSG:5256</SRS>....");
  ascii("NC_DEFAULT");
  for (const name of [[0x42, 0x4f, 0x52, 0x55], [0xde, 0x45, 0x42, 0x45, 0x4b, 0x45]]) push(0, 0, 0xfd, 7, 0x12, 0, name.length, ...name); // BORU, ŞEBEKE
  push(...new Array(200).fill(0xee));
  const record = (kind: number, layer: number, x: number, y: number, z: number, payload: () => void) => {
    push(0x15, 3, 0, 0, 0, 0, kind, layer);
    pair(x, y);
    f32(z);
    push(9, 9, 9, 9, 9, 9); // attributes
    pair(x - 1, y - 1); // bounding box
    pair(x + 1, y + 1);
    push(0, 0, 0, 0);
    payload();
    push(...new Array(24).fill(0xee));
  };
  const line = (layer: number, a: [number, number], b: [number, number]) => record(2, layer, a[0], a[1], 0, () => pair(b[0], b[1]));
  const text = (layer: number, x: number, y: number, s: number[], angle: number, height: number) =>
    record(5, layer, x, y, 0, () => {
      f32(height);
      f32(angle);
      push(0x4d, 0, 1, s.length, ...s);
    });
  const E = 487000, N = 4202000;
  // A street of three pieces (layer 2), the middle one labelled; a side piece off its end; a stray line in layer 1.
  line(2, [E, N], [E + 50, N]);
  line(2, [E + 50, N], [E + 100, N]);
  line(2, [E + 100, N], [E + 150, N]);
  line(2, [E + 150, N], [E + 150, N + 40]);
  line(2, [E + 150, N], [E + 200, N]);
  line(2, [E + 50, N], [E, N]); // duplicate, reversed
  line(2, [E + 10, N + 10], [E + 10, N + 10]); // zero length
  line(1, [E, N + 500], [E + 30, N + 500]);
  text(1, E + 75, N + 2, Array.from("110 PVC", (c) => c.charCodeAt(0)), Math.PI / 2, 2.5);
  text(1, E + 150, N + 20.5, Array.from("2'' DEM", (c) => c.charCodeAt(0)).concat(0xdd, 0x52), 13 * Math.PI, 2); // 2'' DEMİR
  text(1, E + 300, N + 300, [0xde, 0x45, 0x48, 0xdd, 0x52], 0, 5); // ŞEHİR, no pipe label
  record(1, 1, E + 5, N + 5, 1234.5, () => push(2, 0x4e, 0x31)); // point "N1"
  return new Uint8Array(out).buffer as ArrayBuffer;
}

describe("NCZ", () => {
  it("understands pipe labels", () => {
    expect(parseLabel("110 PVC")).toEqual({ mm: 110, material: "PVC", text: "110 PVC" });
    expect(parseLabel(" 2''  DEMİR ")).toEqual({ mm: 51, material: "Galvaniz", text: "2'' DEMİR" });
    expect(parseLabel("63 Politren")).toMatchObject({ mm: 63, material: "PE" });
    expect(parseLabel("125 PİK")).toMatchObject({ mm: 125, material: "Dökme demir" });
    expect(parseLabel("150 ACB")).toMatchObject({ material: "Asbestli çimento" });
    expect(parseLabel("12 NOLU KUYU")).toBeNull();
    expect(parseLabel("VANA")).toBeNull();
    expect(parseLabel("5 PVC")).toBeNull();
    expect(parseLabel("110")).toBeNull();
  });

  it("reads a drawing: layers, labels on lines, merged pipes, points and texts", () => {
    const ds = parseNcz(fakeNcz(), "cizim.ncz");
    expect(ds.format).toBe("ncz");
    expect(ds.crs).toEqual({ epsg: 5256, source: "file" });
    expect(ds.stats).toEqual({ lines: 8, texts: 3, points: 1, pipes: 4, labelled: 3 });
    expect(ds.layers.map((l) => `${l.name}:${l.kind}:${l.features.length}`)).toEqual(["BORU:line:1", "ŞEBEKE:line:3", "BORU (nokta):point:1", "BORU (yazı):text:3"]);

    const pipes = byName(ds.layers, "ŞEBEKE").features;
    // The three street pieces are one pipe, labelled from its middle piece; its neighbours took the label.
    const street = pipes.find((f) => (f.geometry as LineString).coordinates.length === 4);
    expect(street?.properties).toEqual({ KATMAN: "ŞEBEKE", CAP: 110, MALZEME: "PVC", ETIKET: "110 PVC", CAP_KAYNAK: "komsu" });
    expect((street?.geometry as LineString).coordinates.map((p) => p[0] - 487000).sort((a, b) => a - b)).toEqual([0, 50, 100, 150]);
    const side = pipes.find((f) => f.properties.CAP === 51);
    expect(side?.properties).toMatchObject({ MALZEME: "Galvaniz", ETIKET: "2'' DEMİR", CAP_KAYNAK: "etiket" });
    expect(pipes.find((f) => f !== street && f !== side)?.properties).toMatchObject({ CAP_KAYNAK: "komsu" });
    // A layer without any label keeps its lines without a diameter.
    expect(byName(ds.layers, "BORU").features[0].properties).toEqual({ KATMAN: "BORU" });

    expect(byName(ds.layers, "BORU (nokta)").features[0].properties).toEqual({ AD: "N1", KOT: 1234.5 });
    const texts = byName(ds.layers, "BORU (yazı)");
    expect(texts.labelField).toBe("text");
    expect(texts.features.map((f) => f.properties)).toEqual([
      { text: "110 PVC", angle: 90, height: 2.5 },
      { text: "2'' DEMİR", angle: 180, height: 2 },
      { text: "ŞEHİR", angle: 0, height: 5 },
    ]);
    expect((texts.features[0].geometry as Point).coordinates).toEqual([487075, 4202002]);
  });

  it("refuses a file without a layer table and warns when a drawing has no entities", () => {
    expect(() => parseNcz(utf8("x".repeat(600)), "x.ncz")).toThrow(/Netcad/);
    const empty = parseNcz(utf8("....NC_DEFAULT" + "x".repeat(600)), "bos.ncz");
    expect(empty.layers).toEqual([]);
    expect(empty.warnings.some((w) => w.tr.includes("desteklenmiyor"))).toBe(true);
  });

  it.skipIf(!REAL_NCZ || !existsSync(REAL_NCZ))("reads a real Netcad 8 drawing", () => {
    const ds = parseNcz(arrayBuffer(readFileSync(REAL_NCZ)), "real.ncz");
    expect(ds.format).toBe("ncz");
    expect(ds.layers.some((l) => l.kind === "line" && l.features.length > 0)).toBe(true);
    expect(ds.stats?.lines).toBeGreaterThan(0);
    const coordinates = ds.layers.flatMap((l) => l.features).flatMap((f) => {
      const g = f.geometry;
      expect(g.type).not.toBe("GeometryCollection");
      return g.type === "GeometryCollection" ? [] : (g.coordinates as unknown[]).flat(Infinity);
    });
    expect(coordinates.every((v) => Number.isFinite(v))).toBe(true);
    if (ds.crs.epsg) {
      const [w, s, e, n] = layersBounds(toWgs84(ds, ds.crs.epsg).layers) ?? [0, 0, 0, 0];
      expect(w).toBeGreaterThan(25);
      expect(e).toBeLessThan(45);
      expect(s).toBeGreaterThan(35);
      expect(n).toBeLessThan(43);
    }
  });
});
