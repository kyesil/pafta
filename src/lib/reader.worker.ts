/** Reads a dropped file away from the page's own thread. */
import { FormatError, readAny } from "./formats";

self.onmessage = async (e: MessageEvent<{ id: number; name: string; data: ArrayBuffer }>) => {
  const { id, name, data } = e.data;
  try {
    const ok = await readAny({ name, data });
    self.postMessage({ id, ok });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err), msg: err instanceof FormatError ? err.msg : undefined });
  }
};
