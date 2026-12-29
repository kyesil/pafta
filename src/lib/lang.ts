/** Kept apart from i18n.ts so the landing page can read it without loading React. */
export type Lang = "tr" | "en";

/** Turkish when it is the system's first language, else English. */
export function systemLang(): Lang {
  const first = navigator.languages?.[0] ?? navigator.language ?? "";
  return first.toLowerCase().startsWith("tr") ? "tr" : "en";
}
