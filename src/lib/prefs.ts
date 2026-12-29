/** Choices about the interface, kept in localStorage under `pafta.ui.*`, apart from the project. */
const PREFIX = "pafta.ui.";

export function readPref<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const v = JSON.parse(raw) as T;
    // A value of another type comes from an older or broken entry.
    return typeof v === typeof fallback ? v : fallback;
  } catch {
    return fallback; // no window (tests), storage blocked, or no JSON
  }
}

export function writePref(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage is blocked: the choice holds until the page is closed */
  }
}
