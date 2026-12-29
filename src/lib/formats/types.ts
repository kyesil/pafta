/**
 * The data model every reader produces and every writer consumes.
 *
 * Readers return a RawDataset whose coordinates are still in the file's own
 * coordinate system ([x, y] = [east, north] or [lon, lat]). `toWgs84` in
 * crs.ts turns it into a Dataset (always lon/lat), which is what the app holds.
 */
import type { Geometry } from "geojson";

export type FormatId = "ncz" | "inp" | "geojson" | "shp" | "kml";
export type ExportFormatId = "geojson" | "kml" | "shp" | "inp" | "dxf" | "csv";

export type PropValue = string | number | boolean | null;
export type Props = Record<string, PropValue>;

export interface Feat {
  /** Unique inside the whole project. */
  id: string;
  geometry: Geometry;
  properties: Props;
}

/** `text` layers hold Point features that are drawn as their `text` property (CAD annotations). */
export type LayerKind = "point" | "line" | "polygon" | "text";

/** What an EPANET layer stands for; set only by the INP reader (or by the user). */
export type NetworkRole = "junction" | "reservoir" | "tank" | "pipe" | "pump" | "valve";

export interface Layer {
  id: string;
  name: string;
  kind: LayerKind;
  /** Hex colour, e.g. "#1470d6". */
  color: string;
  visible: boolean;
  features: Feat[];
  role?: NetworkRole;
  /** Property drawn as a label next to the feature, if any. */
  labelField?: string;
  /** Group shown in the layer panel: the file the layer came from. */
  group: string;
  /** Property the features are coloured by (categories for text, a ramp for numbers). */
  styleField?: string;
}

/** How the coordinate system of a file was found. */
export type CrsSource = "file" | "lonlat" | "guess" | "unknown";

export interface CrsInfo {
  /** EPSG code of the coordinates, or null when not known. */
  epsg: number | null;
  source: CrsSource;
  /** Other codes that also put the data inside the expected area, best first. */
  candidates?: number[];
}

/** Sections of an EPANET file kept verbatim so that an export loses nothing. */
export interface InpDocument {
  /** Section names in file order, upper case without brackets. */
  order: string[];
  /** Raw lines of every section, without the [HEADER] line. */
  sections: Record<string, string[]>;
}

/** A sentence for the person, in both languages of the app. */
export interface Msg {
  tr: string;
  en: string;
  /** What it is about, when the app has to know: "crs" is settled once the person has chosen a system. */
  topic?: "crs";
}

export function msg(tr: string, en: string, topic?: Msg["topic"]): Msg {
  return topic ? { tr, en, topic } : { tr, en };
}

/** An error whose message is meant for the person. `message` holds the Turkish text. */
export class FormatError extends Error {
  readonly msg: Msg;
  constructor(tr: string, en: string) {
    super(tr);
    this.msg = { tr, en };
  }
}

export interface RawDataset {
  name: string;
  format: FormatId;
  layers: Layer[];
  crs: CrsInfo;
  /** What was skipped, guessed or not understood. */
  warnings: Msg[];
  inp?: InpDocument;
  /** Counts shown after import, e.g. { lines: 12000, texts: 3400 }. */
  stats?: Record<string, number>;
}

export type Dataset = RawDataset;

export interface ExportOptions {
  format: ExportFormatId;
  /** EPSG code the coordinates are written in. GeoJSON and KML are always 4326. */
  epsg: number;
  fileName: string;
  inp?: InpDocument;
  /** lon/lat → output coordinates; replaces the conversion `epsg` would give (drawings without a coordinate system). */
  project?: (lonLat: import("geojson").Position) => import("geojson").Position;
}

export interface ExportResult {
  fileName: string;
  mime: string;
  data: Uint8Array | string;
  /** What could not be carried into this format. */
  warnings: Msg[];
  /** INP only: every line end that was given a node, or another node than its attributes name. */
  issues?: InpIssue[];
}

/** One thing the INP writer decided about the network, for the person to check. */
export interface InpIssue {
  /**
   * created: a free line end got a new junction. relinked: the end sits on another node than node1 / node2 say.
   * loop: both ends are on one node, the link was left out. overlap: two nodes in one place, not connected.
   */
  kind: "created" | "relinked" | "loop" | "overlap";
  layerId: string;
  featId: string;
  /** Where to look, lon/lat. */
  at: import("geojson").Position;
  /** The link's id in the written file; for `overlap`, the second node's. */
  id: string;
  /** The node the end is now on. */
  node: string;
  /** The node its attributes named. */
  was?: string;
  /** How far the end is from `was`, in metres (or in the units of a drawing without a system). */
  away?: number;
  /** A link the new junction lies on without being connected to it. */
  touches?: string;
}

export const LAYER_COLORS = [
  "#1470d6", "#e0a100", "#c2452d", "#1f9d7a", "#7a5cd6", "#d6468f", "#3d8fa8", "#8a6d3b",
  "#4f6d1f", "#b3541e", "#5b6ee1", "#0f8b8d",
];

let counter = 0;
/** Short unique id; `prefix` keeps ids readable in exports. */
export function newId(prefix = "f"): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}
