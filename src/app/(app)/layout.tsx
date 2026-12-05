import { logoutAction } from "@/app/(auth)/actions";
import { requirePageUser } from "@/lib/auth";
import { CX_NOTIFICATION_SQL } from "@/lib/cx/notifications-scope";
import { query } from "@/lib/db";
import { AppShell } from "@/components/shell/app-shell";
import { IdleLogout } from "@/components/shell/idle-logout";
import { demoAllowed, providerStatus } from "@/lib/data-mode";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const [{ count, cx_count }] = await query<{ count: number; cx_count: number }>(`SELECT count(*)::int AS count, count(*) FILTER (WHERE ${CX_NOTIFICATION_SQL})::int AS cx_count FROM notifications n WHERE n.owner_id=$1 AND n.read_at IS NULL`, [user.id]);
  return (
    <AppShell user={{ name: user.name, email: user.email }} unread={count} cxUnread={cx_count} logoutAction={logoutAction} available={demoAllowed() ? undefined : providerStatus()}>
      <IdleLogout action={logoutAction} />
      {children}
    </AppShell>
  );
}
