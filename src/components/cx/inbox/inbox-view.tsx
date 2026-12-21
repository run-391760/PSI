import Link from "next/link";
import { Callout } from "@/components/ui/feedback";
import { ASSIGNMENT_TYPES } from "@/lib/cx/admin/pure/queue";
import { listStatuses, requeueFromNonAgents } from "@/lib/cx/admin/queue";
import { can, replyRightsFor } from "@/lib/cx/admin/roles";
import { queuedTickets, unqueuedCount } from "@/lib/cx/ops/queued";
import { waitLabel } from "@/lib/cx/ops/model";
import { listeningCards } from "@/lib/cx/inbox/streams";
import { BrandSwitcher } from "@/components/cx/brand-switcher";
import { InboxClient } from "@/components/cx/inbox/inbox-client";
import { NoBrand } from "@/components/cx/inbox/ui";
import { Page, PageHeader } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { redirect } from "next/navigation";
import { currentSessionKey, requirePageUser } from "@/lib/auth";
import { filterQueryOf } from "@/lib/cx/inbox/filter-query";
import { forgetFilters, recallFilters, rememberFilters } from "@/lib/cx/inbox/saved-filters";
import { aiConfigured } from "@/lib/cx/ai";
import { cxContext } from "@/lib/cx/context";
import { getFieldDefs } from "@/lib/cx/admin/fields";
import { query } from "@/lib/db";
import { listQuickActions } from "@/lib/cx/admin/quick-actions";
import { ticketSignals } from "@/lib/cx/insights/signals";
import { getInboxSettings } from "@/lib/cx/inbox/settings";
import { maintainInboxAfterRender } from "@/lib/cx/inbox/page-maintenance";
import { inboxRevision } from "@/lib/cx/inbox/revision";
import { SETTABLE_STATUSES } from "@/lib/cx/inbox/model";
import { listCanned, listSeverities, listTeams, listTickets, getTicket, inboxStats, panelCounts, peopleStats, queueAgentIds, slaPolicyCount, viewCounts, VIEWS, type View } from "@/lib/cx/inbox/store";
import { emailChannel, emailSuggestions, getSignature } from "@/lib/cx/inbox/workspace";
import { listChannels } from "@/lib/cx/inbox/channels";
import { ticketBookmarks } from "@/lib/cx/ops/bookmarks";
import { listGroups } from "@/lib/cx/ops/groups";
import { streamPageData } from "@/lib/cx/inbox/page-data";
import { streamDateRange } from "@/lib/cx/inbox/stream";
import { listTasks } from "@/lib/cx/ops/tasks";

/**
 * The Conversations inbox (All conversations), also used by Waiting queue (`queue`): the same list, filters, select
 * all and bulk actions, fixed to the Queued view, oldest first, with the queue's controls (Pick next, Run queue…).
 */
