"use client";

import { ChartNoAxesCombined, Keyboard, LayoutDashboard, Menu as MenuIcon, MessagesSquare, Send, Settings } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { Dialog, MenuItem } from "@/components/ui/dialog";
import { CX_TABS, cxTabFor, keepParams } from "./cx-nav";
import { CX_TAB_LABELS } from "./cx-labels";
import { CxLogo } from "./cx-logo";
import { CxCommandMenu } from "./cx-command-menu";
import { LiveNotices } from "./live-notices";
import { AccountMenu, AlertsBell, DisplayMenu, iconBtn, WorkspaceSwitch } from "./topbar";
import { AgentStatusSection, PresenceHeartbeat } from "@/components/cx/agent-status";
import { useShellAccess } from "./access";

const TAB_ICONS = { monitor: MessagesSquare, analytics: ChartNoAxesCombined, publish: Send, dashboard: LayoutDashboard };

export function CxHeader({ user, unread, onMenu, logoutAction }: { user: { name: string; email: string }; unread: number; onMenu: () => void; logoutAction: () => Promise<void> }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const params = useMemo(() => new URLSearchParams(search.toString()), [search]);
  const access = useShellAccess();
  const tab = cxTabFor(pathname);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || el?.closest("input,textarea,select,[contenteditable=true]") || document.querySelector("dialog[open],[aria-modal=true]:not([inert])")) return;
      e.preventDefault(); setHelp(true);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const tabs = (cls: string) => (
    <nav aria-label="CX sections" className={cn("cx-tabs", cls)}>
      {CX_TABS.filter((t) => !access.cxTabs || access.cxTabs.includes(t.id)).map((t) => {
        const Icon = TAB_ICONS[t.id];
        return <Link key={t.id} href={keepParams(t.href, params)} aria-current={t.id === tab ? "page" : undefined} className={cn("cx-tab flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2.5 text-[12.5px] font-semibold whitespace-nowrap transition-colors", t.id === tab ? "bg-brand-soft text-brand-ink" : "text-text-3 hover:bg-surface-2 hover:text-text")} title={t.label}>
          <Icon className="h-4 w-4" strokeWidth={1.8} />{CX_TAB_LABELS[t.id]}
        </Link>;
      })}
    </nav>
  );
  return (
    <header className="cx-header no-print sticky top-0 z-30 border-b border-border bg-surface text-text">
      <div className="cx-header-row flex h-[72px] items-center gap-3 px-4 lg:px-5">
        <button type="button" onClick={onMenu} className={cn(iconBtn(), "lg:hidden")} aria-label="Open navigation" title="Navigation"><MenuIcon className="h-5 w-5" /></button>
        <Link href={keepParams("/cx", params)} className="cx-wordmark flex shrink-0 items-center gap-2.5" aria-label="Nerve Signal home">
          <CxLogo />
        </Link>
        {tabs("hidden items-center gap-1 lg:flex")}
        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          <CxCommandMenu />
          <div className="mx-1 hidden h-6 border-l border-border sm:block" />

          <DisplayMenu />
          <button type="button" className={cn(iconBtn(), "hidden md:block")} onClick={() => setHelp(true)} aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)"><Keyboard className="h-4 w-4" /></button>
          <AlertsBell unread={unread} href={keepParams("/cx/notifications", params)} label="Notifications" />
          <LiveNotices />
          <PresenceHeartbeat />
          <AccountMenu user={user} logoutAction={logoutAction} extra={<><AgentStatusSection brand={params.get("brand")} />{access.cxAdmin && <MenuItem href={keepParams("/cx/settings", params)} icon={<Settings className="h-4 w-4 text-text-3" />}>CX settings</MenuItem>}{access.seo && <MenuItem href="/dashboard" icon={<ChartNoAxesCombined className="h-4 w-4 text-text-3" />}>SEO workspace</MenuItem>}</>} />
        </div>
      </div>
      <div className="cx-mobile-tabs flex items-center gap-2 border-t border-border px-3 pb-2 pt-1.5 lg:hidden">
        {tabs("flex min-w-0 flex-1 items-center gap-1 overflow-x-auto")}
      </div>
      <Dialog open={help} onClose={() => setHelp(false)} title="A faster way around" description="Your existing shortcuts, with a clearer place to find them." size="md">
        <div className="space-y-2">
          {[["Find pages, settings & conversations", "⌘ / Ctrl K"], ["Toggle focus mode", "⌘ / Ctrl + Backslash"], ["Show keyboard shortcuts", "?"], ["Close a menu or dialog", "Esc"], ["Navigate search suggestions", "↑ ↓"], ["Complete a conversation search filter", "Tab"], ["Send in supported reply & note editors", "⌘ / Ctrl Enter"]].map(([label, key]) => <div key={label} className="flex items-center justify-between gap-5 rounded-xl bg-surface-2 px-4 py-3"><span className="text-[12.5px] text-text-2">{label}</span><kbd className="shrink-0 rounded-md border border-border-strong bg-surface px-2 py-1 text-[11px] font-semibold text-text">{key}</kbd></div>)}
        </div>
        {access.seo && <div className="mt-5 border-t border-border pt-4"><span className="mb-2 block text-[11px] text-text-3">Switch workspace</span><WorkspaceSwitch /></div>}
      </Dialog>
    </header>
  );
}
