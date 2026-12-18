"use client";

import { CheckCircle2, Info, TriangleAlert, XCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Small confirmations of the user's own actions ("Ticket closed", "Ticket assigned to Rumeen", "Comment deleted"):
 * top right, about 1.5 s, then they fade. Shown in the browser's top layer so they appear above open dialogs too.
 *
 *   import { toast } from "@/components/ui/toast";
 *   toast("Ticket closed");                 // success (default)
 *   toast("Could not send", "critical");
 */
export type ToastTone = "good" | "info" | "warning" | "critical";
type Item = { id: number; text: string; tone: ToastTone; leaving: boolean };

const listeners = new Set<(t: { text: string; tone: ToastTone }) => void>();
export function toast(text: string, tone: ToastTone = "good") {
  if (!text) return;
  for (const l of listeners) l({ text, tone });
}

const SHOW_MS = 1500;
const FADE_MS = 300;
const ICON = { good: CheckCircle2, info: Info, warning: TriangleAlert, critical: XCircle } as const;
const TONE = { good: "text-good-ink", info: "text-link", warning: "text-warning-ink", critical: "text-critical-ink" } as const;

export function Toaster() {
  const [items, setItems] = useState<Item[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  useEffect(() => {
    const add = ({ text, tone }: { text: string; tone: ToastTone }) => {
      const id = ++seq.current;
      // Keep the last few; an identical message replaces the previous one (no stack of "Ticket closed").
      setItems((xs) => [...xs.filter((x) => x.text !== text).slice(-2), { id, text, tone, leaving: false }]);
      setTimeout(() => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, leaving: true } : x))), tone === "critical" ? SHOW_MS * 2 : SHOW_MS);
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), (tone === "critical" ? SHOW_MS * 2 : SHOW_MS) + FADE_MS);
    };
    listeners.add(add);
    return () => { listeners.delete(add); };
  }, []);
  // Above everything, including modal dialogs (top layer); re-raised for each new message.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      if (items.length) {
        if (el.matches(":popover-open")) el.hidePopover();
        el.showPopover();
      } else if (el.matches(":popover-open")) el.hidePopover();
    } catch {
      /* no popover support: it still shows as a fixed element */
    }
  }, [items.length, items.at(-1)?.id]);
  return (
    <div ref={ref} popover="manual" aria-live="polite" role="status"
      className="pointer-events-none fixed inset-auto top-[84px] right-4 m-0 flex w-[min(22rem,calc(100vw-2rem))] flex-col items-end gap-2 border-0 bg-transparent p-0">
      {items.map((t) => {
        const Icon = ICON[t.tone];
        return (
          <div key={t.id}
            className={cn("flex max-w-full items-center gap-2 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-[13px] font-medium text-text shadow-pop transition-all duration-300 motion-safe:animate-[toast-in_180ms_ease-out]",
              t.leaving ? "translate-x-2 opacity-0" : "opacity-100")}>
            <Icon className={cn("h-4 w-4 shrink-0", TONE[t.tone])} aria-hidden />
            <span className="min-w-0 break-words">{t.text}</span>
          </div>
        );
      })}
    </div>
  );
}
