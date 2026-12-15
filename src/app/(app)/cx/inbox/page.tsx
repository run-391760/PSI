import type { Metadata } from "next";
import { listeningCards } from "@/lib/cx/inbox/streams";
import { BrandSwitcher } from "@/components/cx/brand-switcher";
import { InboxClient } from "@/components/cx/inbox/inbox-client";
import { NoBrand } from "@/components/cx/inbox/ui";
import { Page, PageHeader } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { requirePageUser } from "@/lib/auth";
import { aiConfigured } from "@/lib/cx/ai";
import { cxContext } from "@/lib/cx/context";
import { ensureCrisisSchedules } from "@/lib/cx/listening/crisis";
import { getClassificationTree, getFieldDefs } from "@/lib/cx/admin/fields";
import { query } from "@/lib/db";
import { listQuickActions } from "@/lib/cx/admin/quick-actions";
import { ticketSignals } from "@/lib/cx/insights/signals";
import { getInboxSettings, getPrefs } from "@/lib/cx/inbox/settings";
import { SETTABLE_STATUSES } from "@/lib/cx/inbox/model";
import { listCanned, listAgents, listSeverities, listTags, listTeams, listTickets, getTicket, inboxStats, panelCounts, slaPolicyCount, viewCounts, VIEWS, type View } from "@/lib/cx/inbox/store";
import { emailChannel, emailSuggestions, fireDueReminders, getSignature } from "@/lib/cx/inbox/workspace";
import { listChannels } from "@/lib/cx/inbox/channels";
import { ensureInboxJobs } from "@/lib/cx/inbox/jobs";
import { ticketBookmarks } from "@/lib/cx/ops/bookmarks";
import { listGroups } from "@/lib/cx/ops/groups";
import { streamPageData } from "@/lib/cx/inbox/page-data";
import { streamDateRange } from "@/lib/cx/inbox/stream";
import { ensureOpsJobs } from "@/lib/cx/ops/jobs";
import { syncPostKeys } from "@/lib/cx/ops/media";
import { fireDueTasks, listTasks } from "@/lib/cx/ops/tasks";

