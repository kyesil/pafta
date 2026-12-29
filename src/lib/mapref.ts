/** The map on screen, for the few things outside the map component that need it. */
import type { Map as MlMap } from "maplibre-gl";

let current: MlMap | null = null;

export function setMap(map: MlMap | null): void {
  current = map;
}

export function getMap(): MlMap | null {
  return current;
}

/** What the panels cover on each side of the map, in pixels. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

let insets: Insets = { top: 76, right: 0, bottom: 0, left: 0 };

export function setInsets(i: Insets): void {
  insets = i;
}

export function getInsets(): Insets {
  return insets;
}

/** Ends the drawing in progress; for buttons, where there is no Enter or Esc. */
export interface DraftActions {
  finish: () => void;
  undoPoint: () => void;
  cancel: () => void;
}

let draftActions: DraftActions | null = null;

export function setDraftActions(a: DraftActions | null): void {
  draftActions = a;
}

export function getDraftActions(): DraftActions | null {
  return draftActions;
}
