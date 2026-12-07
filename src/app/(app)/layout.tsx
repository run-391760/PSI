import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { logoutAction } from "@/app/(auth)/actions";
import { requirePageUser } from "@/lib/auth";
import { CX_NOTIFICATION_SQL } from "@/lib/cx/notifications-scope";
import { query } from "@/lib/db";
import { AppShell } from "@/components/shell/app-shell";
import { IdleLogout } from "@/components/shell/idle-logout";
import { SEO_TAB_HREFS } from "@/lib/seo/access/catalog";
import { seoAccess } from "@/lib/seo/access/members";
import { pathAllowed } from "@/lib/seo/access/pure";
import { demoAllowed, providerStatus } from "@/lib/data-mode";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const [[{ count, cx_count }], access] = await Promise.all([
    query<{ count: number; cx_count: number }>(`SELECT count(*)::int AS count, count(*) FILTER (WHERE ${CX_NOTIFICATION_SQL})::int AS cx_count FROM notifications n WHERE n.owner_id=$1 AND n.read_at IS NULL`, [user.id]),
    seoAccess(user.id),
  ]);

  // Enforce SEO per-tab access. CX, settings and account paths are not gated here (own guards).
  const allowed = access.tabs === "all" ? "all" : new Set(access.tabs);
  if (allowed !== "all") {
    const path = (await headers()).get("x-pathname") ?? "";
    if (path && !pathAllowed(path, allowed, SEO_TAB_HREFS)) redirect("/dashboard?denied=1");
  }
  const allowedTools = access.tabs === "all" ? null : access.tabs;

  return (
    <AppShell user={{ name: user.name, email: user.email }} unread={count} cxUnread={cx_count} logoutAction={logoutAction} available={demoAllowed() ? undefined : providerStatus()} allowedTools={allowedTools}>
      <IdleLogout action={logoutAction} />
      {children}
    </AppShell>
  );
}
