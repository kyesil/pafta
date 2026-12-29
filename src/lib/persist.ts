/** What the browser keeps between visits: the project being worked on, and the one before it. */
import { delMany, get, set, setMany } from "idb-keyval";
import type { Layer } from "./formats/types";
import type { FileInfo, Isolation } from "./store";

const SAVE_KEY = "pafta.project.v1";
const PREV_KEY = "pafta.previous.v1";
const PREV_INFO_KEY = "pafta.previous.info.v1";

export interface SavedProject {
  layers: Layer[];
  files: Record<string, FileInfo>;
  /** Layer visibility before one layer was isolated. */
  isolation?: Isolation | null;
  /** When, and by which save: tells our own copy from one another tab has written. */
  savedAt?: number;
  stamp?: string;
}

/** Enough to offer the previous project without loading it. */
export interface PreviousInfo {
  names: string[];
  features: number;
  /** False when the browser could not store it: it lasts only as long as this page. */
  stored: boolean;
}

/** `readOnly`: this tab found the project open in another one; it reads, but does not write. `swapped`: the last swap was stored. */
export const storage = { readOnly: false, swapped: true };

/** The stamp of the stored project this tab last read or wrote. */
let known: string | undefined;

function stamped(p: SavedProject): SavedProject {
  const savedAt = Date.now();
  return { ...p, savedAt, stamp: `${savedAt.toString(36)}-${Math.random().toString(36).slice(2, 8)}` };
}

/** The previous project while it is being written, or when it could not be. */
let unstored: SavedProject | null = null;

export function hasContent(p: SavedProject | null | undefined): p is SavedProject {
  return Boolean(p?.layers?.some((l) => l.features.length));
}

/** The groups in use, in the order of the layer list. */
export function groupNames(layers: Layer[]): string[] {
  return [...new Set(layers.map((l) => l.group))];
}

function infoOf(p: SavedProject): PreviousInfo {
  return { names: groupNames(p.layers), features: p.layers.reduce((n, l) => n + l.features.length, 0), stored: true };
}

export async function loadCurrent(): Promise<SavedProject | null> {
  try {
    const p = ((await get(SAVE_KEY)) as SavedProject | undefined) ?? null;
    known = p?.stamp;
    return p;
  } catch {
    return null; // a private window without storage
  }
}

/** Returns when it was saved. */
export async function saveCurrent(p: SavedProject): Promise<number> {
  const s = stamped(p);
  await set(SAVE_KEY, s);
  known = s.stamp;
  return s.savedAt!;
}

/** The stored project when another tab has written it since this one last did. */
export async function foreignProject(): Promise<SavedProject | null> {
  try {
    const p = (await get(SAVE_KEY)) as SavedProject | undefined;
    return p && p.stamp !== known && hasContent(p) ? p : null;
  } catch {
    return null;
  }
}

export async function loadPreviousInfo(): Promise<PreviousInfo | null> {
  try {
    return ((await get(PREV_INFO_KEY)) as PreviousInfo | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function loadPrevious(): Promise<SavedProject | null> {
  if (unstored) return unstored;
  try {
    return ((await get(PREV_KEY)) as SavedProject | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * Stores `next` as the project and `keep` as the previous one, in one step, so that a page closed
 * halfway loses neither. An empty `keep` leaves the slot as it is, unless `clear` is set.
 */
export async function swapProjects(next: SavedProject, keep: SavedProject | null, clear = false): Promise<PreviousInfo | null> {
  const kept = hasContent(keep) ? keep : null;
  if (kept) unstored = kept;
  else if (clear) unstored = null;
  if (storage.readOnly) return unstored ? { ...infoOf(unstored), stored: false } : clear ? null : await loadPreviousInfo();
  next = stamped(next);
  try {
    if (kept) await setMany([[SAVE_KEY, next], [PREV_KEY, kept], [PREV_INFO_KEY, infoOf(kept)]]);
    else {
      await set(SAVE_KEY, next);
      if (clear) await delMany([PREV_KEY, PREV_INFO_KEY]);
    }
    known = next.stamp;
    storage.swapped = true;
    if (unstored === kept) unstored = null;
    if (kept) return infoOf(kept);
    return clear ? null : unstored ? { ...infoOf(unstored), stored: false } : await loadPreviousInfo();
  } catch {
    storage.swapped = false;
    return kept ? { ...infoOf(kept), stored: false } : null;
  }
}