export const metadata: Metadata = { title: "Conversations" };

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const { brand, switcher } = await cxContext(user.id, sp);
  const crumbs = [{ label: "CX" }, { label: "Conversations" }];
  if (!brand) return <NoBrand title="Conversations" breadcrumbs={crumbs} redirect="/cx/inbox" />;
  // Hourly listening fetch, crisis detection and AI sentiment re-score (created once; paused ones stay paused).
  if (brand.role !== "viewer") await ensureCrisisSchedules(brand.id).catch(() => {});
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const view = (VIEWS.some((v) => v.id === s("view")) ? s("view") : "open") as View;
  const filters = {
    view, q: s("q"), channel: s("channel"), priority: s("priority"), status: s("status"), tag: s("tag"), team: s("team"), sentiment: s("sentiment"), reviewed: s("reviewed") === "1" ? "1" : undefined,
    ...streamDateRange(s("from"), s("to")), profile: s("profile"), topic: s("topic"), escalated: s("escalated"), email: s("email"), severity: s("severity"), assignee: s("assignee"),
    // Konnect default: Date - Latest First.
    sort: s("sort") ?? "latest",
    // Legacy profile-group links (?group=<id>) still work; the Topic / Profile picker writes ?scope=.
    group: s("group"), media: s("media"), post: s("post"), scope: s("scope"), lang: s("lang"), attach: s("attach"), cls: s("cls"),
  };
  // Type: everything (the All view's default: tickets, non-actionable tickets and listening mentions), actionable
  // tickets only (other views' default), non-actionable (ignored / spam) tickets, or listening mentions only.
  const TYPES = ["all", "actionable", "nonactionable", "listening"] as const;
  const type = (TYPES as readonly string[]).includes(s("type") ?? "") ? (s("type") as (typeof TYPES)[number]) : view === "all" ? "all" : "actionable";
  const channels = await listChannels(brand.id);
  await ensureInboxJobs(brand.id, user.id, channels.some((c) => c.kind === "email" && c.status !== "paused")).catch(() => {});
  await fireDueReminders(brand.id).catch(() => 0);
  await Promise.all([syncPostKeys(brand.id).catch(() => 0), fireDueTasks(brand.id).catch(() => 0), ensureOpsJobs(brand.id).catch(() => {}),
    // LinkedIn messages saved before their text was parsed (cheap when none are left).
    import("@/lib/cx/inbox/linkedin-people").then((p) => p.fixLinkedInBacklog(brand.id, 100)).catch(() => 0)]);
  const [defs, tree] = await Promise.all([getFieldDefs(brand.id).catch(() => []), getClassificationTree(brand.id).catch(() => [])]);
  const fieldDefs = defs.filter((d) => d.scope === "ticket");
  const listFilters = { ...filters, group: filters.group === "all" ? undefined : filters.group, actionable: type === "actionable" || type === "nonactionable" ? type : undefined };
  const listening = type === "all" || type === "listening"
    ? await listeningCards(brand.id, { from: filters.from ?? null, to: filters.to ?? null, q: filters.q ?? null, sentiment: filters.sentiment ?? null, topic: filters.topic ?? null }).catch(() => [])
    : [];
  const [tickets, counts, stats, agents, teams, tags, canned, policies, prefs, settings, signature, usedSeverities, suggestions, mailCh, topics] = await Promise.all([
    type === "listening" ? Promise.resolve([]) : listTickets(brand.id, user.id, listFilters, 300, { fieldKeys: fieldDefs.map((d) => d.key) }),
    viewCounts(brand.id, user.id, listFilters),
    inboxStats(brand.id),
    listAgents(brand.id),
    listTeams(brand.id),
    listTags(brand.id),
    listCanned(brand.id),
    slaPolicyCount(brand.id),
    getPrefs(user.id),
    getInboxSettings(brand.id),
    getSignature(brand.id, user.id),
    listSeverities(brand.id),
    emailSuggestions(brand.id),
    emailChannel(brand.id),
    query<{ id: string; name: string }>("SELECT id,name FROM cx_topics WHERE project_id=$1 ORDER BY name", [brand.id]),
  ]);
  // Severity options: the admin-defined "severity" field (Settings → Fields) when present, else a standard scale.
  const sevDef = defs.find((d) => d.key.toLowerCase() === "severity" && d.options.length);
  const severities = [...new Set([...(sevDef?.options ?? ["Low", "Medium", "High", "Critical"]), ...usedSeverities])];
  const ticketId = s("t") ?? s("ticket"); // ?ticket= is the deep link used by Listening
  const selected = ticketId ? await getTicket(brand.id, ticketId) : null;
  const signals = selected ? await ticketSignals(brand.id, selected.ticket.id).catch(() => null) : null;
  const [groups, panel, ops] = await Promise.all([
    listGroups(brand.id).catch(() => []),
    panelCounts(brand.id, user.id, listFilters, { fieldKeys: fieldDefs.map((d) => d.key) }),
    selected ? Promise.all([listTasks(brand.id, user.id, { ticketId: selected.ticket.id }), ticketBookmarks(user.id, selected.ticket.id)]).then(([tasks, bookmarks]) => ({ tasks, bookmarks })) : Promise.resolve(null),
  ]);
  const quickActions = (await listQuickActions(brand.id).catch(() => [])).map((q) => ({ id: q.id, name: q.name, description: q.description }));
  const sd = await streamPageData(brand, user);
  return (
    <Page wide>
      <PageHeader
        title="Conversations"
        subject={brand.name}
        breadcrumbs={crumbs}
        meta={
          <>
            <Badge tone="info">{channels.filter((c) => c.status !== "paused").length} channels</Badge>
            <Badge>{policies ? `SLA policies for ${policies} of 4 priorities (others: 1h / 24h)` : "Default SLA: 1h first response · 24h resolution"}</Badge>
          </>
        }
        actions={<BrandSwitcher brands={switcher} current={brand.id} />}
      />
      <InboxClient
        brand={{ id: brand.id, name: brand.name }}
        me={{ id: user.id, name: user.name || user.email }}
        filters={filters}
        tickets={tickets}
        counts={counts}
        stats={stats}
        agents={agents}
        teams={teams}
        tags={tags}
        canned={canned}
        channels={channels.map((c) => ({ id: c.id, kind: c.kind, name: c.name }))}
        selected={selected}
        ai={aiConfigured()}
        role={brand.role}
        topics={topics}
        severities={severities}
        prefs={prefs}
        settings={settings}
        signature={signature}
        hasSignature={signature.enabled && (!!signature.body.trim() || !!signature.imageFileId)}
        hasEmail={!!mailCh}
        emailSuggestions={suggestions}
        fieldDefs={fieldDefs.filter((d) => !d.hidden)}
        tree={tree}
        signals={signals}
        quickActions={quickActions}
        groups={groups.map((g) => ({ id: g.id, name: g.name }))}
        panel={panel}
        ops={ops}
        act={s("act") ?? null}
        scopeOptions={sd.scope}
        agentStates={sd.ctx.agentStates}
        listening={listening}
        type={type}
        more={{ types: [["all", "All (tickets + listening)"], ["actionable", "Actionable tickets"], ["nonactionable", "Non-actionable (ignored / spam)"], ["listening", "Listening mentions"]], sentiment: true, status: SETTABLE_STATUSES.map((x) => [x.id, x.label] as [string, string]), assignees: sd.options.assignees, priority: true, tags: sd.options.tags, languages: sd.options.languages, attach: true, classifications: sd.options.classifications }}
      />
    </Page>
  );
}
