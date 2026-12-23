import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandSwitcher } from "@/components/cx/brand-switcher";
import { TicketView } from "@/components/cx/inbox/ticket-view";
import { NoBrand } from "@/components/cx/inbox/ui";
import Link from "next/link";
import { Page } from "@/components/shell/page";
import { requirePageUser } from "@/lib/auth";
import { aiConfigured } from "@/lib/cx/ai";
import { getClassificationTree, getFieldDefs } from "@/lib/cx/admin/fields";
import { listQuickActions } from "@/lib/cx/admin/quick-actions";
import { cxContext } from "@/lib/cx/context";
import { ticketSignals } from "@/lib/cx/insights/signals";
import { getInboxSettings, getPrefs } from "@/lib/cx/inbox/settings";
import { permissionsFor, replyRightsFor } from "@/lib/cx/admin/roles";
import { NO_REPLY_RIGHTS } from "@/lib/cx/inbox/model";
import { getTicket, listAgents, listCanned, listSeverities, listTeams, listTickets } from "@/lib/cx/inbox/store";
import { emailChannel, emailSuggestions, getSignature } from "@/lib/cx/inbox/workspace";
import { ticketBookmarks } from "@/lib/cx/ops/bookmarks";
import { listTasks } from "@/lib/cx/ops/tasks";

export const metadata: Metadata = { title: "Ticket" };

/**
 * One Ticket View: `/cx/ticket/<ticketId>?brand=<brandId>` (stable URL; linked from every card, the inbox list,
 * search results and the report drill-down drawer). `&act=compose|child|task` opens that dialog on load.
 */
export default async function TicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { brand, switcher } = await cxContext(user.id, sp);
  if (!brand) return <NoBrand title="Ticket" breadcrumbs={[{ label: "CX" }, { label: "Ticket" }]} redirect={`/cx/ticket/${encodeURIComponent(id)}`} />;
  const [detail, defs, tree, agents, teams, canned, prefs, settings, signature, usedSeverities, suggestions, mailCh, rows, signals, tasks, bookmarks, quick] = await Promise.all([
    getTicket(brand.id, id),
    getFieldDefs(brand.id).catch(() => []),
    getClassificationTree(brand.id).catch(() => []),
    listAgents(brand.id),
    listTeams(brand.id),
    listCanned(brand.id),
    getPrefs(user.id),
    getInboxSettings(brand.id),
    getSignature(brand.id, user.id),
    listSeverities(brand.id),
    emailSuggestions(brand.id),
    emailChannel(brand.id),
    listTickets(brand.id, user.id, { view: "all" }, 1, { ids: [id] }),
    ticketSignals(brand.id, id).catch(() => null),
    listTasks(brand.id, user.id, { ticketId: id }),
    ticketBookmarks(user.id, id),
    listQuickActions(brand.id).catch(() => []),
  ]);
  if (!detail) notFound();
  const [replyRights, access] = await Promise.all([replyRightsFor(brand.id, user.id).catch(() => NO_REPLY_RIGHTS), permissionsFor(brand.id, user.id).catch(() => ({ perms: [] as string[] }))]);
  const t = detail.ticket;
  const fieldDefs = defs.filter((d) => d.scope === "ticket");
  const sevDef = defs.find((d) => d.key.toLowerCase() === "severity" && d.options.length);
  const severities = [...new Set([...(sevDef?.options ?? ["Low", "Medium", "High", "Critical"]), ...usedSeverities])];
  const act = typeof sp.act === "string" ? sp.act : null;
  return (
    <Page wide>
      {/* Compact: the subject is already in the conversation header, so the page title would only take height. */}
      <div className="mb-2 flex min-h-8 items-center gap-2 text-[12.5px] text-text-3">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5"><Link href={`/cx/inbox?brand=${brand.id}`} className="hover:text-text hover:underline">Tickets</Link><span aria-hidden>/</span><h1 className="truncate font-medium text-text">Ticket {t.number}</h1></nav>
        <span className="ml-auto shrink-0"><BrandSwitcher brands={switcher} current={brand.id} /></span>
      </div>
      <TicketView
        prefs={prefs}
        brand={{ id: brand.id, name: brand.name }}
        me={{ id: user.id, name: user.name || user.email }}
        role={brand.role}
        detail={detail}
        mediaType={rows[0]?.media_type ?? "other"}
        backHref={`/cx/inbox?brand=${brand.id}`}
        tickets={rows}
        agents={agents}
        teams={teams}
        canned={canned}
        ai={aiConfigured()}
        settings={settings}
        severities={severities}
        hasSignature={signature.enabled && (!!signature.body.trim() || !!signature.imageFileId)}
        hasEmail={!!mailCh}
        emailSuggestions={suggestions}
        fieldDefs={fieldDefs.filter((d) => !d.hidden)}
        tree={tree}
        signals={signals}
        quickActions={quick.map((q) => ({ id: q.id, name: q.name, description: q.description }))}
        replyRights={replyRights}
        perms={access.perms}
        ops={{ tasks, bookmarks }}
        act={act}
      />
    </Page>
  );
}
