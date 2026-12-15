"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

/** A contact's profile photo; social CDN links expire, so a broken one falls back to initials. */
export function AvatarPhoto({ src, initials, className }: { src: string; initials: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (broken)
    return <span className={cn("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[12px] font-semibold text-link", className)} aria-hidden>{initials}</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(true)} className={cn("h-8 w-8 shrink-0 rounded-full border border-border object-cover", className)} />;
}
