/** The interface around the map: panel sizes and what they leave of the map. */
import { create } from "zustand";
import { readPref, writePref } from "./prefs";

export const RAIL = 44;
export const GAP = 12;
export const INSPECTOR_W = 320;
export const PANEL_MIN = 240;
export const PANEL_MAX = 560;
export const PANEL_DEFAULT = 300;
export const TABLE_MIN = 118;
export const TABLE_DEFAULT = 232;
export const COMPACT_DEFAULT = 150;

interface UiState {
  panelWidth: number;
  tableHeight: number;
  compact: boolean;
  compactHeight: number;
  /** The note about editing was read and closed. */
  hintSeen: boolean;
  searchOpen: boolean;
  /** On a narrow screen one side panel is open at a time: the one asked for last. */
  front: "layers" | "inspector";
  /** The drawing in progress, for the strip under the tools. */
  draft: { points: number; size: string | null };
  /** Height of the top bar with its margin; it wraps on narrow screens. */
  bar: number;
  vw: number;
  vh: number;
}

export const useUi = create<UiState>(() => ({
  panelWidth: readPref("panelWidth", PANEL_DEFAULT),
  tableHeight: readPref("tableHeight", TABLE_DEFAULT),
  compact: readPref("tableCompact", false),
  compactHeight: readPref("tableCompactHeight", COMPACT_DEFAULT),
  hintSeen: readPref("editHintSeen", false),
  searchOpen: false,
  front: "layers",
  draft: { points: 0, size: null },
  bar: 76,
  vw: typeof window === "undefined" ? 1366 : window.innerWidth,
  vh: typeof window === "undefined" ? 768 : window.innerHeight,
}));

const PREF = { panelWidth: "panelWidth", tableHeight: "tableHeight", compact: "tableCompact", compactHeight: "tableCompactHeight", hintSeen: "editHintSeen" } as const;

/** Sets a remembered choice. */
export function setChoice<K extends keyof typeof PREF>(key: K, value: UiState[K]): void {
  useUi.setState({ [key]: value });
  writePref(PREF[key], value);
}

export interface Layout {
  leftOpen: boolean;
  rightOpen: boolean;
  tableHeight: number;
  panelWidth: number;
  /** What lies over the map on each side, without the outer margin. */
  left: number;
  right: number;
  bottom: number;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), n));

export function layoutOf(ui: UiState, has: { layers: boolean; selection: boolean }, panel: { layers: boolean; inspector: boolean; table: boolean }): Layout {
  const { vw, vh, front } = ui;
  const oneSide = vw < 1180;
  const phone = vw < 640;
  const wantsRight = has.selection && panel.inspector;
  const leftOpen = has.layers && panel.layers && (!oneSide || !wantsRight || front === "layers");
  const rightOpen = wantsRight && (!oneSide || !leftOpen);
  const panelWidth = clamp(ui.panelWidth, PANEL_MIN, Math.min(PANEL_MAX, vw - 2 * GAP, phone ? vw : vw - INSPECTOR_W - 240));
  const tableHeight = clamp(ui.compact ? ui.compactHeight : ui.tableHeight, TABLE_MIN, vh * 0.6);
  return {
    leftOpen,
    rightOpen,
    panelWidth,
    tableHeight,
    // On a phone an open panel covers the map; there is nothing to make room for.
    left: !has.layers ? 0 : leftOpen ? (phone ? 0 : panelWidth + GAP) : RAIL + GAP,
    right: !has.selection ? 0 : rightOpen ? (phone ? 0 : INSPECTOR_W + GAP) : RAIL + GAP,
    bottom: has.layers && panel.table ? tableHeight + GAP : 0,
  };
}
