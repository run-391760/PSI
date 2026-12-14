"use client";

import { ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { NetworkIcon } from "@/components/cx/network-icon";
import { cn } from "@/lib/utils";

/**
 * A LinkedIn person as the composer shows them while tagging: photo (or initials) with the LinkedIn badge, and a
 * hover card with what the team knows and where the person appeared on LinkedIn, so the agent can confirm the
 * right person is being tagged before sending.
 */
export type PersonLike = { urn: string; name: string; department?: string; notes?: string; tags?: string[]; photo_url?: string; profile_url?: string; context?: string[] };

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

export function PersonAvatar({ p, size = 24, badge = false }: { p: PersonLike; size?: number; badge?: boolean }) {
  const [broken, setBroken] = useState(false);
  const photo = p.photo_url && !broken ? p.photo_url : null;
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- team-entered external photo
        <img src={photo} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full rounded-full object-cover" />
      ) : (
        <span className="flex h-full w-full items-center justify-center rounded-full bg-brand-soft font-semibold text-link" style={{ fontSize: Math.max(9, size * 0.38) }}>{initials(p.name)}</span>
      )}
      {badge && <NetworkIcon kind="linkedin" className="absolute -right-1 -bottom-1 h-3.5 w-3.5 rounded-full p-[2px] ring-2 ring-[var(--surface)]" />}
    </span>
  );
}

/** Person details: name, tags, notes, LinkedIn context and profile link. */
export function PersonDetails({ p }: { p: PersonLike }) {
  return (
    <div className="flex gap-3">
      <PersonAvatar p={p} size={44} badge />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-text">
          <span className="truncate">{p.name}</span>
          {p.profile_url && (
            <a href={p.profile_url} target="_blank" rel="noreferrer" className="shrink-0 text-link hover:underline" aria-label={`Open ${p.name} on LinkedIn`}><ExternalLink className="h-3.5 w-3.5" /></a>
          )}
        </div>
        {p.department && <div className="text-[11.5px] font-medium text-text-2">{p.department}</div>}
        {!!p.tags?.length && <div className="flex flex-wrap gap-1">{p.tags.map((t) => <span key={t} className="rounded-full bg-brand-soft px-1.5 py-px text-[11px] font-medium text-link">{t}</span>)}</div>}
        {p.notes && <p className="text-[12px] leading-snug text-text-2">{p.notes}</p>}
        {p.context?.map((c) => <p key={c} className="line-clamp-2 text-[11.5px] leading-snug text-text-3">{c}</p>)}
        {!p.photo_url && !p.profile_url && <p className="text-[11px] text-text-3">Add a photo or profile link in Settings → LinkedIn People to check it’s the right person.</p>}
      </div>
    </div>
  );
}

/** Wraps a trigger (a chip, a row) with a hover / focus card showing the person. */
export function PersonHover({ p, children, className, side = "top" }: { p: PersonLike; children: ReactNode; className?: string; side?: "top" | "right" }) {
  return (
    <span className={cn("group/person relative inline-flex", className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          "pointer-events-none invisible absolute z-30 w-72 rounded-md border border-border bg-surface p-3 text-left opacity-0 shadow-card transition-opacity group-focus-within/person:visible group-focus-within/person:opacity-100 group-hover/person:pointer-events-auto group-hover/person:visible group-hover/person:opacity-100",
          side === "top" ? "bottom-full left-0 mb-1.5" : "top-0 left-full ml-2",
        )}
      >
        <PersonDetails p={p} />
      </span>
    </span>
  );
}
