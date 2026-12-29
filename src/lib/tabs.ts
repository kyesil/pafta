/**
 * One tab at a time writes the project to the browser's storage. The tab holds a Web Lock for as
 * long as it is open; a tab that comes later finds it taken and does not save until it is asked to.
 */
const LOCK = "pafta.editor";

function hold(options: LockOptions, onLost: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    let held = false;
    navigator.locks
      .request(LOCK, options, () => {
        held = true;
        resolve(true);
        return new Promise<void>(() => {}); // kept until the page is closed
      })
      .catch(() => (held ? onLost() : resolve(false)));
  });
}

const supported = () => typeof window !== "undefined" && Boolean(navigator.locks);

/** False when another tab has the project. A reloaded page may have to wait for its own old lock. */
export async function claimTab(onLost: () => void): Promise<boolean> {
  return supported() ? hold({ signal: AbortSignal.timeout(500) }, onLost) : true;
}

/** Takes the project over; the other tab is told through its `onLost`. */
export async function takeTab(onLost: () => void): Promise<boolean> {
  return supported() ? hold({ steal: true }, onLost) : true;
}
