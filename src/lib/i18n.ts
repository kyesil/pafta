/** Two languages, written side by side at the place they are used: t("Türkçe", "English"). */
import { create } from "zustand";
import { systemLang, type Lang } from "./lang";

export type { Lang };

interface LangState {
  lang: Lang;
  setLang: (l: Lang) => void;
}

function initial(): Lang {
  if (typeof window === "undefined") return "tr";
  try {
    const saved = window.localStorage.getItem("pafta.lang");
    if (saved === "tr" || saved === "en") return saved;
  } catch {
    /* storage is blocked: go by the system */
  }
  return systemLang();
}

export const useLang = create<LangState>((set) => ({
  lang: initial(),
  setLang: (lang) => {
    try {
      window.localStorage.setItem("pafta.lang", lang);
    } catch {
      /* storage is blocked: the choice holds until the page is closed */
    }
    dress(lang);
    set({ lang });
  },
}));

/** The language of the page itself: for screen readers, hyphenation and the name of the tab. */
function dress(lang: Lang): void {
  document.documentElement.lang = lang;
  document.title = lang === "tr" ? "Pafta — uygulama" : "Pafta — app";
}

/** Puts the saved or system language on the document once the app is on screen. */
export function initLang(): void {
  const lang = initial();
  dress(lang);
  useLang.setState({ lang });
}

export type T = (tr: string, en: string) => string;

export function useT(): T {
  const lang = useLang((s) => s.lang);
  return (tr, en) => (lang === "tr" ? tr : en);
}

/** For code outside components (toasts raised from the store). */
export function tNow(tr: string, en: string): string {
  return useLang.getState().lang === "tr" ? tr : en;
}

/** A number the way the language of the app writes it: 1.250,5 or 1,250.5. */
export function fmt(n: number, digits?: number): string {
  return n.toLocaleString(tNow("tr-TR", "en-US"), digits === undefined ? undefined : { maximumFractionDigits: digits });
}
