import { ArrowLeft, History, LogOut } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { logoutAction } from "@/app/(auth)/actions";
import { PasswordForm, ProfileForm, SignOutOthers } from "@/components/settings/account-forms";
import { Page, PageHeader } from "@/components/shell/page";
import { Wordmark } from "@/components/shell/wordmark";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { myActivity } from "@/lib/account/activity";
import { requirePageUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { dateLabel } from "@/lib/format";

export const metadata: Metadata = { title: "Account settings" };

const ROLE: Record<string, string> = { owner: "Super Admin", admin: "Admin", supervisor: "Supervisor", agent: "Agent", viewer: "Viewer" };
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
/** Only same-site paths, never another origin ("//host"). */
const safeBack = (v: unknown) => (typeof v === "string" && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/account") ? v : "/cx");

/** Account settings: the user's personal details, password and their own activity. No workspace navigation. */
export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const back = safeBack((await searchParams).back);
  const [[info], [sessions], roles, activity] = await Promise.all([
    query<{ created_at: string | Date }>("SELECT created_at FROM users WHERE id=$1", [user.id]),
    query<{ count: number }>("SELECT count(*)::int AS count FROM sessions WHERE user_id=$1 AND expires_at>now()", [user.id]),
    query<{ brand: string; role: string }>(
      `SELECT p.name AS brand, 'owner' AS role FROM projects p WHERE p.owner_id=$1 AND EXISTS (SELECT 1 FROM cx_members m WHERE m.project_id=p.id)
       UNION SELECT p.name, m.role FROM cx_members m JOIN projects p ON p.id=m.project_id WHERE m.user_id=$1 ORDER BY 1`,
      [user.id],
    ),
    myActivity(user.id),
  ]);
  const since = info ? dateLabel(info.created_at instanceof Date ? info.created_at : new Date(info.created_at)) : "n/a";

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-[1100px] items-center gap-3 px-4 sm:px-6">
          <Wordmark className="text-[19px]" />
          <div className="ml-auto flex items-center gap-2">
            <ButtonLink href={back} variant="secondary" size="sm"><ArrowLeft className="h-3.5 w-3.5" /> Back to workspace</ButtonLink>
            <form action={logoutAction}>
              <button type="submit" className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] text-text-2 hover:bg-surface-3 hover:text-text">
                <LogOut className="h-3.5 w-3.5" /> Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <Page className="max-w-[1100px]!">
        <PageHeader title="Account settings" description="Your personal details, your password and what you've done in Nerve Signal." />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-4">
            <Card>
              <CardHeader title="Personal info" description="How teammates see you on tickets, notes and tasks." />
              <CardBody><ProfileForm name={user.name} email={user.email} /></CardBody>
            </Card>
            <Card>
              <CardHeader title="Password" description="You'll need your current password, or a code sent to your email." />
              <CardBody className="space-y-4">
                <PasswordForm email={user.email} />
                <div className="border-t border-border pt-4"><SignOutOthers others={Math.max(0, sessions.count - 1)} /></div>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="My activity" description="What you did in the last 30 days (IST): sign-ins, replies and notes, status changes and settings." />
              {activity.length ? (
                <ul className="divide-y divide-border border-t border-border">
                  {activity.map((a) => (
                    <li key={a.id} className="flex items-center gap-3 px-4 py-2 text-[13px]">
                      <span className="w-[118px] shrink-0 tabular-nums text-text-3">{when(a.at)}</span>
                      <span className="min-w-0 flex-1 truncate text-text">
                        {a.label}
                        {a.target && <> {a.ticketId ? <Link href={`/cx/ticket/${a.ticketId}`} className="text-link hover:underline">{a.target}</Link> : <span className="text-text-2">· {a.target}</span>}</>}
                      </span>
                      {a.brand && <span className="hidden shrink-0 truncate text-[12px] text-text-3 sm:block">{a.brand}</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="border-t border-border"><EmptyState icon={<History className="h-5 w-5" />} title="No activity yet" description="Sign-ins, replies, notes and status changes from the last 30 days show here." /></div>
              )}
            </Card>
          </div>
          <Card className="h-fit">
            <CardBody className="pt-4">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-[18px] font-semibold text-white uppercase">{(user.name || user.email)[0]}</span>
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold text-text">{user.name || "Your account"}</div>
                  <div className="truncate text-[12.5px] text-text-3">{user.email}</div>
                </div>
              </div>
              <dl className="mt-4 space-y-2 border-t border-border pt-3 text-[12.5px]">
                <div className="flex justify-between"><dt className="text-text-3">Member since</dt><dd className="text-text">{since}</dd></div>
                {roles.map((r) => (
                  <div key={r.brand} className="flex items-center justify-between gap-2"><dt className="truncate text-text-3">{r.brand}</dt><dd><Badge>{ROLE[r.role] ?? r.role}</Badge></dd></div>
                ))}
              </dl>
            </CardBody>
          </Card>
        </div>
      </Page>
    </>
  );
}
