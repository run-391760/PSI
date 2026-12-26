"use client";

import { toast } from "@/components/ui/toast";
import { QueueControls } from "./queue-controls";
import { publicLink } from "@/lib/cx/inbox/links";
import { activeInboxFilters, clearInboxFilters, FILTER_KEYS, markDefaults } from "@/lib/cx/inbox/filter-query";
import { cxLabel } from "@/components/shell/cx-labels";
import { useUiPrefs } from "@/components/shell/ui-prefs";
import { AlarmClock, ArrowUpRight, Download, Expand, Filter, GitBranch, Inbox, ListOrdered, Loader2, MessagesSquare, Paperclip, Plus, Search, Settings2, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, Menu } from "@/components/ui/dialog";
import { Callout, EmptyState } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Segmented } from "@/components/ui/tabs";
import { mergeAction, newTicketAction, updateTicketsAction } from "@/app/(app)/cx/inbox/actions";
import { runQuickActionAction } from "@/app/(app)/cx/settings/automation/admin-actions";
import type { Signals } from "@/lib/cx/insights/signals";
import type { ClassificationNode, FieldDef } from "@/lib/cx/admin/fields";
import { type ReplyRights, applySuggestion, assignableAgents, CRM_STATUSES, crmLabel, describeChange, searchSuggestions, SETTABLE_STATUSES, statusAction, toPlainText, type InboxPrefs, type InboxSettings } from "@/lib/cx/inbox/model";
import type { Agent, Canned, InboxStats, PanelCounts, TicketDetail, TicketFilters, TicketListRow, View } from "@/lib/cx/inbox/store";
import type { Task } from "@/lib/cx/ops/tasks";
import { dateTimeLabel, num } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FLOATING_STYLE, useFloating } from "@/components/ui/floating";
import { Conversation } from "./conversation";
import { BreakIcon, CounterCard, CounterRow, PresenceDot, ProfileIcon, StreamPanel, type MoreConfig, type ViewKind } from "./filter-panel";
import { StreamCard } from "./stream-card";
import { assignedToPanel } from "@/lib/cx/inbox/people-panel";
import { fromInboxQuery } from "@/lib/cx/download/spec";
import { StreamProvider, useNavPending, useStreamHref, type AgentState } from "./stream-ui";
import { FeatureProvider, useFeatures } from "./features";
import type { ScopeOptions } from "@/lib/cx/ops/scope-model";
import { MEDIA_TYPES } from "@/lib/cx/ops/model";
import { type CardItem, profilePatch, sameStatusList, selectedProfileKey, statusBuckets, ticketCard, ticketHref, TICKET_SORT_OPTIONS, toggleListValue } from "@/lib/cx/inbox/stream";
import { StatsStrip, type StatsFor } from "./stats-strip";
import { playAlert, PrefsProvider, useNewItems, usePrefs } from "./prefs";
import { SettingsDialog } from "./ticket-dialogs";
import { Ago, SlaChip } from "./time";
import { Avatar, ChannelIcon, channelLabel, PriorityBadge, StatusBadge } from "./ui";

const VIEW_LABELS: { id: View; label: string }[] = [
  { id: "open", label: "All open" },
  { id: "mine", label: "My tasks" },
  { id: "unassigned", label: "Unassigned" },
  { id: "pending", label: "Pending" },
  { id: "breached", label: "SLA breached" },
  { id: "solved", label: "Resolved" },
  { id: "all", label: "All" },
];
const SORTS: [string, string][] = [["", "Priority, then latest"], ["latest", "Date – Latest first"], ["sla", "SLA priority – highest first"], ["updated", "Last updated"], ["newest", "Newest first"], ["oldest", "Oldest first"]];
const MORE_KEYS = ["from", "to", "profile", "topic", "severity", "escalated", "email", "assignee"] as const;

export type InboxProps = {
  /** The person's features (Settings → Users): what they lack is hidden. */
  perms?: string[];
  brand: { id: string; name: string };
  me: { id: string; name: string };
  role: string;
  filters: TicketFilters;
  tickets: TicketListRow[];
  /** Which page of the list this is, and how many tickets the filters match in all (BUG-004, TQ-011, TQ-018). */
  paging?: { page: number; perPage: number; total: number; exact: boolean };
  counts: Record<View, number>;
  stats: InboxStats;
  /** Whose numbers the statistics are: the whole brand, the signed-in person, the agents together or picked people. */
  statsFor: StatsFor;
  /**
   * Whose work this person may see and export (admin/oversight): null means the whole brand, otherwise themselves
   * plus the members of every user group they lead.
   */
  oversightIds?: string[] | null;
  agents: Agent[];
  teams: string[];
  tags: string[];
  canned: Canned[];
  channels: { id: string; kind: string; name: string }[];
  topics: { id: string; name: string }[];
  severities: string[];
  selected: TicketDetail | null;
  ai: boolean;
  prefs: InboxPrefs;
  settings: InboxSettings;
  signature: { body: string; imageFileId: string | null; imageUrl: string | null; enabled: boolean };
  hasSignature: boolean;
  hasEmail: boolean;
  emailSuggestions: string[];
  fieldDefs: FieldDef[];
  tree: ClassificationNode[];
  signals: Signals | null;
  quickActions: { id: string; name: string; description: string }[];
  /** May edit or delete posted replies: anyone's, or only their own (Settings → Roles). */
  replyRights: ReplyRights;
  /** WP-B: clusters (profile groups), filter-panel counters, the selected ticket's tasks/bookmarks, a card action to open (?act=). */
  groups: { id: string; name: string }[];
  panel: PanelCounts;
  ops: { tasks: Task[]; bookmarks: { ticket: boolean; messages: string[] } } | null;
  act: string | null;
  /** WP-K2: Topic / Profile picker options, agent presence for ACTIVE USERS, More Filters options. */
  scopeOptions: ScopeOptions;
  agentStates: AgentState[];
  more: MoreConfig;
  /** Listening mentions that never became tickets (All view / Type → Listening), newest first. */
  listening?: CardItem[];
  /**
   * Filters that kept listening mentions out of this list entirely, in the words the filter panel uses. Set when
   * the list is filtered by something only a ticket can answer, so the absence is explained rather than silent.
   */
  listeningHidden?: string[];
  /** Inbox Type in effect: all, actionable, nonactionable, listening. */
  type?: string;
  revision?: string | null;
  /** Waiting queue: the list is fixed to the queued tickets; the view chips give way to the queue's controls. */
  queue?: { controls: Parameters<typeof QueueControls>[0]; positions: Record<string, number | null> };
};

export function InboxClient(props: InboxProps) {
  return (
    <FeatureProvider perms={props.perms}>
      <PrefsProvider brand={props.brand.id} initial={props.prefs.viewConfigured ? props.prefs : { ...props.prefs, mode: "split", align: "left" }}>
        <InboxInner {...props} />
      </PrefsProvider>
    </FeatureProvider>
  );
}

