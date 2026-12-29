/** Where a new drawing lands. */
import type { Layer, NetworkRole } from "./formats/types";
import { DRAWN_GROUP } from "./names";

export type DrawKind = "point" | "line" | "polygon";

const PLAIN: Partial<Record<DrawKind, NetworkRole>> = { line: "pipe", point: "junction" };

/**
 * The layer a new feature goes into; null when one has to be made. `picked` is the layer the person
 * chose for this kind beside the tools. Without it a network takes lines as pipes and points as
 * junctions, whatever was last clicked: a pump, a valve or a tank is never drawn by accident.
 */
export function drawTarget(layers: Layer[], activeId: string | null, kind: DrawKind, picked?: string): Layer | null {
  const chosen = layers.find((l) => l.id === picked && l.kind === kind);
  if (chosen) return chosen;
  const active = layers.find((l) => l.id === activeId);
  if (active) {
    const mates = layers.filter((l) => l.group === active.group);
    const role = PLAIN[kind];
    if (role && mates.some((l) => l.role)) {
      const plain = mates.find((l) => l.role === role);
      if (plain) return plain;
    } else if (active.kind === kind) return active;
  }
  return layers.find((l) => l.kind === kind && DRAWN_GROUP.includes(l.group)) ?? null;
}
