/**
 * The landing page's only script. A file dropped (or chosen) here is left in the browser's
 * storage and the app, opened right after, picks it up. The first visit goes to the page in
 * the system's language. Nothing is sent anywhere.
 */
import { set } from "idb-keyval";
import { systemLang } from "../lib/lang";
import "../styles/site.css";

const LANG_KEY = "pafta.lang";
const COUNTERPART: Record<string, string> = { "/": "/en/", "/en/": "/", "/gizlilik/": "/en/privacy/", "/en/privacy/": "/gizlilik/" };
const CRAWLER = /bot|crawl|spider|gpt|claude|perplexity|google|bing/i;

/** False when storage is blocked. */
function saveLang(lang: string): boolean {
  try {
    window.localStorage.setItem(LANG_KEY, lang);
    return true;
  } catch {
    return false;
  }
}

/** Both languages stay indexable: crawlers and automated browsers are never redirected. */
function followSystemLang(): void {
  if (navigator.webdriver || CRAWLER.test(navigator.userAgent)) return;
  try {
    if (window.localStorage.getItem(LANG_KEY)) return;
  } catch {
    return;
  }
  const page = document.documentElement.lang === "tr" ? "tr" : "en";
  const system = systemLang();
  const { pathname, search, hash } = window.location;
  const other = COUNTERPART[pathname.endsWith("/") ? pathname : `${pathname}/`];
  // Not saved, not redirected: the language link would send the visitor straight back here.
  if (system !== page && other && saveLang(system)) window.location.replace(other + search + hash);
}
followSystemLang();

for (const a of document.querySelectorAll<HTMLAnchorElement>("a[hreflang]")) a.addEventListener("click", () => saveLang(a.hreflang));

const HANDOFF_KEY = "pafta.handoff";
const zone = document.querySelector<HTMLElement>("[data-drop]");
const input = document.querySelector<HTMLInputElement>("[data-file]");

async function handOver(files: File[]): Promise<void> {
  if (!files.length) return;
  try {
    await set(HANDOFF_KEY, files);
  } catch {
    // Storage is blocked (a private window): the app still opens, the file is chosen again there.
  }
  window.location.href = "/app/";
}

window.addEventListener("dragover", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  zone?.setAttribute("data-over", "");
});
window.addEventListener("dragleave", (e) => {
  if (e.relatedTarget === null) zone?.removeAttribute("data-over");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  zone?.removeAttribute("data-over");
  void handOver([...(e.dataTransfer?.files ?? [])]);
});
input?.addEventListener("change", () => void handOver([...(input.files ?? [])]));