function InboxInner(props: InboxProps) {
  const { brand, filters, tickets, counts, stats, selected, queue } = props;
  const listening = props.listening;
  const mixedCards = useMemo(() => {
    const all = tickets.map((t) => ticketCard(t, queue ? {
      queued: { assigned: !!t.assignee_id, position: queue.positions[t.id] ?? null },
    } : undefined));
    if (!listening?.length) return all;
    const dir = filters.sort === "oldest" ? 1 : -1;
    return [...all, ...listening].sort((a, b) => dir * (a.at ?? "").localeCompare(b.at ?? ""));
  }, [tickets, listening, filters.sort, queue]);
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const { prefs, setPrefs } = usePrefs();
  const { prefs: displayPrefs } = useUiPrefs();
  const [checked, setChecked] = useState<Set<string>>(new Set());
  /** "Assigned to" panel: show the whole team, including people with nothing open. */
  const [allPeople, setAllPeople] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [refreshing, refresh] = useTransition();
  // Last automatic refresh (see the polling effect) and how many tickets are ticked, read without re-subscribing.
  const lastRefresh = useRef(Date.now());
  const checkedRef = useRef(0);
  useEffect(() => { checkedRef.current = checked.size; }, [checked]);
  const activeMore = MORE_KEYS.filter((k) => k === "from" ? search.get(k) && search.get(k) !== "all" : k === "to" ? search.get(k) : filters[k]);
  const [moreOpen, setMoreOpen] = useState(activeMore.length > 0);
  const cards = prefs.mode === "cards";
  const viewKind: ViewKind = cards ? "cards" : prefs.align;

  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(search.toString());
    for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k);
    if (!("act" in patch)) p.delete("act");
    // Changing a filter starts again at page one: page 5 of the old list is nowhere in the new one.
    if (!("p" in patch) && Object.keys(patch).some((k) => (FILTER_KEYS as readonly string[]).includes(k) || k === "who")) p.delete("p");
    return `${pathname}?${markDefaults(pathname, p.toString())}`;
  };
  // Tracked navigation: the toolbar and filter panel show "Updating…" until the filtered page arrives.
  const { nav } = useStreamHref();
  const updating = useNavPending();
  const go = (patch: Record<string, string | null>) => nav(href(patch));
  const clearFilters = () => {
    setMoreOpen(false);
    setChecked(new Set());
    const query = new URLSearchParams(clearInboxFilters(search.toString()));
    query.set("reset", "1");
    nav(query.size ? `${pathname}?${query}` : pathname);
  };
  const setView = (v: ViewKind) => setPrefs(v === "cards" ? { mode: "cards" } : { mode: "split", align: v });
  const toggleFilters = () => {
    if (cards && !selected && !displayPrefs.focus && window.matchMedia("(min-width: 1024px)").matches) setPrefs({ panel: !prefs.panel });
    else setDrawer(true);
  };
  const streamCtx = { brand: brand.id, me: props.me, agents: props.agents, agentStates: props.agentStates, tree: props.tree, readOnly: props.role === "viewer", closeOnReply: props.settings.closeOnReply, perms: props.perms };
  // Features this person has (Settings → Users): the ones they lack are hidden.
  const has = useFeatures();
  const canFilter = has("filters");

  const includeListening = props.type === "all" || props.type === "listening";
  const hasSelection = !!selected;
  const liveQuery = search.toString();
  // Poll a small revision response; keep a slower refresh for time-based counts and ancillary data.
  // With many agents on the same brand, every change would otherwise make every open tab re-render the whole page at
  // the same moment (the embedded database answers one query at a time, so their clicks would wait behind those
  // renders). So: a tab re-renders at most every MIN_GAP, after a random delay, and never while its agent is busy
  // (a dialog or menu open, typing a reply, tickets ticked for a bulk action).
  useEffect(() => {
    if (refreshing) return;
    const controller = new AbortController();
    const pageUrl = window.location.href;
    const url = `/api/cx/inbox/refresh?brand=${encodeURIComponent(brand.id)}&listening=${includeListening ? "1" : "0"}`;
    const MIN_GAP = 15_000;
    let timer: ReturnType<typeof setTimeout>;
    let pending: ReturnType<typeof setTimeout> | undefined;
    let inFlight = false;
    const busy = () => {
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && (el as HTMLInputElement).type !== "checkbox") || el.isContentEditable);
      const drafted = [...document.querySelectorAll<HTMLTextAreaElement>("main textarea")].some((t) => t.value.trim());
      return typing || drafted || !!document.querySelector("dialog[open], [aria-modal='true'], [role='menu'], [role='listbox'], [data-classify-open]") || checkedRef.current > 0;
    };
    const canRefresh = () => document.visibilityState === "visible" && window.location.href === pageUrl && !busy();
    const doRefresh = () => {
      if (pending) return;
      const wait = Math.max(0, lastRefresh.current + MIN_GAP - Date.now()) + Math.random() * 2_500;
      pending = setTimeout(() => {
        pending = undefined;
        if (controller.signal.aborted || !canRefresh()) return;
        lastRefresh.current = Date.now();
        refresh(() => router.refresh());
      }, wait);
    };
    const check = async () => {
      if (inFlight || !canRefresh()) return;
      inFlight = true;
      try {
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        if (response.ok) {
          const data = await response.json() as { revision: string };
          if (!controller.signal.aborted && canRefresh() && data.revision !== props.revision) doRefresh();
        }
      } catch {
        // Keep the current view if the network is temporarily unavailable.
      } finally {
        inFlight = false;
      }
    };
    const schedule = () => {
      timer = setTimeout(async () => {
        await check();
        if (!controller.signal.aborted) schedule();
      }, 5_000 + Math.random() * 2_000);
    };
    // Time-based counts (SLA timers, "x min ago") drift slowly: a full refresh every 2 minutes is enough.
    const fallback = setInterval(() => {
      if (!inFlight && canRefresh()) doRefresh();
    }, 120_000);
    if (!hasSelection) {
      schedule();
      document.addEventListener("visibilitychange", check);
    }
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(pending);
      clearInterval(fallback);
      document.removeEventListener("visibilitychange", check);
    };
  }, [brand.id, hasSelection, includeListening, liveQuery, pathname, props.revision, refreshing, refresh, router]);
  useEffect(() => setChecked((c) => new Set([...c].filter((id) => tickets.some((t) => t.id === id)))), [tickets]);
  // Sound alert on new tickets (My profile → "Alert me on new tickets").
  useNewItems(tickets.filter((t) => t.crm_status === "new").map((t) => t.id), () => { if (prefs.soundNewTicket) playAlert("ticket"); });

  const sel = tickets.filter((t) => checked.has(t.id));
  const bulk = async (patch: Parameters<typeof updateTicketsAction>[2]) => {
    setError(null);
    const n = checked.size;
    const r = await updateTicketsAction(brand.id, [...checked], patch);
    if (!r.ok) setError(r.error);
    else { setChecked(new Set()); toast(describeChange(patch, { count: n, meId: props.me.id, nameOf: (id) => props.agents.find((a) => a.id === id)?.name })); }
    router.refresh();
  };
  const channelKinds = useMemo(() => [...new Set([...props.channels.map((c) => c.kind), ...tickets.map((t) => t.channel_kind)])], [props.channels, tickets]);
  const activeFilters = activeInboxFilters(search.toString()).filter((key) =>
    !queue || (key !== "view" && (key !== "from" || search.get("from") !== "all") && (key !== "sort" || filters.sort !== "oldest")),
  );
  const hasFilters = activeFilters.length > 0 || !!(queue && filters.sort === "latest");
  const exportQs = new URLSearchParams([...search.entries()].filter(([k]) => !["t", "ticket", "act"].includes(k)));
  exportQs.set("brand", brand.id);
  if (queue) {
    exportQs.set("view", "queued");
    exportQs.set("sort", filters.sort ?? "oldest");
  }
  // "What did they do?": every reply, note and action of the people picked under Assignee (agents: their own) in the
  // page's dates, one row each, with the ticket and the customer's message, in one sheet.
  const pickedPeople = (search.get("assignee") ?? "").split(",").filter((x) => x && x !== "none");
  // Whose work this person may export: everyone for managers, otherwise themselves plus the members of any user
  // group they lead — a grievance admin over the grievance team (admin/oversight). The route checks it again.
  const maySee = (id: string) => props.oversightIds == null || props.oversightIds.includes(id);
  const allowedPeople = pickedPeople.filter(maySee);
  const workIds = allowedPeople.length ? allowedPeople : [props.me.id];
  const workWho = workIds.length === 1 && workIds[0] === props.me.id ? "my" : workIds.length === 1 ? `${props.agents.find((a) => a.id === workIds[0])?.name ?? "this person"}'s` : `${workIds.length} people's`;
  const workQs = new URLSearchParams(exportQs);
  workQs.set("assignee", workIds.join(","));
  // The download centre, opened on this page's filters. It carries what it can express and names the rest, rather
  // than handing back a wider file that looks like the list.
  const centre = fromInboxQuery(exportQs.toString(), brand.id, { queue: !!queue });
  if (centre.dropped.length) centre.params.set("dropped", centre.dropped.join(","));
  const menuItem = "block rounded px-2 py-1.5 text-text hover:bg-surface-3";
  const exportItems = (close: () => void) => (
    <>
      {has("export") && <>
        <a onClick={close} href={`/api/cx/inbox/export?${exportQs.toString()}`} className={menuItem}>Export matching tickets (Excel)</a>
        <a onClick={close} href={`/api/cx/inbox/export?${exportQs.toString()}&format=csv`} className={menuItem}>Export matching tickets (CSV)</a>
        <a onClick={close} href={`/cx/download?${centre.params.toString()}`} className={menuItem}
          title="Choose a template, columns and tabs, or take messages and activity for the same period">More download options…</a>
        <div className="my-1 border-t border-border" />
      </>}
      <a onClick={close} href={`/api/cx/inbox/work-export?${workQs.toString()}`} className={menuItem} title="Every reply, note and ticket action in these dates, with the ticket and the customer's message">Export {workWho} work (Excel)</a>
      <a onClick={close} href={`/api/cx/inbox/work-export?${workQs.toString()}&format=csv`} className={menuItem}>Export {workWho} work (CSV)</a>
    </>
  );

  const onCheck = (id: string) => (v: boolean) => setChecked((c) => { const n = new Set(c); if (v) n.add(id); else n.delete(id); return n; });
  const groupName = props.groups.find((g) => g.id === filters.group)?.name;
  const staticPanel = cards && !selected && prefs.panel && !displayPrefs.focus && canFilter;
  const pc = props.panel;
  const media = (filters.media ?? "").split(",").filter(Boolean);
  const pkey = selectedProfileKey(filters);
  const buckets = statusBuckets(pc.crm ?? {});
  const view = filters.view ?? "open";
  // Who open conversations are assigned to, and who is actually at the keyboard (see assignedToPanel).
  const panelPeople = useMemo(
    () => assignedToPanel(props.agentStates, pc.agents, { selected: filters.assignee, showAll: allPeople }),
    [props.agentStates, pc.agents, filters.assignee, allPeople],
  );
  const counters = (
    <>
      {!queue && <CounterCard title={cxLabel("Ticketing view")}>
        <CounterRow label={cxLabel("Responded Tickets")} n={pc.crm?.responded ?? pc.responded} active={filters.status === "responded"} href={href(filters.status === "responded" ? { status: null, view: null, t: null } : { status: "responded", view: "all", t: null })} />
        <CounterRow label={cxLabel("My Tickets")} n={counts.mine ?? 0} active={view === "mine" && !filters.status} href={href({ view: view === "mine" ? null : "mine", status: null, t: null })} />
        <CounterRow label="SLA Breached" n={counts.breached ?? 0} active={view === "breached"} href={href({ view: view === "breached" ? null : "breached", status: null, t: null })} />
      </CounterCard>}
      <CounterCard title={cxLabel("Ticket status")} total={buckets.reduce((a, b) => a + b.n, 0)}>
        {buckets.map((b) => {
          const on = sameStatusList(filters.status, b.value);
          return <CounterRow key={b.id} label={b.label} n={b.n} active={on} href={href(on ? { status: null, view: null, t: null } : { status: b.value, view: "all", t: null })} />;
        })}
        {/* Closed tickets a Super Admin / admin has reviewed (the review is on the ticket). */}
        <CounterRow label="Reviewed" n={pc.reviewed ?? 0} active={filters.reviewed === "1"} href={href(filters.reviewed === "1" ? { reviewed: null, t: null } : { reviewed: "1", status: null, view: "all", t: null })} />
      </CounterCard>
      <CounterCard
        title={cxLabel("Active users")}
        total={pc.unassigned + pc.agents.reduce((a, x) => a + x.n, 0)}
        hint={`open conversations · ${panelPeople.online} of ${panelPeople.team} online now`}
      >
        <CounterRow label={cxLabel("Queue UnAssigned")} n={pc.unassigned} icon={<PresenceDot status="unknown" statusName="Nobody is holding these" />} active={filters.assignee === "none"} href={href({ assignee: filters.assignee === "none" ? null : "none", t: null })} />
        {panelPeople.shown.map((a) => (
          <CounterRow
            key={a.id} label={a.name} n={a.n}
            icon={<PresenceDot status={a.presence?.status ?? "unknown"} statusName={a.presence?.statusName} lastSeenAt={a.presence?.lastSeenAt} stale={a.presence?.stale} />}
            suffix={<>
              <BreakIcon status={a.presence?.status} paused={a.presence?.paused} name={a.presence?.statusName} />
              {!a.member && <Badge tone="warning" title="Still holds open conversations but can no longer be assigned work here: removed from the team, or left as a viewer">Off the team</Badge>}
            </>}
            active={filters.assignee === a.id} href={href({ assignee: filters.assignee === a.id ? null : a.id, t: null })}
          />
        ))}
        {panelPeople.hidden > 0 && (
          <li><button type="button" onClick={() => setAllPeople(true)} className="w-full rounded px-2 py-1 text-left text-[12.5px] text-link hover:bg-surface-3">Show {panelPeople.hidden} more {panelPeople.hidden === 1 ? "person" : "people"} with nothing open</button></li>
        )}
      </CounterCard>
      <CounterCard title="Media type" total={pc.total}>
        {MEDIA_TYPES.filter((m) => pc.media.some((x) => x.id === m.id && x.n > 0) || media.includes(m.id)).map((m) => (
          <CounterRow key={m.id} label={m.label} n={pc.media.find((x) => x.id === m.id)?.n ?? 0} active={media.includes(m.id)} href={href({ media: toggleListValue(media, m.id), t: null })} />
        ))}
      </CounterCard>
      <CounterCard title="Profile" total={pc.total}>
        {(pc.profiles ?? []).map((p) => <CounterRow key={p.key} label={p.name} n={p.n} icon={<ProfileIcon network={p.network} />} active={pkey === p.key} href={href({ ...(pkey === p.key ? { profile: null, topic: null, channel: null } : profilePatch(p.key)), t: null })} />)}
      </CounterCard>
    </>
  );
  const panelEl = (modal: boolean) => (
    <StreamPanel scopeOptions={props.scopeOptions} mediaCounts={pc.media} sortOptions={TICKET_SORT_OPTIONS} defaultSort={queue ? "oldest" : "latest"} allTimeDefault={!!queue} more={props.more} view={viewKind} onView={setView} counters={counters} onClose={modal ? undefined : () => setPrefs({ panel: false })} className={modal ? "h-full" : undefined} modal={modal} />
  );
  const searchBox = !canFilter ? <div className="min-w-0 flex-1" /> : <SearchBox queued={!!queue} initial={filters.q ?? ""} fields={props.fieldDefs} onSearch={(q) => go({ q: q || null, t: null })} />;

  const header = (
    <div className="cx-inbox-toolbar space-y-3 border-b border-border p-4">
      <div className="flex items-center gap-1.5">
        {searchBox}
        {has("new_ticket") && <Button size="sm" variant={queue ? "secondary" : "primary"} onClick={() => setNewOpen(true)} aria-label="New ticket" disabled={props.role === "viewer"}><Plus className="h-3.5 w-3.5" /><span>New</span></Button>}
        {canFilter && <button onClick={toggleFilters} className={cn("inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[12.5px]", staticPanel ? "border-link text-link" : "border-border-strong text-text-2 hover:bg-surface-3")} aria-label="Filter panel" title="Filter panel: clusters, topics and profiles, dates, media types, counters">
          <Filter className="h-3.5 w-3.5" /><span className="hidden xl:inline">Filters</span>
        </button>}
        <button onClick={() => setSettingsOpen(true)} className="rounded-md border border-border-strong p-1.5 text-text-2 hover:bg-surface-3" aria-label="Inbox settings" title="Inbox settings (view, sounds, signature, ticket settings)"><Settings2 className="h-4 w-4" /></button>
      </div>
      {queue ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2"><QueueControls {...queue.controls} /></div>
      ) : (
      <nav className="scroll-thin flex gap-1 overflow-x-auto pb-0.5 sm:flex-wrap" aria-label="Views">
        {VIEW_LABELS.map((v) => (
          <Link key={v.id} href={href({ view: v.id === "open" ? null : v.id, t: null })} scroll={false} onClick={(e) => e.currentTarget.blur()} aria-current={(filters.view ?? "open") === v.id ? "page" : undefined} className={cn("inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[12px]", (filters.view ?? "open") === v.id ? "border-link bg-brand-soft font-medium text-link" : "border-border text-text-2 hover:bg-surface-3")}>
            {v.label}
            <span className={cn("tabular-nums", v.id === "breached" && counts[v.id] > 0 ? "text-critical-ink" : "text-text-3")}>{counts[v.id] ?? 0}</span>
          </Link>
        ))}
        <Link href={`/cx/inbox/queued?brand=${brand.id}`} className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-border-strong px-2.5 py-1 text-[12px] text-text-2 hover:bg-surface-3"><ListOrdered className="h-3 w-3" />Queued<span className="tabular-nums text-text-3">{counts.queued ?? 0}</span></Link>
      </nav>
      )}
      {canFilter && <div className="flex flex-wrap gap-1.5">
        <FilterSelect label="Channel" value={filters.channel} onChange={(v) => go({ channel: v, t: null })} options={channelKinds.map((k) => [k, channelLabel(k)])} />
        <FilterSelect label="Status" value={filters.status} onChange={(v) => go({ status: v, t: null })} options={CRM_STATUSES.map((s) => [s.id, s.label])} />
        <FilterSelect label="Priority" value={filters.priority} onChange={(v) => go({ priority: v, t: null })} options={[["urgent", "Urgent"], ["high", "High"], ["normal", "Normal"], ["low", "Low"]]} />
        <FilterSelect label="Sentiment" value={filters.sentiment} onChange={(v) => go({ sentiment: v, t: null })} options={[["negative", "Negative"], ["neutral", "Neutral"], ["positive", "Positive"], ["mixed", "Mixed"]]} />
        {props.teams.length > 0 && <FilterSelect label="Team" value={filters.team} onChange={(v) => go({ team: v, t: null })} options={props.teams.map((t) => [t, t])} />}
        {props.tags.length > 0 && <FilterSelect label="Tag" value={filters.tag} onChange={(v) => go({ tag: v, t: null })} options={props.tags.map((t) => [t, t])} />}
        <button onClick={() => setMoreOpen((x) => !x)} className={cn("inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[12px]", moreOpen || activeMore.length ? "border-link text-link" : "border-border-strong text-text-2 hover:bg-surface-3")} aria-expanded={moreOpen}>
          <SlidersHorizontal className="h-3 w-3" />More filters{activeMore.length ? ` (${activeMore.length})` : ""}
        </button>
        {(hasFilters || filters.q) && (
          <button className="inline-flex items-center gap-1 px-1 text-[12px] text-link hover:underline" onClick={clearFilters}>
            <X className="h-3 w-3" />Clear
          </button>
        )}
      </div>}
      {moreOpen && canFilter && (
        <div className={cn("grid grid-cols-2 gap-1.5 rounded-md bg-surface-2 p-2", cards && "sm:grid-cols-4")}>
          <label className="text-[11.5px] text-text-3">From<Input type="date" value={filters.from ?? ""} onChange={(e) => go({ from: e.target.value || null, t: null })} className="h-7 text-[12px]" /></label>
          <label className="text-[11.5px] text-text-3">To<Input type="date" value={filters.to ?? ""} onChange={(e) => go({ to: e.target.value || null, t: null })} className="h-7 text-[12px]" /></label>
          <FilterSelect label="Any profile" value={filters.profile} onChange={(v) => go({ profile: v, t: null })} options={props.channels.map((c) => [c.id, `${c.name} (${channelLabel(c.kind)})`])} />
          <FilterSelect label="Any topic" value={filters.topic} onChange={(v) => go({ topic: v, t: null })} options={props.topics.map((t) => [t.id, t.name])} />
          <FilterSelect label="Any severity" value={filters.severity} onChange={(v) => go({ severity: v, t: null })} options={props.severities.map((s) => [s, s])} />
          <FilterSelect label="Any assignee" value={filters.assignee} onChange={(v) => go({ assignee: v, t: null })} options={[["none", "Unassigned"], ...props.agents.map((a) => [a.id, a.name] as [string, string])]} />
          <FilterSelect label="Escalated or not" value={filters.escalated} onChange={(v) => go({ escalated: v, t: null })} options={[["1", "Escalated"], ["0", "Not escalated"]]} />
          <FilterSelect label="Any email state" value={filters.email} onChange={(v) => go({ email: v, t: null })} options={[["sent", "Email sent, no reply"], ["received", "Reply received"], ["not_sent", "No email sent"]]} />
          <Select value={filters.sort ?? ""} onChange={(e) => go({ sort: e.target.value || null, t: null })} className={cn("col-span-2 h-7 py-0 text-[12px]", filters.sort && "border-link text-link")} aria-label="Sort">
            {SORTS.map(([v, l]) => <option key={v} value={v}>Sort: {l}</option>)}
          </Select>
        </div>
      )}
      {filters.post && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-info-soft px-2.5 py-1.5 text-[12.5px] text-text-2">
          <MessagesSquare className="h-3.5 w-3.5 text-link" />
          <span className="flex-1">All comments and tickets on this post ({tickets.length}).</span>
          {tickets.find((t) => t.post_key === filters.post)?.post_url && <a href={tickets.find((t) => t.post_key === filters.post)!.post_url!} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-link hover:underline">Open post<ArrowUpRight className="h-3 w-3" /></a>}
          <Link href={href({ post: null, t: null })} className="inline-flex items-center gap-0.5 text-link hover:underline"><X className="h-3 w-3" />Clear</Link>
        </div>
      )}
      {groupName && <div className="text-[11.5px] text-text-3">Profile group: <span className="font-medium text-text-2">{groupName}</span></div>}
    </div>
  );

  const cardHeader = (
    <div className="cx-inbox-toolbar mb-4 flex min-w-0 flex-wrap items-center gap-3">
      {searchBox}
      {queue && <QueueControls {...queue.controls} />}
      {has("new_ticket") && <Button variant={queue ? "secondary" : "primary"} onClick={() => setNewOpen(true)} aria-label="New ticket" disabled={props.role === "viewer"}><Plus className="h-4 w-4" /><span>New conversation</span></Button>}
      {canFilter && <button onClick={toggleFilters} className={cn("inline-flex h-9 items-center gap-1.5 rounded-md border bg-surface px-3 text-[13px]", staticPanel ? "border-link text-link lg:hidden" : "border-border-strong text-text-2 hover:bg-surface-3")} aria-label="Filter panel"><Filter className="h-4 w-4" />Filter</button>}
      <Menu align="right" trigger={() => <span className="inline-flex h-9 items-center rounded-md border border-border-strong bg-surface px-2.5 text-text-2 hover:bg-surface-3" title="Export"><Download className="h-4 w-4" /></span>}>
        {(close) => (
          <div className="w-64 p-1 text-[12.5px]">{exportItems(close)}</div>
        )}
      </Menu>
      <button onClick={() => setSettingsOpen(true)} className="rounded-md border border-border-strong bg-surface p-2 text-text-2 hover:bg-surface-3" aria-label="Inbox settings" title="Inbox settings"><Settings2 className="h-4 w-4" /></button>
      {(hasFilters || filters.q || (!queue && filters.view && filters.view !== "open")) && (
        <div className="flex w-full flex-wrap items-center gap-1.5 text-[12px]">
          <span className="text-text-3">{tickets.length}{tickets.length >= 300 ? "+" : ""} ticket{tickets.length === 1 ? "" : "s"}{updating && <span role="status" className="ml-2 inline-flex items-center gap-1 text-link"><Loader2 className="h-3.5 w-3.5 animate-spin" />Updating…</span>}</span>
          {filters.post && <Link href={href({ post: null, t: null })} className="inline-flex items-center gap-1 rounded-full border border-link/40 bg-brand-soft px-2 py-0.5 text-link"><MessagesSquare className="h-3 w-3" />Same post<X className="h-3 w-3" /></Link>}
          <button className="inline-flex items-center gap-1 px-1 text-link hover:underline" onClick={clearFilters}><X className="h-3 w-3" />Clear all filters</button>
        </div>
      )}
    </div>
  );

  // Selecting every ticket at once, and closing / ignoring several at once, are for the Super Admin (owner) only.
  const superAdmin = props.role === "owner";
  const bulkStatuses = SETTABLE_STATUSES.filter((s) => s.id !== "new" && (superAdmin || !["closed", "ignored"].includes(s.id)) && has(`status:${s.id}`));
  const bulkBar = checked.size > 0 && props.role !== "viewer" && (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-surface-2 px-3 py-2 text-[12.5px]">
      <span className="font-medium text-text">{checked.size} selected</span>
      {has("assign") && <Button size="sm" variant="ghost" onClick={() => bulk({ assignee_id: props.me.id })}>Assign to me</Button>}
      {has("status:solved") && <Button size="sm" variant="ghost" onClick={() => bulk({ status: "solved" })}>Resolve</Button>}
      {bulkStatuses.length > 0 && <BulkSelect label="Status" onPick={(v) => bulk({ status: v as TicketListRow["crm_status"] })} options={bulkStatuses.map((s) => [s.id, statusAction(s.id)])} />}
      {has("triage") && <BulkSelect label="Priority" onPick={(v) => bulk({ priority: v as TicketListRow["priority"] })} options={[["urgent", "Urgent"], ["high", "High"], ["normal", "Normal"], ["low", "Low"]]} />}
      {has("triage") && props.severities.length > 0 && <BulkSelect label="Severity" onPick={(v) => bulk({ severity: v === "-" ? null : v })} options={[["-", "Not set"], ...props.severities.map((s) => [s, s] as [string, string])]} />}
      {has("assign") && <BulkSelect label="Assign" onPick={(v) => bulk({ assignee_id: v === "-" ? null : v })} options={[["-", "Unassigned"], ...assignableAgents(props.agents, props.me.id).map((a) => [a.id, a.name] as [string, string])]} />}
      {has("triage") && props.teams.length > 0 && <BulkSelect label="Team" onPick={(v) => bulk({ team: v === "-" ? null : v })} options={[["-", "No team"], ...props.teams.map((t) => [t, t] as [string, string])]} />}
      {has("content_tags") && <BulkTag onAdd={(tag) => bulk({ addTags: [tag] })} />}
      {has("quick_actions") && props.quickActions.length > 0 && <BulkSelect label="Quick action" onPick={async (id) => {
        setError(null);
        const r = await runQuickActionAction(brand.id, id, [...checked]);
        if (!r.ok) setError(r.error); else { if (r.data.failed) setError(`${r.data.failed} of ${r.data.tickets + r.data.failed} tickets could not be updated.`); else toast(`Quick action applied to ${r.data.tickets} ticket${r.data.tickets === 1 ? "" : "s"}`); setChecked(new Set()); }
        router.refresh();
      }} options={props.quickActions.map((q) => [q.id, q.name] as [string, string])} />}
      {sel.length >= 2 && has("link_merge") && (
        <Button size="sm" variant="ghost" onClick={async () => {
          const target = [...sel].sort((a, b) => a.number - b.number)[0];
          const r = await mergeAction(brand.id, target.id, sel.filter((t) => t.id !== target.id).map((t) => t.id));
          if (!r.ok) setError(r.error); else { setChecked(new Set()); go({ t: target.id }); }
        }}>Merge into #{Math.min(...sel.map((t) => t.number))}</Button>
      )}
      {has("export") && <a className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3" href={`/api/cx/inbox/export?brand=${brand.id}&ids=${[...checked].join(",")}`}><Download className="h-3.5 w-3.5" />Excel</a>}
      <Button size="sm" variant="ghost" onClick={() => setChecked(new Set())}>Clear</Button>
    </div>
  );

  // "Tickets 301-600 of 3,360", and the links to walk through them. A list that stops with no total and no way
  // forward hid nine tickets in ten on a busy brand (BUG-004, TQ-011, TQ-018).
  const paging = props.paging;
  const first = paging ? (paging.page - 1) * paging.perPage + 1 : 1;
  const last = paging ? first + tickets.length - 1 : tickets.length;
  const totalLabel = paging ? `${paging.exact ? "" : "at least "}${num(paging.total)}` : "";
  const more = !!paging && last < paging.total;
  const countLabel = !paging || paging.total <= paging.perPage
    ? `${tickets.length} ticket${tickets.length === 1 ? "" : "s"}`
    : `Tickets ${num(first)}\u2013${num(last)} of ${totalLabel}`;
  const pageLink = (to: number, label: string, disabled: boolean) => (
    <button type="button" disabled={disabled} onClick={() => go({ p: to <= 1 ? null : String(to) })}
      className="inline-flex h-7 items-center rounded-md border border-border px-2.5 text-[12.5px] text-text-2 hover:bg-surface-3 disabled:cursor-not-allowed disabled:opacity-40">{label}</button>
  );
  const pager = !paging || (paging.page === 1 && !more) ? null : (
    <nav aria-label="Ticket pages" className="mt-3 flex items-center justify-center gap-2 text-[12.5px] text-text-3">
      {pageLink(paging.page - 1, "\u2190 Previous", paging.page <= 1)}
      <span>Page {num(paging.page)} of {num(Math.max(1, Math.ceil(paging.total / paging.perPage)))}</span>
      {pageLink(paging.page + 1, "Next \u2192", !more)}
    </nav>
  );

  // Mentions that never became a ticket cannot have a status, an assignee or a priority, so such a filter leaves them
  // out altogether. Saying so beats a list that silently changes what it is made of.
  const hiddenNote = props.listeningHidden?.length
    ? <span className="ml-1 text-text-3" title="A mention that never became a ticket has no status, assignee or priority to match.">· listening hidden by {props.listeningHidden.join(", ").toLowerCase()}</span>
    : null;

  const listToolbar = (
    <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-[12px] text-text-3">
      {superAdmin && has("bulk") && <Checkbox checked={tickets.length > 0 && checked.size === tickets.length} onChange={(e) => setChecked(e.target.checked ? new Set(tickets.map((t) => t.id)) : new Set())} aria-label="Select all" title="Select all (Super Admin)" />}
      <span className="flex-1">{countLabel}{listening?.length ? ` + ${listening.length} listening` : ""}{hiddenNote}{updating && <span role="status" className="ml-2 inline-flex items-center gap-1 text-link"><Loader2 className="h-3.5 w-3.5 animate-spin" />Updating…</span>}</span>
      <Segmented value={prefs.layout} onChange={(v) => setPrefs({ layout: v })} options={[{ value: "ticket", label: "List" }, { value: "chat", label: "Chat" }]} />
      <button type="button" onClick={() => setView("cards")} className="inline-flex h-6 items-center rounded px-1.5 text-[12px] text-link hover:bg-surface-3" title="Ticket view (Konnect cards)">Cards</button>
      <Menu align="right" trigger={() => <span className="inline-flex h-6 items-center rounded px-1 hover:bg-surface-3" title="Export"><Download className="h-3.5 w-3.5" /></span>}>
        {(close) => (
          <div className="w-64 p-1 text-[12.5px]">{exportItems(close)}</div>
        )}
      </Menu>
    </div>
  );
  const empty = queue
    ? <EmptyState icon={<ListOrdered className="h-5 w-5" />} title={hasFilters ? "No queued tickets match" : "The queue is empty"} description={hasFilters ? "Clear the filters to see the whole queue." : "Tickets waiting for assignment appear here."} />
    : <EmptyState icon={<Inbox className="h-5 w-5" />} title={hasFilters ? "No tickets match" : "Nothing here"} description={props.channels.length ? "New conversations from your channels appear here." : "Connect email, live chat or a web form to start receiving conversations."} action={props.channels.length ? undefined : <Link className="text-[13px] text-link hover:underline" href={`/cx/settings/channels?brand=${brand.id}`}>Connect a channel →</Link>} />;

  return (
    <div className="cx-inbox min-w-0 space-y-5">
      {has("stats") && <StatsStrip brand={brand.id} stats={stats} who={props.statsFor} agents={props.agents} me={props.me.id} />}

      <div className="flex min-w-0 items-start gap-4">
        <div className="min-w-0 flex-1">
          {cards && !selected ? (
            /* ---------------------------------------------------------------- card view */
            <section className="min-w-0" aria-label="Tickets">
              {cardHeader}
              {error && <Callout tone="critical" className="mb-2">{error}</Callout>}
              {mixedCards.length === 0 ? <div className="rounded-md border border-border bg-surface">{empty}</div> : (
                <StreamProvider value={streamCtx}>
                  <ul className="space-y-3">
                    {mixedCards.map((c) => <StreamCard key={c.key} c={c} variant={c.kind === "mention" ? "message" : queue ? "queued" : "ticket"} detailUrl={queue && c.ticketId ? href({ t: c.ticketId, ticket: null }) : undefined} />)}
                  </ul>
                  {pager}
                </StreamProvider>
              )}
            </section>
          ) : (
            <div className="cx-conversation-layout flex min-h-[560px] min-w-0 overflow-hidden rounded-lg border border-border bg-surface shadow-card lg:h-[max(26rem,calc(100dvh-var(--cx-header-height)-9rem))] lg:min-h-0">
              {/* ---------------------------------------------------------------- list */}
              <section className={cn("flex w-full min-w-0 flex-col border-border lg:w-[410px] lg:shrink-0 lg:border-r", selected && "hidden lg:flex", cards && selected && "lg:hidden")} aria-label="Tickets">
                {header}
                {bulkBar}
                {error && <Callout tone="critical" className="m-2">{error}</Callout>}
                <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
                  {mixedCards.length === 0 ? empty : (
                    <>
                      {listToolbar}
                      <ul>
                        {tickets.map((t) => {
                          const p = { t, active: selected?.ticket.id === t.id, checked: checked.has(t.id), onCheck: has("bulk") ? onCheck(t.id) : undefined, href: href({ t: t.id, ticket: null }), full: ticketHref(brand.id, t.id) };
                          return prefs.layout === "chat" ? <ChatItem key={t.id} {...p} /> : <TicketItem key={t.id} {...p} />;
                        })}
                      </ul>
                      {!!listening?.length && (
                        <div className="border-t border-border">
                          <div className="bg-surface-2 px-3 py-1.5 text-[11px] font-semibold tracking-[0.1em] text-text-3 uppercase">Listening · {listening.length} not ticketed</div>
                          <ul className="divide-y divide-border">
                            {listening.map((m) => (
                              <li key={m.key}>
                                <a href={m.url ?? `/cx/listening?brand=${brand.id}&q=${encodeURIComponent(m.author)}`} target={m.url ? "_blank" : undefined} rel="noreferrer noopener" className="flex items-start gap-2 px-3 py-2 hover:bg-surface-2">
                                  <ChannelIcon kind={m.network} className="mt-0.5 h-4 w-4 shrink-0 text-text-3" />
                                  <span className="min-w-0 flex-1">
                                    <span className="flex items-center gap-1.5"><span className="truncate text-[13px] font-medium text-text">{m.author}</span>{m.sentiment && <span className="text-[11px] text-text-3">· {m.sentiment}</span>}</span>
                                    <span className="line-clamp-2 text-[12.5px] text-text-2">{m.body}</span>
                                    <span className="text-[11.5px] text-text-3">{m.profile ?? "Listening"}{m.at ? ` · ${new Date(m.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : ""}</span>
                                  </span>
                                </a>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {pager && <div className="border-t border-border px-3 pb-3">{pager}</div>}
                    </>
                  )}
                </div>
              </section>

              {/* ---------------------------------------------------------------- conversation */}
              <section className={cn("min-h-0 min-w-0 flex-1 flex-col lg:max-xl:overflow-y-auto", selected ? "flex" : "hidden lg:flex")} aria-label="Conversation">
                {selected ? (
                  <Conversation key={selected.ticket.id} {...props} detail={selected} backHref={href({ t: null, ticket: null })} />
                ) : (
                  <EmptyState className="my-auto" icon={<Inbox className="h-5 w-5" />} title="Select a conversation" description="Pick a ticket on the left to read the thread, reply, add notes and update its status." />
                )}
              </section>
            </div>
          )}
        </div>
        {staticPanel && <div data-focus-hide className="sticky top-12 hidden h-auto! max-h-[calc(100dvh-var(--cx-header-height)-40px)] w-[clamp(256px,24vw,330px)] min-w-0 self-start shrink-0 lg:flex">{panelEl(false)}</div>}
      </div>
      <Dialog open={drawer} onClose={() => setDrawer(false)} title="Filter" size="sm" initialFocus="none">
        <div className="h-[min(66dvh,40rem)] min-w-0">{panelEl(true)}</div>
      </Dialog>
      {newOpen && <NewTicket brand={brand.id} onClose={() => setNewOpen(false)} onCreated={(id) => { setNewOpen(false); go({ t: id }); }} />}
      {settingsOpen && <SettingsDialog brand={brand.id} canAdmin={["owner", "admin"].includes(props.role)} settings={props.settings} signature={props.signature} onClose={() => setSettingsOpen(false)} />}
      <ReminderPopup brand={brand.id} />
    </div>
  );
}

// ---------------------------------------------------------------- search with field:value autocomplete

function SearchBox({ queued, initial, fields, onSearch }: { queued: boolean; initial: string; fields: FieldDef[]; onSearch: (q: string) => void }) {
  const [q, setQ] = useState(initial);
  const [focus, setFocus] = useState(false);
  const [idx, setIdx] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const suggRef = useRef<HTMLUListElement>(null);
  useEffect(() => setQ(initial), [initial]);
  const extra = useMemo(() => fields.filter((f) => f.scope === "ticket" && !f.hidden && !f.encrypted).map((f) => ({ key: f.key, label: f.label, options: f.options })), [fields]);
  const sugg = focus ? searchSuggestions(q, extra) : [];
  const pick = (insert: string) => { setQ(applySuggestion(q, insert)); setIdx(0); ref.current?.focus(); };
  useFloating(sugg.length > 0, ref, suggRef, { matchWidth: true, maxHeight: 300 });
  return (
    <form className="relative min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); setFocus(false); onSearch(q.trim()); }}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-text-3" />
      <Input
        ref={ref} value={q} onChange={(e) => { setQ(e.target.value); setIdx(0); }} onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
        onKeyDown={(e) => {
          if (!sugg.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => (i + 1) % sugg.length); }
          if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => (i - 1 + sugg.length) % sugg.length); }
          if (e.key === "Tab") { e.preventDefault(); pick(sugg[idx].insert); }
        }}
        placeholder={queued ? "Search queued tickets" : "Search, or status:wip assignee:me post:<url> #123"} className="h-8 pl-8 text-[13px]" aria-label={queued ? "Search queued tickets" : "Search tickets"} autoComplete="off"
        role="combobox" aria-expanded={sugg.length > 0} aria-controls="cx-search-sugg"
      />
      {sugg.length > 0 && (
        <ul ref={suggRef} popover="manual" style={FLOATING_STYLE} id="cx-search-sugg" role="listbox" className="scroll-thin overflow-y-auto overscroll-contain rounded-md border border-border bg-surface p-1 text-text shadow-card">
          {sugg.map((s, i) => (
            <li key={s.insert} role="option" aria-selected={i === idx}>
              <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(s.insert); }} className={cn("flex w-full items-center justify-between gap-3 rounded px-2 py-1 text-left text-[12.5px]", i === idx ? "bg-surface-3" : "hover:bg-surface-3")}>
                <code className="text-text">{s.label}</code><span className="truncate text-text-3">{s.hint}</span>
              </button>
            </li>
          ))}
          <li className="px-2 pt-1 text-[11px] text-text-3">Tab to complete · Enter to search · prefix “-” to exclude</li>
        </ul>
      )}
    </form>
  );
}

// ---------------------------------------------------------------- list items

type ItemProps = { t: TicketListRow; active: boolean; checked: boolean; /** Absent without the bulk actions feature: no checkbox. */ onCheck?: (v: boolean) => void; href: string; full: string };
function Flags({ t }: { t: TicketListRow }) {
  return (
    <>
      {t.has_attachment && <span title="Has attachments"><Paperclip className="h-3 w-3 text-text-3" /></span>}
      {t.escalated_at && <span title="Escalated"><ArrowUpRight className="h-3 w-3 text-serious-ink" /></span>}
      {t.next_reminder && <span title={`Reminder ${dateTimeLabel(t.next_reminder)}`}><AlarmClock className="h-3 w-3 text-warning-ink" /></span>}
      {(t.parent_id || t.children > 0) && <span title={t.parent_id ? "Child ticket" : `${t.children} child tickets`}><GitBranch className="h-3 w-3 text-text-3" /></span>}
    </>
  );
}
function FullLink({ href }: { href: string }) {
  return <Link href={href} className="shrink-0 self-start rounded p-1 text-text-3 opacity-60 hover:bg-surface-3 hover:text-text hover:opacity-100 group-hover:opacity-100" title="Open One Ticket View" aria-label="Open One Ticket View"><Expand className="h-3.5 w-3.5" /></Link>;
}
function TicketItem({ t, active, checked, onCheck, href, full }: ItemProps) {
  const unanswered = t.last_direction === "in" && !["solved", "closed", "ignored"].includes(t.crm_status);
  return (
    <li data-selected={active || undefined} className={cn("group flex gap-2.5 border-b border-border px-3 py-2.5", active ? "bg-brand-soft" : "hover:bg-surface-2")}>
      {onCheck && <Checkbox checked={checked} onChange={(e) => onCheck(e.target.checked)} className="mt-0.5" aria-label={`Select ticket ${t.number}`} />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <ChannelIcon kind={t.channel_kind} className="text-text-3" />
          <Link href={href} scroll={false} className={cn("min-w-0 flex-1 truncate text-[13px] text-text", unanswered && "font-semibold")}>{t.contact_name || t.contact_email || "Unknown"}</Link>
          <Flags t={t} />
          <Ago href={publicLink({ threadKey: t.external_thread_id, mentionUrl: t.mention_url, postUrl: t.post_url, firstBody: t.first_body })} iso={t.last_at ?? t.updated_at} className="shrink-0 text-[11.5px] text-text-3" />
        </div>
        <Link href={href} scroll={false} className="block">
        <div className={cn("mt-0.5 truncate text-[13px]", unanswered ? "font-medium text-text" : "text-text-2")}>
          <span className="text-text-3">#{t.number}</span> {t.subject}
        </div>
        {t.last_body && <div className="mt-0.5 truncate text-[12px] text-text-3">{t.last_direction === "out" ? "You: " : ""}{toPlainText(t.last_body)}</div>}
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <StatusBadge status={t.crm_status} />
          <PriorityBadge priority={t.priority} />
          {t.severity && <span className="rounded border border-border px-1 text-[11px] text-text-2">{t.severity}</span>}
          {t.assignee_name ? <span className="text-[11.5px] text-text-3">{t.assignee_name}</span> : !["solved", "closed", "ignored"].includes(t.crm_status) && <span className="text-[11.5px] text-warning-ink">Unassigned</span>}
          {t.team && <span className="text-[11.5px] text-text-3">· {t.team}</span>}
          {t.tags.slice(0, 2).map((g, i) => <span key={`${g}-${i}`} className="rounded bg-surface-3 px-1.5 text-[11px] text-text-2">{g}</span>)}
          <span className="ml-auto"><SlaChip ticket={t} /></span>
        </div>
        </Link>
      </div>
      <FullLink href={full} />
    </li>
  );
}
/** Chat View: customer-first rows like a messenger (avatar, last message, unread marker). */
function ChatItem({ t, active, checked, onCheck, href, full }: ItemProps) {
  const unanswered = t.last_direction === "in" && !["solved", "closed", "ignored"].includes(t.crm_status);
  return (
    <li data-selected={active || undefined} className={cn("group flex items-center gap-2 border-b border-border px-3 py-2", active ? "bg-brand-soft" : "hover:bg-surface-2")}>
      {onCheck && <Checkbox checked={checked} onChange={(e) => onCheck(e.target.checked)} aria-label={`Select ticket ${t.number}`} />}
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <Link href={href} scroll={false} className="relative">
          <Avatar name={t.contact_name || t.contact_email || "?"} className="h-9 w-9" />
          <span className="absolute -right-0.5 -bottom-0.5 rounded-full border border-border bg-surface p-0.5"><ChannelIcon kind={t.channel_kind} className="h-3 w-3 text-text-2" /></span>
        </Link>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <Link href={href} scroll={false} className={cn("min-w-0 flex-1 truncate text-[13px] text-text", unanswered && "font-semibold")}>{t.contact_name || t.contact_email || "Unknown"}</Link>
            <Flags t={t} />
            <Ago href={publicLink({ threadKey: t.external_thread_id, mentionUrl: t.mention_url, postUrl: t.post_url, firstBody: t.first_body })} iso={t.last_at ?? t.updated_at} className="shrink-0 text-[11px] text-text-3" />
          </span>
          <Link href={href} scroll={false} className="flex items-center gap-1.5">
            <span className={cn("min-w-0 flex-1 truncate text-[12.5px]", unanswered ? "text-text" : "text-text-3")}>{t.last_direction === "out" ? "You: " : ""}{t.last_body ? toPlainText(t.last_body) : t.subject}</span>
            {unanswered && <span className="h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Awaiting reply" />}
            <span className="shrink-0 text-[11px] text-text-3">{crmLabel(t.crm_status)}</span>
          </Link>
        </span>
      </div>
      <FullLink href={full} />
    </li>
  );
}

// ---------------------------------------------------------------- reminder pop-up

type Due = { id: string; ticket_id: string; number: number; subject: string; note: string; remind_at: string; created_by_name: string };
function ReminderPopup({ brand }: { brand: string }) {
  const [due, setDue] = useState<Due[]>([]);
  // Closing (Esc, backdrop, X) only hides these for now; they stay due until dismissed explicitly.
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const router = useRouter();
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await fetch(`/api/cx/inbox/reminders?brand=${brand}`, { cache: "no-store" });
        if (!r.ok || stop) return;
        const d = (await r.json()) as { reminders: Due[] };
        setDue((prev) => { if (d.reminders.some((x) => !prev.some((p) => p.id === x.id))) playAlert("ticket"); return d.reminders; });
      } catch {}
    };
    tick();
    const iv = setInterval(tick, 30_000);
    return () => { stop = true; clearInterval(iv); };
  }, [brand]);
  const dismiss = async (id: string) => {
    setDue((d) => d.filter((x) => x.id !== id));
    await fetch(`/api/cx/inbox/reminders?brand=${brand}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) }).catch(() => {});
  };
  const shown = due.filter((d) => !hidden.has(d.id));
  if (!shown.length) return null;
  return (
    <Dialog
      open
      onClose={() => setHidden((h) => new Set([...h, ...shown.map((d) => d.id)]))}
      size="sm"
      title={shown.length > 1 ? `${shown.length} reminders` : "Reminder"}
      initialFocus="none"
      footer={shown.length > 1 ? <Button variant="ghost" onClick={() => shown.forEach((d) => dismiss(d.id))}>Dismiss all</Button> : undefined}
    >
      <ul className="space-y-3">
        {shown.map((r) => (
          <li key={r.id} className="rounded-md border border-border p-2.5">
            <div className="flex items-center gap-1.5 text-[12px] text-text-3"><AlarmClock className="h-3.5 w-3.5 text-warning-ink" /><span suppressHydrationWarning>{dateTimeLabel(r.remind_at)}</span> · set by {r.created_by_name}</div>
            <div className="mt-0.5 text-[13px] font-medium text-text">#{r.number} {r.subject}</div>
            {r.note && <p className="mt-0.5 text-[13px] text-text-2">{r.note}</p>}
            <div className="mt-2 flex justify-end gap-2">
              <Button size="sm" onClick={() => dismiss(r.id)}>Dismiss</Button>
              <Button size="sm" variant="primary" onClick={() => { dismiss(r.id); router.push(`/cx/inbox?brand=${brand}&view=all&t=${r.ticket_id}`); }}>Open ticket</Button>
            </div>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

// ---------------------------------------------------------------- small controls

function FilterSelect({ label, value, onChange, options }: { label: string; value?: string; onChange: (v: string | null) => void; options: [string, string][] }) {
  return (
    <Select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} className={cn("h-7 w-auto max-w-full min-w-0 py-0 text-[12px]", value && "border-link text-link")} aria-label={label}>
      <option value="">{label}</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </Select>
  );
}
function BulkSelect({ label, onPick, options }: { label: string; onPick: (v: string) => void; options: [string, string][] }) {
  return (
    <Select value="" onChange={(e) => e.target.value && onPick(e.target.value)} className="h-7 w-auto py-0 text-[12px]" aria-label={`Set ${label.toLowerCase()}`}>
      <option value="">{label}…</option>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </Select>
  );
}
function BulkTag({ onAdd }: { onAdd: (t: string) => void }) {
  const [v, setV] = useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) { onAdd(v.trim()); setV(""); } }}>
      <Input value={v} onChange={(e) => setV(e.target.value)} placeholder="+ tag" className="h-7 w-24 text-[12px]" aria-label="Add tag" />
    </form>
  );
}

function NewTicket({ brand, onClose, onCreated }: { brand: string; onClose: () => void; onCreated: (id: string) => void }) {
  const empty = { name: "", email: "", phone: "", subject: "", body: "", channel: "phone" };
  const [f, setF] = useState(empty);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await newTicketAction(brand, f);
    setBusy(false);
    if (r.ok) onCreated(r.data.id); else setError(r.error);
  };
  return (
    <Dialog open onClose={onClose} size="lg" title="New ticket" description="Log a conversation that happened outside connected channels (phone, walk-in, etc.)."
      error={error}
      onSubmit={create}
      footerStart={<Button variant="ghost" disabled={busy} onClick={() => { setF(empty); setError(null); }}>Reset</Button>}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={busy}>Create ticket</Button></>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Customer name" htmlFor="nt-n"><Input id="nt-n" autoFocus value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Email" htmlFor="nt-e"><Input id="nt-e" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
          <Field label="Phone" htmlFor="nt-p"><Input id="nt-p" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
          <Field label="Subject" htmlFor="nt-s"><Input id="nt-s" value={f.subject} onChange={(e) => set("subject", e.target.value)} /></Field>
          <Field label="Source" htmlFor="nt-c">
            <Select id="nt-c" value={f.channel} onChange={(e) => set("channel", e.target.value)}>
              <option value="phone">Phone</option><option value="email">Email</option><option value="other">Other</option>
            </Select>
          </Field>
        </div>
        <Field label="What the customer said" htmlFor="nt-b"><Textarea id="nt-b" rows={5} value={f.body} onChange={(e) => set("body", e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
