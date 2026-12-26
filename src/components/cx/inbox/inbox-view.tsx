import Link from "next/link";
import { Callout } from "@/components/ui/feedback";
import { ASSIGNMENT_TYPES } from "@/lib/cx/admin/pure/queue";
import { listStatuses, requeueFromNonAgents } from "@/lib/cx/admin/queue";
import { can, permissionsFor, replyRightsFor } from "@/lib/cx/admin/roles";
import { queuedTickets, unqueuedCount } from "@/lib/cx/ops/queued";
import { waitLabel } from "@/lib/cx/ops/model";
import { dateTimeLabel } from "@/lib/format";
import { listeningCards } from "@/lib/cx/inbox/streams";
import { listeningAllowed } from "@/lib/cx/inbox/listening-filters";
import { oversightOf, statsSelection } from "@/lib/cx/admin/oversight";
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
import { NO_REPLY_RIGHTS, SETTABLE_STATUSES } from "@/lib/cx/inbox/model";
import { countTickets, listCanned, listSeverities, listTeams, listTickets, getTicket, inboxStats, panelCounts, peopleStats, queueAgentIds, slaPolicyCount, viewCounts } from "@/lib/cx/inbox/store";
import { emailChannel, emailSuggestions, getSignature } from "@/lib/cx/inbox/workspace";
import { listChannels } from "@/lib/cx/inbox/channels";
import { ticketBookmarks } from "@/lib/cx/ops/bookmarks";
import { listGroups } from "@/lib/cx/ops/groups";
import { streamPageData } from "@/lib/cx/inbox/page-data";
import { inboxListParams, PAGE_SIZE, queueWho, scopedListFilters, withoutFilters } from "@/lib/cx/inbox/list-filters";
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
  const access = await permissionsFor(brand.id, user.id).catch(() => ({ perms: [] as string[] }));
  // Without the filters feature the list ignores filter and search parameters (they are hidden too).
  const raw = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const canFilter = access.perms.includes("filters");
  const s = canFilter ? raw : (k: string) => (["t", "ticket", "act", "reset"].includes(k) ? raw(k) : withoutFilters(raw)(k));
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
  if (session && own && canFilter) await rememberFilters(user.id, brand.id, page, session, own).catch((e) => console.error("[saved filters]", e));
  else if (session && canFilter) {
    const saved = await recallFilters(user.id, brand.id, page, session).catch((e) => { console.error("[saved filters]", e); return null; });
    if (saved) redirect(`${path}?${keep}&${saved}`);
  }
  const listParams = inboxListParams(s, queue);
  const { filters, includeListening, anyTickets, type } = listParams;
  // Queued tickets show each person their own queue (handed to them, or still waiting); supervisors and admins can
  // switch to everyone's (?who=all), or pick an assignee in the filters.
  const canManageQueue = queue ? await can(brand.id, user.id, "manage_queue").catch(() => false) : false;
  // Only agents receive queued tickets. The Super Admin, Admins and Supervisors have none of their own (their "My
  // queue" is empty, with a link) and open the team's queue on request (?who=all).
  const isAgent = brand.role === "agent";
  const who = queueWho(s, queue, canManageQueue);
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
  // Whose work this person may see (admin/oversight): the whole brand for managers, otherwise themselves plus the
  // members of any user group they lead. On All conversations a lead can switch the statistics to their group, or
  // to one of its members, with ?stats=.
  const oversight = await oversightOf(brand.id, user.id, brand.role).catch(() => ({ all: false, ids: [user.id], groups: [] }));
  const pick = queue ? { kind: "overall" as const } : statsSelection(oversight, s("stats"));
  const statsScope = queue
    ? (who === "mine" ? "mine" as const : pickedPeople.length ? "people" as const : "team" as const)
    : pick.kind === "overall" ? "overall" as const : "people" as const;
  const agentIds = queue && who === "all" ? await queueAgentIds(brand.id) : [];
  const statsPeople = queue
    ? (statsScope === "mine" ? [user.id] : statsScope === "people" ? pickedPeople : agentIds)
    : pick.kind === "group" ? pick.group.memberIds : pick.kind === "person" ? [pick.id] : [];
  const listFilters = scopedListFilters(listParams, { queue, who, isAgent, userId: user.id });
  // Listening mentions share this list with the tickets, so a filter only a ticket can answer (status, assignee,
  // priority…) must keep them out rather than let them through unfiltered beside it.
  const listeningGate = listeningAllowed(listFilters, { viewChosen: !!s("view") });
  const showListening = includeListening && listeningGate.show;
  // Pages of 300 (BUG-004, TQ-018). The list used to stop at 300 with no total and no way forward, so on a brand with
  // 3,360 open tickets nine in ten were simply unreachable and every count read "300".
  const perPage = PAGE_SIZE;
  const pageNo = Math.max(1, Math.min(1000, Math.floor(Number(s("p")) || 1)));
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
  const [tickets, matching, counts, stats, teams, canned, policies, settings, signature, usedSeverities, suggestions, mailCh,
    topics, listening, channels, groups, panel, quickActionRows, sd, qd, ticket] = await Promise.all([
    !anyTickets ? [] : listTickets(brand.id, user.id, listFilters, perPage, { fieldKeys, offset: (pageNo - 1) * perPage }),
    !anyTickets ? { total: 0, exact: true } : countTickets(brand.id, user.id, listFilters, { fieldKeys }).catch(() => ({ total: 0, exact: false })),
    viewCounts(brand.id, user.id, listFilters),
    queue || statsPeople.length ? peopleStats(brand.id, statsPeople) : inboxStats(brand.id),
    listTeams(brand.id),
    listCanned(brand.id),
    slaPolicyCount(brand.id),
    getInboxSettings(brand.id),
    getSignature(brand.id, user.id),
    listSeverities(brand.id),
    emailSuggestions(brand.id),
    emailChannel(brand.id),
    query<{ id: string; name: string }>("SELECT id,name FROM cx_topics WHERE project_id=$1 ORDER BY name", [brand.id]),
    showListening ? listeningCards(brand.id, {
      from: filters.from ?? null, to: filters.to ?? null, fromTime: filters.fromTime ?? null, toTime: filters.toTime ?? null,
      q: filters.q ?? null, sentiment: filters.sentiment ?? null, topic: filters.topic ?? null,
      media: filters.media ?? null, scope: filters.scope ?? null, lang: filters.lang ?? null, channel: filters.channel ?? null,
    }).catch(() => []) : [],
    listChannels(brand.id),
    listGroups(brand.id).catch(() => []),
    panelCounts(brand.id, user.id, listFilters, { fieldKeys }),
    listQuickActions(brand.id).catch(() => []),
    streamPageData(brand, user),
    queue ? queueData(brand.id, user.id, brand.role, who) : null,
    detail,
  ]);
  const replyRights = await replyRightsFor(brand.id, user.id).catch(() => NO_REPLY_RIGHTS);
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
      {/* A paused queue looks exactly like a working one until you read the badge, and 408 tickets waited behind it
          for days with nobody told (TQ-003). Say it in full, with who paused it and since when. */}
      {qd && qd.enabled && qd.paused && (
        <Callout tone="warning" className="mb-4" title={`Assignment is paused — ${qd.waiting} ${qd.waiting === 1 ? "ticket is" : "tickets are"} waiting`}>
          Nothing is being handed to agents{qd.pausedBy ? ` since ${qd.pausedBy} paused the queue` : ""}{qd.pausedAt ? ` on ${dateTimeLabel(qd.pausedAt)}` : ""}. Tickets keep lining up in order and agents can still pick them up by hand.{" "}
          {qd.controls.canManage ? <Link href={`/cx/settings/queue?brand=${brand.id}`} className="text-link hover:underline">Resume it in Settings → Queue &amp; assignment →</Link> : "Ask a brand admin to resume it."}
        </Callout>
      )}
      <InboxClient
        brand={{ id: brand.id, name: brand.name }}
        me={{ id: user.id, name: user.name || user.email }}
        filters={filters}
        tickets={tickets}
        paging={{ page: pageNo, perPage, total: Math.max(matching.total, tickets.length + (pageNo - 1) * perPage), exact: matching.exact }}
        counts={counts}
        stats={stats}
        oversightIds={oversight.all ? null : oversight.ids}
        statsFor={{
          scope: statsScope, people: statsPeople, agents: agentIds,
          ...(queue ? {} : { groups: oversight.groups, selected: pick.kind === "overall" ? "" : pick.kind === "group" ? pick.group.id : pick.id }),
        }}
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
        perms={access.perms}
        groups={groups.map((g) => ({ id: g.id, name: g.name }))}
        panel={panel}
        ops={ticket?.ops ?? null}
        act={s("act") ?? null}
        scopeOptions={sd.scope}
        agentStates={sd.ctx.agentStates}
        listening={listening}
        listeningHidden={includeListening && !listeningGate.show ? listeningGate.blockedBy : undefined}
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
  const type = ASSIGNMENT_TYPES.find((t) => t.value === q.settings.assignmentType);
  const pausedByName = q.settings.paused && q.settings.pausedBy ? q.agents.find((a) => a.id === q.settings.pausedBy)?.name ?? null : null;
  return {
    enabled: q.settings.enabled,
    paused: q.settings.paused,
    pausedBy: pausedByName,
    pausedAt: q.settings.pausedAt,
    waiting: waiting.length,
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
      waiting: waiting.length, canManage: manage, readOnly: role === "viewer", enabled: q.settings.enabled, queuePaused: q.settings.paused, unqueued, who,
    },
  };
}
