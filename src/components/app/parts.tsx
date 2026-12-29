/** Small pieces the panels share: tooltips, drag handles, notices. */
import { useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";

// ---------------------------------------------------------------------------------------------- tooltips

/**
 * Attributes for a control with a tooltip. `keys` is its shortcut. With `cut`, the tip is the full
 * text of something shortened, and shows only when it really is.
 */
export function tip(text: string, keys?: string, opts: { cut?: boolean; side?: "right" } = {}) {
  return { "data-tip": text, "data-tip-keys": keys, "data-tip-cut": opts.cut ? "" : undefined, "data-tip-side": opts.side };
}

interface Tip {
  text: string;
  keys?: string;
  x: number;
  y: number;
  side: "below" | "above" | "right";
}

/** Draws the tooltip of whatever is under the mouse or has the keyboard focus. One for the whole app. */
export function Tips() {
  const [now, setNow] = useState<Tip | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let on: Element | null = null;
    const hide = () => {
      clearTimeout(timer);
      on = null;
      setNow(null);
    };
    const show = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      if (!el.isConnected || !r.width) return;
      const side = el.dataset.tipSide === "right" ? "right" : r.bottom + 44 > window.innerHeight ? "above" : "below";
      setNow({
        text: el.dataset.tip!,
        keys: el.dataset.tipKeys,
        side,
        x: side === "right" ? r.right + 10 : r.left + r.width / 2,
        y: side === "right" ? r.top + r.height / 2 : side === "above" ? r.top - 8 : r.bottom + 8,
      });
    };
    const want = (target: EventTarget | null, wait: number) => {
      const el = (target as Element | null)?.closest?.<HTMLElement>("[data-tip]") ?? null;
      if (el === on) return;
      hide();
      if (!el) return;
      if (el.dataset.tipCut !== undefined && el.scrollWidth <= el.clientWidth) return;
      on = el;
      timer = setTimeout(() => show(el), wait);
    };
    const over = (e: PointerEvent) => e.pointerType !== "touch" && want(e.target, 350);
    const focus = (e: FocusEvent) => (e.target as Element).matches?.(":focus-visible") && want(e.target, 0);
    const key = (e: KeyboardEvent) => e.key === "Escape" && hide();
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", hide);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("keydown", key);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", hide);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("keydown", key);
    };
  }, []);

  // Kept inside the window once its width is known.
  useEffect(() => {
    const el = box.current;
    if (!el || !now || now.side === "right") return;
    const w = el.offsetWidth / 2 + 8;
    el.style.left = `${Math.max(w, Math.min(window.innerWidth - w, now.x))}px`;
  }, [now]);

  if (!now) return null;
  return (
    <div
      ref={box}
      role="tooltip"
      style={{ left: now.x, top: now.y }}
      className={`pointer-events-none fixed z-[70] flex max-w-[min(360px,calc(100vw-16px))] items-center gap-2 break-words rounded-md bg-note px-2.5 py-1.5 text-[12.5px] leading-snug text-chalk shadow-lg ${now.side === "right" ? "-translate-y-1/2" : now.side === "above" ? "-translate-x-1/2 -translate-y-full" : "-translate-x-1/2"}`}
    >
      <span className="min-w-0">{now.text}</span>
      {now.keys && <kbd className="shrink-0 rounded border border-white/30 px-1.5 font-sans text-[11.5px] font-semibold">{now.keys}</kbd>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- sizes

/** The edge of a panel as a drag handle; arrow keys work too, a double click brings the first size back. */
export function ResizeHandle({ axis, value, min, max, onChange, onReset, label, className }: { axis: "x" | "y"; value: number; min: number; max: number; onChange: (n: number) => void; onReset: () => void; label: string; className: string }) {
  const start = useRef<{ at: number; from: number } | null>(null);
  const fit = (n: number) => Math.round(Math.max(min, Math.min(max, n)));
  // Dragging right widens a left panel; dragging up makes a bottom panel taller.
  const pos = (e: React.PointerEvent) => (axis === "x" ? e.clientX : -e.clientY);
  const end = () => {
    start.current = null;
    document.documentElement.removeAttribute("data-resizing");
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={Math.round(max)}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { at: pos(e), from: value };
        document.documentElement.setAttribute("data-resizing", "");
      }}
      onPointerMove={(e) => start.current && onChange(fit(start.current.from + pos(e) - start.current.at))}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = { ArrowLeft: axis === "x" ? -16 : 0, ArrowRight: axis === "x" ? 16 : 0, ArrowUp: axis === "y" ? 16 : 0, ArrowDown: axis === "y" ? -16 : 0 }[e.key];
        if (!step) return;
        e.preventDefault();
        onChange(fit(value + step));
      }}
      className={`group/handle absolute z-20 flex touch-none items-center justify-center outline-none ${axis === "x" ? "inset-y-0 w-3 cursor-col-resize" : "inset-x-0 h-3 cursor-row-resize"} ${className}`}
    >
      <span className={`rounded-full bg-line transition-colors group-hover/handle:bg-water group-focus-visible/handle:bg-water ${axis === "x" ? "h-10 w-1" : "h-1 w-10"}`} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- notices

/** A calm warning box: worth reading, nothing is broken. */
export function Caution({ title, children, className = "" }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`flex gap-2.5 rounded-xl border border-caution-line bg-caution px-3.5 py-3 text-[13px] leading-snug text-ink ${className}`}>
      <TriangleAlert size={16} className="mt-0.5 shrink-0 text-caution-ink" />
      <div className="min-w-0 flex-1">
        {title && <p className="mb-1 font-semibold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-md border border-line bg-paper px-2 py-0.5 font-sans text-[12.5px] font-semibold">{children}</kbd>;
}
