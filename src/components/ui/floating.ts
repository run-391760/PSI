"use client";

import { useLayoutEffect, type CSSProperties, type RefObject } from "react";

/**
 * A dropdown panel that is never cut off: shown in the browser's top layer (native popover) and placed next to its
 * button, below when there's room and above otherwise, kept inside the window, as tall as fits (its content
 * scrolls). Cards and scrolling panels (overflow hidden / auto) can't clip it. Re-placed on scroll and resize.
 *
 * The panel element needs `popover="manual"` and FLOATING_STYLE; outside clicks are still handled by the caller
 * (the panel stays inside the caller's element in the DOM, so `ref.contains(target)` keeps working).
 */
export const FLOATING_STYLE: CSSProperties = { position: "fixed", inset: "auto", margin: 0 };

export function useFloating(
  open: boolean,
  anchorRef: RefObject<HTMLElement | null>,
  panelRef: RefObject<HTMLElement | null>,
  opts: { align?: "left" | "right"; matchWidth?: boolean; maxHeight?: number; prefer?: "below" | "above" } = {},
) {
  const { align = "left", matchWidth = false, maxHeight, prefer = "below" } = opts;
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    try {
      if (!panel.matches(":popover-open")) panel.showPopover();
    } catch {
      /* no popover support: it still shows in place */
    }
    const position = () => {
      const anchor = anchorRef.current?.getBoundingClientRect();
      if (!anchor) return;
      const gutter = 8, gap = 4, vh = window.innerHeight, vw = window.innerWidth;
      if (matchWidth) panel.style.minWidth = `${anchor.width}px`;
      const below = vh - anchor.bottom - gap - gutter, above = anchor.top - gap - gutter;
      const cap = Math.min(maxHeight ?? vh, vh - gutter * 2);
      // Natural height first, then pick the side with room for it (or the roomier side).
      panel.style.maxHeight = `${cap}px`;
      const natural = Math.min(panel.scrollHeight, cap);
      const goBelow = prefer === "below" ? natural <= below || below >= above : !(natural <= above || above >= below);
      const room = Math.max(120, Math.min(cap, goBelow ? below : above));
      panel.style.maxHeight = `${room}px`;
      const { width, height } = panel.getBoundingClientRect();
      const left = align === "right" ? anchor.right - width : anchor.left;
      const top = goBelow ? anchor.bottom + gap : anchor.top - gap - height;
      panel.style.left = `${Math.max(gutter, Math.min(left, vw - width - gutter))}px`;
      panel.style.top = `${Math.max(gutter, Math.min(top, vh - height - gutter))}px`;
    };
    position();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(position) : null;
    ro?.observe(panel);
    window.addEventListener("resize", position);
    document.addEventListener("scroll", position, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", position, true);
      try {
        if (panel.matches(":popover-open")) panel.hidePopover();
      } catch {
        /* already hidden */
      }
    };
  }, [open, anchorRef, panelRef, align, matchWidth, maxHeight, prefer]);
}
