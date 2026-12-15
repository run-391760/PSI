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
import { listCxBrands } from "@/lib/cx/context";
import { isUngatedPath } from "@/lib/seo/access/pure";
import { allowedCxTabs } from "@/lib/cx/admin/tab-access";
import { CX_TABS, cxTabFor } from "@/components/shell/cx-nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const [[{ count, cx_count }], access, brands] = await Promise.all([
    query<{ count: number; cx_count: number }>(`SELECT count(*)::int AS count, count(*) FILTER (WHERE ${CX_NOTIFICATION_SQL})::int AS cx_count FROM notifications n WHERE n.owner_id=$1 AND n.read_at IS NULL`, [user.id]),
    seoAccess(user.id),
    listCxBrands(user.id),
  ]);
  // The SEO workspace is for the Super Admin and users granted SEO access; everyone else works in CX.
  if (!access.seo) {
    const path = (await headers()).get("x-pathname") ?? "";
    if (path && !isUngatedPath(path)) redirect("/cx");
  }
  // CX Settings: Super Admin (brand owner) or Admin of at least one brand.
  const cxAdmin = brands.some((b) => b.role === "owner" || b.role === "admin");
  // CX tabs the user may open (chosen when they were added); the others redirect to the first allowed tab.
  const memberships = await query<{ role: string; tabs: unknown }>("SELECT role, tabs FROM cx_members WHERE user_id=$1", [user.id]);
  const cxTabs = allowedCxTabs(memberships, brands.some((b) => b.role === "owner"));
  if (cxTabs) {
    const path = (await headers()).get("x-pathname") ?? "";
    const gated = (path === "/cx" || path.startsWith("/cx/")) && !path.startsWith("/cx/settings") && !path.startsWith("/cx/activity") && !path.startsWith("/cx/ticket");
    if (gated && !cxTabs.includes(cxTabFor(path))) {
      const first = CX_TABS.find((t) => cxTabs.includes(t.id));
      if (first) redirect(first.href);
    }
  }

  // Enforce SEO per-tab access. CX, settings and account paths are not gated here (own guards).
  const allowed = access.tabs === "all" ? "all" : new Set(access.tabs);
  if (allowed !== "all") {
    const path = (await headers()).get("x-pathname") ?? "";
    if (path && !pathAllowed(path, allowed, SEO_TAB_HREFS)) redirect("/dashboard?denied=1");
  }
  const allowedTools = access.tabs === "all" ? null : access.tabs;

  return (
    <AppShell user={{ name: user.name, email: user.email }} unread={count} cxUnread={cx_count} logoutAction={logoutAction} available={demoAllowed() ? undefined : providerStatus()} allowedTools={allowedTools} access={{ seo: access.seo, cxAdmin, cxTabs }}>
      <IdleLogout action={logoutAction} />
      {children}
    </AppShell>
  );
}