export async function InboxView({ sp, queue = false }: { sp: Record<string, string | string[] | undefined>; queue?: boolean }) {
  const user = await requirePageUser();
  const { brand, switcher } = await cxContext(user.id, sp);
  const title = queue ? "Queued tickets" : "Conversations";
  const crumbs = queue ? [{ label: "CX" }, { label: "Conversations" }, { label: "Queued tickets" }] : [{ label: "CX" }, { label: "Conversations" }];
  if (!brand) return <NoBrand title={title} breadcrumbs={crumbs} redirect={queue ? "/cx/inbox/queued" : "/cx/inbox"} />;
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  // Filters stay as they were set for this sign-in and day: a bare link (sidebar, back from a ticket, breadcrumb)
  // brings them back; "Clear all filters" (?reset=1) goes back to the defaults.
  const path = queue ? "/cx/inbox/queued" : "/cx/inbox";
  const page = queue ? "queue" as const : "all" as const;
  const session = await currentSessionKey();
  const keep = new URLSearchParams({ brand: brand.id, ...(s("t") ? { t: s("t")! } : {}), ...(s("act") ? { act: s("act")! } : {}) });
  if (session && s("reset") === "1") {
    await forgetFilters(user.id, brand.id, page).catch((e) => console.error("[saved filters]", e));
    redirect(`${path}?${keep}`);
  }
  const own = filterQueryOf(sp, page);
  if (session && own) await rememberFilters(user.id, brand.id, page, session, own).catch((e) => console.error("[saved filters]", e));
  else if (session) {
    const saved = await recallFilters(user.id, brand.id, page, session).catch((e) => { console.error("[saved filters]", e); return null; });
    if (saved) redirect(`${path}?${keep}&${saved}`);
  }
  const view = (queue ? "queued" : VIEWS.some((v) => v.id === s("view")) ? s("view") : "open") as View;
  const from = s("from");
  const to = s("to");
  const dates = streamDateRange(queue && !from && !to ? "all" : from, to);
  const filters = {
    view, q: s("q"), channel: s("channel"), priority: s("priority"), status: s("status"), tag: s("tag"), team: s("team"), sentiment: s("sentiment"), reviewed: s("reviewed") === "1" ? "1" : undefined,
    ...dates, profile: s("profile"), topic: s("topic"), escalated: s("escalated"), email: s("email"), severity: s("severity"), assignee: s("assignee"),
    // Konnect default: Date - Latest First.
    sort: s("sort") ?? (queue ? "oldest" : "latest"),
    // Legacy profile-group links (?group=<id>) still work; the Topic / Profile picker writes ?scope=.
    group: s("group"), media: s("media"), post: s("post"), scope: s("scope"), lang: s("lang"), attach: s("attach"), cls: s("cls"),
  };
  // Type: everything (the All view's default: tickets, non-actionable tickets and listening mentions), actionable
  // tickets only (other views' default), non-actionable (ignored / spam) tickets, or listening mentions only.
  const TYPES = ["all", "actionable", "nonactionable", "listening"] as const;
  // Type is multi-select (?type=actionable,listening); "all" = every type (older links).
  const picked = (s("type") ?? "").split(",").filter((x) => (TYPES as readonly string[]).includes(x));
  const types = new Set(picked.length ? picked : [view === "all" ? "all" : "actionable"]);
  if (types.has("all")) ["actionable", "nonactionable", "listening"].forEach((x) => types.add(x));
  const includeListening = types.has("listening");
  const anyTickets = types.has("actionable") || types.has("nonactionable");
  const ticketKind = types.has("actionable") && types.has("nonactionable") ? undefined : types.has("actionable") ? "actionable" as const : types.has("nonactionable") ? "nonactionable" as const : undefined;
  const type = !anyTickets ? "listening" : includeListening ? "all" : ticketKind ?? "tickets";
  // Queued tickets show each person their own queue (handed to them, or still waiting); supervisors and admins can
  // switch to everyone's (?who=all), or pick an assignee in the filters.
  const canManageQueue = queue ? await can(brand.id, user.id, "manage_queue").catch(() => false) : false;
  // Only agents receive queued tickets. The Super Admin, Admins and Supervisors have none of their own (their "My
  // queue" is empty, with a link) and open the team's queue on request (?who=all).
  const isAgent = brand.role === "agent";
  const who: "mine" | "all" = !queue ? "mine" : canManageQueue && (s("who") === "all" || !!s("assignee")) ? "all" : "mine";
  if (queue) await requeueFromNonAgents(brand.id, {}).catch(() => 0);
  const [revision, defs] = await Promise.all([
    inboxRevision(brand.id, includeListening).catch(() => null),
    getFieldDefs(brand.id).catch(() => []),
  ]);
  const fieldDefs = defs.filter((d) => d.scope === "ticket");
  const fieldKeys = fieldDefs.map((d) => d.key);
  // Statistics: All conversations shows the brand's overall numbers. Queued tickets shows the person's own; on the
  // team's queue, the agents' together or the ones picked under "assignee".
  const pickedPeople = who === "all" ? (filters.assignee ?? "").split(",").filter((x) => x && x !== "none") : [];
  const statsScope = !queue ? "overall" as const : who === "mine" ? "mine" as const : pickedPeople.length ? "people" as const : "team" as const;
  const agentIds = queue && who === "all" ? await queueAgentIds(brand.id) : [];
  const statsPeople = statsScope === "mine" ? [user.id] : statsScope === "people" ? pickedPeople : agentIds;
  const listFilters = { ...filters, group: filters.group === "all" ? undefined : filters.group, actionable: ticketKind, queueFor: queue && who === "mine" && isAgent ? user.id : undefined, ...(queue && who === "mine" && !isAgent ? { assignee: user.id } : {}) };
  const ticketId = s("t") ?? s("ticket");
  const detail = ticketId ? getTicket(brand.id, ticketId).then(async (selected) => {
    if (!selected) return null;
    const id = selected.ticket.id;
    const [signals, tasks, bookmarks] = await Promise.all([
      ticketSignals(brand.id, id).catch(() => null),
      listTasks(brand.id, user.id, { ticketId: id }),
      ticketBookmarks(user.id, id),
    ]);
    return { selected, signals, ops: { tasks, bookmarks } };
  }) : null;
  const [tickets, counts, stats, teams, canned, policies, settings, signature, usedSeverities, suggestions, mailCh,
    topics, listening, channels, groups, panel, quickActionRows, sd, qd, ticket] = await Promise.all([
    !anyTickets ? [] : listTickets(brand.id, user.id, listFilters, 300, { fieldKeys }),
    viewCounts(brand.id, user.id, listFilters),
    queue ? peopleStats(brand.id, statsPeople) : inboxStats(brand.id),
    listTeams(brand.id),
    listCanned(brand.id),
    slaPolicyCount(brand.id),
    getInboxSettings(brand.id),
    getSignature(brand.id, user.id),
    listSeverities(brand.id),
    emailSuggestions(brand.id),
    emailChannel(brand.id),
    query<{ id: string; name: string }>("SELECT id,name FROM cx_topics WHERE project_id=$1 ORDER BY name", [brand.id]),
    includeListening ? listeningCards(brand.id, { from: filters.from ?? null, to: filters.to ?? null, fromTime: filters.fromTime ?? null, toTime: filters.toTime ?? null, q: filters.q ?? null, sentiment: filters.sentiment ?? null, topic: filters.topic ?? null }).catch(() => []) : [],
    listChannels(brand.id),
    listGroups(brand.id).catch(() => []),
    panelCounts(brand.id, user.id, listFilters, { fieldKeys }),
    listQuickActions(brand.id).catch(() => []),
    streamPageData(brand, user),
    queue ? queueData(brand.id, user.id, brand.role, who) : null,
    detail,
  ]);
  const replyRights = await replyRightsFor(brand.id, user.id).catch(() => ({ own: false, any: false }));
  maintainInboxAfterRender(brand, user.id, channels.some((c) => c.kind === "email" && c.status !== "paused"));
  // Severity options: the admin-defined "severity" field (Settings → Fields) when present, else a standard scale.
  const sevDef = defs.find((d) => d.key.toLowerCase() === "severity" && d.options.length);
  const severities = [...new Set([...(sevDef?.options ?? ["Low", "Medium", "High", "Critical"]), ...usedSeverities])];
  const quickActions = quickActionRows.map((q) => ({ id: q.id, name: q.name, description: q.description }));
  return (
    <Page wide>
      <PageHeader
        title={title}
        subject={brand.name}
        breadcrumbs={crumbs}
        meta={
          qd ? qd.meta : (
          <>
            <Badge tone="info">{channels.filter((c) => c.status !== "paused").length} channels</Badge>
            <Badge>{policies ? `SLA policies for ${policies} of 4 priorities (others: 1h / 24h)` : "Default SLA: 1h first response · 24h resolution"}</Badge>
          </>
          )
        }
        actions={<BrandSwitcher brands={switcher} current={brand.id} />}
      />
      {queue && !isAgent && who === "mine" && (
        <Callout tone="info" className="mb-4" title="Queued tickets go to agents only">
          You don't receive tickets from the queue, so none are queued to you. {canManageQueue && <Link href={`/cx/inbox/queued?brand=${brand.id}&who=all`} className="text-link hover:underline">View the team queue →</Link>}
        </Callout>
      )}
      {qd && !qd.enabled && (
        <Callout tone="warning" className="mb-4" title="Automatic assignment is off">
          Tickets only enter this queue while the queue is on. {qd.controls.canManage ? <Link href={`/cx/settings/queue?brand=${brand.id}`} className="text-link hover:underline">Turn it on in Settings → Queue &amp; assignment →</Link> : "Ask a brand admin to turn it on."}
        </Callout>
      )}
      <InboxClient
        brand={{ id: brand.id, name: brand.name }}
        me={{ id: user.id, name: user.name || user.email }}
        filters={filters}
        tickets={tickets}
        counts={counts}
        stats={stats}
        statsFor={{ scope: statsScope, people: statsPeople, agents: agentIds }}
        agents={sd.ctx.agents}
        teams={teams}
        tags={sd.options.tags}
        canned={canned}
        channels={channels.map((c) => ({ id: c.id, kind: c.kind, name: c.name }))}
        selected={ticket?.selected ?? null}
        ai={aiConfigured()}
        role={brand.role}
        topics={topics}
        severities={severities}
        prefs={sd.prefs}
        settings={settings}
        signature={signature}
        hasSignature={signature.enabled && (!!signature.body.trim() || !!signature.imageFileId)}
        hasEmail={!!mailCh}
        emailSuggestions={suggestions}
        fieldDefs={fieldDefs.filter((d) => !d.hidden)}
        tree={sd.classificationTree}
        signals={ticket?.signals ?? null}
        quickActions={quickActions}
        replyRights={replyRights}
        groups={groups.map((g) => ({ id: g.id, name: g.name }))}
        panel={panel}
        ops={ticket?.ops ?? null}
        act={s("act") ?? null}
        scopeOptions={sd.scope}
        agentStates={sd.ctx.agentStates}
        listening={listening}
        type={type}
        revision={revision}
        queue={qd ? { controls: qd.controls, positions: qd.positions } : undefined}
        more={{ types: [["actionable", "Actionable tickets"], ["nonactionable", "Non-actionable (ignored / spam)"], ["listening", "Listening mentions"]], sentiment: true, status: SETTABLE_STATUSES.map((x) => [x.id, x.label] as [string, string]), assignees: sd.options.assignees, priority: true, tags: sd.options.tags, languages: sd.options.languages, attach: true, classifications: sd.options.classifications }}
      />
    </Page>
  );
}

