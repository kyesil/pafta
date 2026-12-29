/** Names Pafta itself gave to layers and groups, in the language of the app. Names from a file stay as they are. */
import type { Layer, LayerKind, NetworkRole } from "./formats/types";
import { useLang, type Lang } from "./i18n";

const ROLE: Record<NetworkRole, [string, string]> = {
  pipe: ["Borular", "Pipes"],
  pump: ["Pompalar", "Pumps"],
  valve: ["Vanalar", "Valves"],
  junction: ["Kavşaklar", "Junctions"],
  reservoir: ["Kaynaklar", "Reservoirs"],
  tank: ["Depolar", "Tanks"],
};
export const DRAWN: Record<LayerKind, [string, string]> = {
  point: ["Noktalar", "Points"],
  line: ["Çizgiler", "Lines"],
  polygon: ["Alanlar", "Areas"],
  text: ["Yazılar", "Texts"],
};
export const DRAWN_GROUP: [string, string] = ["Çizimlerim", "My drawings"];
/** The readers add these when one source layer holds several kinds of geometry. */
const SUFFIX: Record<LayerKind, [string, string]> = {
  point: [" (nokta)", " (points)"],
  line: [" (çizgi)", " (lines)"],
  polygon: [" (alan)", " (areas)"],
  text: [" (yazı)", " (texts)"],
};

const now = () => useLang.getState().lang;

export function groupLabel(group: string, lang: Lang = now()): string {
  return DRAWN_GROUP.includes(group) ? DRAWN_GROUP[lang === "tr" ? 0 : 1] : group;
}

export function layerLabel(l: Pick<Layer, "name" | "kind" | "role" | "group">, lang: Lang = now()): string {
  const i = lang === "tr" ? 0 : 1;
  const own = l.role ? ROLE[l.role] : DRAWN_GROUP.includes(l.group) ? DRAWN[l.kind] : undefined;
  if (own?.includes(l.name)) return own[i];
  const [tr] = SUFFIX[l.kind];
  return i && l.name.endsWith(tr) ? l.name.slice(0, -tr.length) + SUFFIX[l.kind][1] : l.name;
}
