/**
 * The frame every dialog shares: Esc closes it before anything else sees the key, and Tab stays
 * inside. A `large` one lays out and scrolls its own parts.
 */
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useT } from "@/lib/i18n";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]';

export default function Dialog({ title, onClose, children, wide, large }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; large?: boolean }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current!;
    (el.querySelector<HTMLElement>("[data-autofocus]") ?? el).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close.current();
      } else if (e.key === "Tab") {
        // Closed <details> hold buttons that cannot take the focus.
        const all = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0);
        if (!all.length) return e.preventDefault();
        const at = document.activeElement;
        const outside = !el.contains(at) || at === el;
        if (e.shiftKey ? outside || at === all[0] : !el.contains(at) || at === all[all.length - 1]) {
          e.preventDefault();
          all[e.shiftKey ? all.length - 1 : 0].focus();
        }
      }
    };
    // Capture: the map and the app listen on the window too, and the dialog comes first.
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (before?.isConnected) before.focus();
    };
  }, []);

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-ozalit-deep/60 p-4 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`flex max-h-[calc(100vh-32px)] w-full flex-col overflow-hidden rounded-2xl bg-sheet shadow-2xl outline-none ${large ? "max-w-[980px]" : wide ? "max-w-[640px]" : "max-w-[520px]"}`}>
        <div className="flex items-center justify-between border-b border-line py-2 pl-5 pr-2.5">
          <h2 className="display text-[19px] font-bold">{title}</h2>
          <button onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-lg text-mute hover:bg-paper" aria-label={t("Kapat", "Close")}>
            <X size={17} />
          </button>
        </div>
        {large ? children : <div className="thin-scroll overflow-y-auto">{children}</div>}
      </div>
    </div>
  );
}
