import type { Metadata } from "next";
import Link from "next/link";
import { NotificationFilters } from "@/components/alerts/notification-filters";
import { NotificationList } from "@/components/alerts/notification-list";
import { Page, PageHeader } from "@/components/shell/page";
import { buttonClass } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { requirePageUser } from "@/lib/auth";
import { CX_NOTIFICATION_SQL, cxNotificationLink } from "@/lib/cx/notifications-scope";
import { query } from "@/lib/db";
import { listNotifications, notificationFacets, type NotificationFilter } from "@/lib/position-tracking/notifications";

export const metadata: Metadata = { title: "Notifications" };
const PAGE_SIZE = 30;
const LABELS: Record<string, string> = { "cx-publishing": "Publishing", "cx-crisis": "Crisis", "cx-reviews": "Reviews", "cx-trending": "Trending", "cx-quality": "Quality" };
export default async function NotificationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const str = (key: string) => typeof sp[key] === "string" ? sp[key] as string : undefined;
  const severity = str("severity");
  const filter: NotificationFilter = { workspace: "cx", tool: str("tool"), project: str("project"), unread: str("unread") === "1" || undefined, severity: severity === "info" || severity === "success" || severity === "warning" || severity === "critical" ? severity : undefined };
  const page = Math.max(1, Math.min(100000, Math.floor(Number(str("page")) || 1)));
  const [list, facets, projects] = await Promise.all([
    listNotifications(user.id, filter, PAGE_SIZE, (page - 1) * PAGE_SIZE),
    notificationFacets(user.id, { workspace: "cx" }),
    query<{ id: string; name: string }>(`SELECT DISTINCT p.id,p.name FROM notifications n JOIN projects p ON p.id=n.project_id WHERE n.owner_id=$1 AND ${CX_NOTIFICATION_SQL} ORDER BY p.name`, [user.id]),
  ]);
  const labels = Object.fromEntries(facets.tools.map(t => [t.tool, LABELS[t.tool] ?? t.tool.replace(/^cx[ ._-]?/i, "")]));
  const pages = Math.max(1, Math.ceil(list.total / PAGE_SIZE));
  const href = (number: number) => { const params = new URLSearchParams(); for (const [key, value] of Object.entries(sp)) if (typeof value === "string") params.set(key, value); params.set("page", String(number)); return `/cx/notifications?${params}`; };
  return <Page wide>
    <PageHeader title="Notifications" />
    <Card>
      <NotificationFilters tools={facets.tools.map(t => ({ id: t.tool, label: labels[t.tool], total: t.total }))} projects={projects} />
      <div className="border-t border-border">
        <NotificationList workspace="cx" items={list.items.map(n => ({ ...n, link: cxNotificationLink(n.link) }))} toolLabels={labels} filter={filter} filtered={!!(filter.tool || filter.project || filter.severity || filter.unread)} emptyAll={!facets.totals.total} />
      </div>
      {pages > 1 && <div className="flex items-center justify-between border-t border-border px-4 py-3 text-[13px] text-text-2">
        <span>{list.total.toLocaleString()} notifications · Page {page} of {pages}</span>
        <div className="flex gap-2">{page > 1 && <Link className={buttonClass("secondary", "sm")} href={href(page - 1)}>Previous</Link>}{page < pages && <Link className={buttonClass("secondary", "sm")} href={href(page + 1)}>Next</Link>}</div>
      </div>}
    </Card>
  </Page>;
}