/** Queue header badges and the controls row (status, Pick next, Run queue, Queue unqueued). */
async function queueData(brandId: string, userId: string, role: string, who: "mine" | "all" = "mine") {
  const [q, statuses, unqueued, manage] = await Promise.all([queuedTickets(brandId), listStatuses(brandId), unqueuedCount(brandId), can(brandId, userId, "manage_queue").catch(() => false)]);
  const waiting = q.rows.filter((r) => !r.assignee_id);
  const now = Date.now();
  const oldest = waiting.length ? Math.max(0, ...waiting.map((r) => now - Date.parse(r.queued_at))) : null;
  const meAgent = q.agents.find((a) => a.id === userId);
  const next = [...waiting].sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9))[0];
  const type = ASSIGNMENT_TYPES.find((t) => t.value === q.settings.assignmentType);
  return {
    enabled: q.settings.enabled,
    positions: Object.fromEntries(q.rows.map((row) => [row.id, row.position])),
    meta: (
      <>
        <Badge tone={!q.settings.enabled ? "neutral" : q.settings.paused ? "warning" : "good"}>{!q.settings.enabled ? "Queue off" : q.settings.paused ? "Queue paused" : "Queue on"}</Badge>
        {type && <Badge>{type.label}</Badge>}
        <Badge tone="info">{waiting.length} waiting · {q.rows.length - waiting.length} assigned</Badge>
        <Badge>{q.agents.length} {q.agents.length === 1 ? "agent" : "agents"} in rotation</Badge>
        {oldest != null && <Badge tone={oldest > 3_600_000 ? "warning" : "neutral"}>Longest wait {waitLabel(oldest)}</Badge>}
      </>
    ),
    controls: {
      brand: brandId, me: { status: meAgent ? (meAgent.statusId ?? meAgent.status) : null, inQueue: !!meAgent, paused: !!meAgent?.paused, pausedByAdmin: !!meAgent?.paused && !!meAgent.pausedBy && meAgent.pausedBy !== userId }, statuses: statuses.map((x) => ({ id: x.id, name: x.name })),
      nextId: next?.id ?? null, canManage: manage, readOnly: role === "viewer", enabled: q.settings.enabled, queuePaused: q.settings.paused, unqueued, who,
    },
  };
}
