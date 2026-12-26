"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Select } from "@/components/ui/input";
import { Metric, MetricStrip } from "@/components/ui/metric";
import { formatSpan } from "@/lib/cx/inbox/sla";
import type { Agent, InboxStats } from "@/lib/cx/inbox/store";
import { num } from "@/lib/format";
import { useStreamHref } from "./stream-ui";

/** Whose numbers: the whole brand (All conversations), the signed-in person, the agents together, or picked people. */
export type StatsFor = {
  scope: "overall" | "mine" | "team" | "people"; people: string[]; agents: string[];
  /**
   * User groups this person leads (admin/oversight). On All conversations they may switch the numbers to a group
   * or to one of its members — a grievance admin watching the grievance team — without seeing anything else.
   */
  groups?: { id: string; name: string; memberIds: string[] }[];
  /** The group or person currently chosen, as `?stats=`. */
  selected?: string;
};

/**
 * The statistics above the ticket list. Each card opens exactly the tickets it counted: every date, without the
 * list's current filters.
 */
export function StatsStrip({ brand, stats, who, agents, me }: { brand: string; stats: InboxStats; who: StatsFor; agents: Agent[]; me: string }) {
  const { nav } = useStreamHref();
  const overall = who.scope === "overall", mine = who.scope === "mine";
  const one = who.scope === "people" && who.people.length === 1 ? who.people[0] : null;
  const nameOf = (id: string) => agents.find((a) => a.id === id)?.name ?? "Agent";
  const ledGroup = who.groups?.find((g) => g.id === who.selected) ?? null;
  const title = ledGroup ? ledGroup.name
    : overall ? "Overall" : mine ? "Your numbers" : one ? nameOf(one) : who.scope === "people" ? `${who.people.length} people` : "All agents";
  const list = (patch: Record<string, string>) => `/cx/inbox?${new URLSearchParams({ brand, ...patch, from: "all" })}`;
  // The inbox's assignee filter takes up to 50 people; with nobody to show there is nothing to open.
  const theirs = (view: "open" | "breached") =>
    overall ? list({ view }) : mine && view === "open" ? list({ view: "mine" }) : who.people.length && who.people.length <= 50 ? list({ view, assignee: who.people.join(",") }) : undefined;
  const queueHref = (assignee?: string) => `/cx/inbox/queued?${new URLSearchParams({ brand, ...(mine ? {} : { who: "all" }), ...(assignee ? { assignee } : {}) })}`;
  const own = mine ? "you" : "them";
  // Remembered while navigating (picking an agent reloads the page's data, not this component).
  const [open, setOpen] = useState(false);
  return (
    <details className="cx-inbox-stats group/stats" data-focus-hide open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-md px-1 py-1 text-[12.5px] font-medium text-text-2 hover:text-text [&::-webkit-details-marker]:hidden">
        Statistics <span className="font-normal text-text-3">· {title}</span><ChevronDown className="h-4 w-4 transition-transform group-open/stats:rotate-180" aria-hidden="true" />
      </summary>
      {!!who.groups?.length && (
        <Select aria-label="Show statistics for" className="mt-2 w-64"
          value={who.selected ?? ""}
          onChange={(e) => nav(`/cx/inbox?${new URLSearchParams({ brand, ...(e.target.value ? { stats: e.target.value } : {}) })}`)}>
          <option value="">Overall (the whole brand)</option>
          {who.groups.map((g) => (
            <optgroup key={g.id} label={g.name}>
              <option value={g.id}>{g.name} — everyone ({g.memberIds.length})</option>
              {g.memberIds.map((id) => <option key={id} value={id}>{nameOf(id)}{id === me ? " (you)" : ""}</option>)}
            </optgroup>
          ))}
        </Select>
      )}
      {!who.groups?.length && !overall && !mine && (
        <Select aria-label="Show statistics for" className="mt-2 w-56" value={one ?? ""} onChange={(e) => nav(queueHref(e.target.value || undefined))}>
          <option value="">{who.scope === "people" && !one ? `${who.people.length} people (show all agents)` : "All agents"}</option>
          {[...new Set([...who.agents, ...(one ? [one] : [])])].map((id) => <option key={id} value={id}>{nameOf(id)}{id === me ? " (you)" : ""}</option>)}
        </Select>
      )}
      <MetricStrip className="mt-3 grid-cols-2 divide-y-0 rounded-lg border border-border bg-surface sm:grid-flow-row sm:grid-cols-3 sm:divide-x-0 xl:grid-flow-col xl:grid-cols-none xl:divide-x">
        <Metric label={mine ? "My open" : "Open"} value={num(stats.open)} size="sm" href={theirs("open")} />
        {overall
          ? <Metric label="Unassigned" value={num(stats.unassigned)} size="sm" href={list({ view: "unassigned" })} />
          : <Metric label="Waiting in queue" value={num(stats.unassigned)} size="sm" href={queueHref("none")} sub="for any agent" info="Queued tickets nobody has yet. The same number for the whole team." />}
        <Metric label="SLA breached" value={num(stats.breached)} size="sm" href={theirs("breached")} info="Open tickets past their first-response or resolution due time." />
        <Metric label={mine ? "My first response" : "First response"} value={stats.frt_min == null ? "n/a" : formatSpan(stats.frt_min * 60_000)} size="sm" sub="median, last 30 days"
          info={overall ? undefined : `From when the ticket arrived to the first reply, for tickets first answered by ${own}.`} />
        <Metric label={overall ? "Created / resolved" : "Replied / resolved"} value={`${num(stats.in_7d)} / ${num(stats.solved_7d)}`} size="sm"
          sub={`last 7 days${stats.cleaned_7d ? ` · + ${num(stats.cleaned_7d)} closed in clean-up` : ""}`}
          info={overall ? "Old tickets closed in bulk by a clean-up are counted apart." : `Tickets ${own === "you" ? "you" : "they"} replied to, and resolved tickets assigned to ${own}. Old tickets closed in bulk by a clean-up are counted apart.`} />
        <Metric label={mine ? "My CSAT" : "CSAT"} value={stats.csat == null ? "n/a" : `${stats.csat.toFixed(1)} / 5`} size="sm" sub={stats.csat_n ? `${num(stats.csat_n)} ratings` : "no ratings yet"} />
      </MetricStrip>
    </details>
  );
}
