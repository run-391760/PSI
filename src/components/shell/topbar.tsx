"use client";

import { Bell, Check, Focus, LogOut, Menu as MenuIcon, Moon, Palette, RotateCcw, Search, Settings, SlidersHorizontal, Sun, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { classifyQuery } from "@/lib/domain";
import { cn } from "@/lib/utils";
import { FLOATING_STYLE, useFloating } from "@/components/ui/floating";
import { Menu, MenuItem } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/tabs";
import { restorePanels } from "@/lib/cx/ui/prefs-logic";
import { OptimizerTabs } from "@/components/optimizer/module-tabs";
import { CX_SEARCH } from "./cx-nav";
import { CustomizeMenuDialog } from "./customize-menu";
import { ALL_TOOLS, POPULAR_TOOLS, SEARCH_ONLY } from "./nav";
import { ColorThemePicker } from "./color-theme-picker";
import { useUiPrefs } from "./ui-prefs";
import { useShellAccess } from "./access";

type Suggestion = { label: string; sub: string; href: string };

const isCx = (pathname: string) => pathname === "/cx" || pathname.startsWith("/cx/");

/** Every SEO page the search can open, including tools hidden from the sidebar. */
const SEO_PAGES = [...ALL_TOOLS, ...SEARCH_ONLY];

/** "surface" = the SEO workspace's light topbar; "brand" = the CX workspace's dark brand-blue header. */
export type BarVariant = "surface" | "brand";
export const iconBtn = (variant: BarVariant = "surface") =>
  variant === "brand" ? "rounded-md p-2 text-[var(--cx-header-muted)] hover:bg-white/10 hover:text-white" : "rounded-md p-2 text-text-2 hover:bg-surface-3 hover:text-text";

export function GlobalSearch({ variant = "surface", className }: { variant?: BarVariant; className?: string }) {
  const router = useRouter();
  const cx = isCx(usePathname());
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        ref.current?.querySelector("input")?.focus();
      }
    };
    const onDoc = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDoc);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDoc);
    };
  }, []);

  const suggestions = useMemo<Suggestion[]>(() => {
    const value = q.trim();
    if (cx) {
      // CX workspace: every CX page (including ones hidden from the menu) and settings, plus ticket search.
      if (!value) return CX_SEARCH.slice(0, 7).map((t) => ({ label: t.label, sub: t.description, href: t.href }));
      const needle = value.toLowerCase();
      const pages = CX_SEARCH.filter((t) => `${t.label} ${t.group} ${t.description}`.toLowerCase().includes(needle))
        .sort((a, b) => Number(!a.label.toLowerCase().includes(needle)) - Number(!b.label.toLowerCase().includes(needle)))
        .map((t) => ({ label: t.group && t.group !== t.label ? `${t.label} · ${t.group}` : t.label, sub: t.description, href: t.href }));
      return [...pages.slice(0, 7), { label: `Search tickets for "${value}"`, sub: "Subject, message text, contact or ticket number", href: `/cx/inbox?view=all&q=${encodeURIComponent(value)}` }];
    }
    if (!value) return POPULAR_TOOLS.map((t) => ({ label: t.label, sub: t.description, href: t.href }));
    const c = classifyQuery(value);
    const enc = encodeURIComponent(c.value);
    const out: Suggestion[] = [];
    const extra: Suggestion[] = [];
    if (c.kind === "domain" || c.kind === "url") {
      const domain = c.kind === "url" ? new URL(c.value).hostname.replace(/^www\./, "") : c.value;
      const d = encodeURIComponent(domain);
      out.push(
        { label: `Domain Overview · ${domain}`, sub: "Authority, traffic, keywords and backlinks", href: `/domain-overview?q=${d}` },
        { label: `Organic Research · ${domain}`, sub: "Rankings, pages and competitors", href: `/organic-research?q=${d}` },
        { label: `Backlink Analytics · ${domain}`, sub: "Referring domains, anchors, velocity", href: `/backlink-analytics?q=${d}` },
        { label: `Traffic Analytics · ${domain}`, sub: "Visits, channels, audience", href: `/traffic-analytics?q=${d}` },
      );
    } else {
      out.push(
        { label: `Keyword Overview · ${c.value}`, sub: "Volume, difficulty, intent, SERP", href: `/keyword-overview?q=${enc}` },
        { label: `Keyword Magic Tool · ${c.value}`, sub: "Thousands of related keyword ideas", href: `/keyword-magic-tool?q=${enc}` },
        { label: `Topic Research · ${c.value}`, sub: "Content ideas and questions", href: `/topic-research?q=${enc}` },
      );
      extra.push({ label: `Content brief · ${c.value}`, sub: "Pre-Publish Optimizer brief from the top-ranking pages", href: `/optimizer/content-planning?q=${enc}` });
    }
    // Pages: label matches first (someone typing a tool's name wants the tool), then description/group matches.
    const needle = value.toLowerCase();
    const byLabel = SEO_PAGES.filter((t) => t.label.toLowerCase().includes(needle));
    // Skipped when the Optimizer itself matched by name, so /optimizer is not listed twice.
    if (c.kind !== "domain" && !byLabel.some((t) => t.href === "/optimizer")) extra.push({ label: "Optimize a draft", sub: "Score and fix content before you publish it", href: "/optimizer" });
    const byText = SEO_PAGES.filter((t) => !byLabel.includes(t) && `${t.description} ${t.group}`.toLowerCase().includes(needle));
    const page = (t: (typeof SEO_PAGES)[number]) => ({ label: t.label, sub: t.description, href: t.href });
    return [...out, ...byLabel.map(page), ...extra, ...byText.map(page)].slice(0, 8);
  }, [q, cx]);

  // Results float in the top layer (never cut off by the header) and scroll when the window is short.
  useFloating(open && suggestions.length > 0, inputRef, listRef, { matchWidth: true, maxHeight: 480 });
  const go = (s?: Suggestion) => {
    const target = s ?? suggestions[active];
    if (!target) return;
    setOpen(false);
    setQ("");
    router.push(target.href);
  };

  return (
    <div ref={ref} className={cn("relative w-full max-w-xl", className)}>
      <Search className={cn("pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2", variant === "brand" ? "text-[var(--cx-header-muted)]" : "text-text-3")} />
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => (setQ(e.target.value), setOpen(true), setActive(0))}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") (e.preventDefault(), setActive((a) => Math.min(a + 1, suggestions.length - 1)));
          if (e.key === "ArrowUp") (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
          if (e.key === "Enter") (e.preventDefault(), go());
          if (e.key === "Escape") setOpen(false);
        }}
        placeholder={cx ? (variant === "brand" ? "Search" : "Search CX pages, settings or tickets") : "Search a domain, URL or keyword"}
        className={cn(
          "h-9 w-full rounded-lg pr-14 pl-9 text-[13.5px] focus:outline-none",
          variant === "brand"
            ? "border border-transparent bg-[var(--cx-header-field)] text-white placeholder:text-[var(--cx-header-muted)] focus:border-white/40 focus:bg-white/20"
            : "border border-border bg-surface-2 placeholder:text-text-3 focus:border-brand focus:bg-surface focus:ring-2 focus:ring-brand/20",
        )}
        aria-label="Global search"
        role="combobox"
        aria-expanded={open}
        aria-controls="global-search-list"
      />
      <kbd className={cn("pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border px-1.5 text-[10.5px] sm:block", variant === "brand" ? "border-white/20 text-[var(--cx-header-muted)]" : "border-border bg-surface text-text-3")}>⌘K</kbd>
      {open && suggestions.length > 0 && (
        <ul ref={listRef} popover="manual" style={FLOATING_STYLE} id="global-search-list" role="listbox" className="scroll-thin min-w-72 overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface py-1 text-text shadow-pop">
          {!q.trim() && <li className="px-3 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-text-3 uppercase">{cx ? "Go to" : "Popular tools"}</li>}
          {suggestions.map((s, i) => (
            <li key={s.href + s.label} role="option" aria-selected={i === active}>
              <button onMouseEnter={() => setActive(i)} onClick={() => go(s)} className={cn("flex w-full flex-col px-3 py-1.5 text-left", i === active && "bg-surface-3")}>
                <span className="text-[13px] text-text">{s.label}</span>
                <span className="text-[11.5px] text-text-3">{s.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Switch between the SEO workspace and the CX (customer experience) workspace. */
export function WorkspaceSwitch({ variant = "surface" }: { variant?: BarVariant }) {
  const pathname = usePathname();
  const cx = pathname === "/cx" || pathname.startsWith("/cx/");
  const item = (href: string, label: string, active: boolean) => (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "rounded-md px-2.5 py-1 text-[12.5px] font-semibold transition-colors",
        variant === "brand" ? (active ? "bg-white text-[var(--cx-header)]" : "text-[var(--cx-header-muted)] hover:text-white") : active ? "bg-brand text-white shadow-card" : "text-text-2 hover:text-text",
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Workspace" className={cn("flex shrink-0 items-center gap-0.5 rounded-lg p-0.5", variant === "brand" ? "border border-white/20 bg-white/5" : "border border-border bg-surface-2")}>
      {item("/dashboard", "SEO", !cx)}
      {item("/cx", "CX", cx)}
    </nav>
  );
}

function useTheme() {
  const cx = isCx(usePathname());
  const [dark, setDark] = useState(false);
  useEffect(() => {
    if (cx) {
      try { setDark(localStorage.getItem("synapse.cx.theme") === "dark"); } catch {}
    } else {
      setDark(document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches));
    }
  }, [cx]);
  const set = (next: boolean) => {
    setDark(next);
    const target = cx ? document.querySelector<HTMLElement>('[data-shell="cx"]') : document.documentElement;
    if (target) target.dataset.theme = next ? "dark" : "light";
    try {
      localStorage.setItem(cx ? "synapse.cx.theme" : "synapse.theme", next ? "dark" : "light");
    } catch {}
  };
  return [dark, set] as const;
}

export function ThemeToggle({ className, variant }: { className?: string; variant?: BarVariant }) {
  const [dark, set] = useTheme();
  return (
    <button onClick={() => set(!dark)} className={cn(iconBtn(variant), className)} aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}>
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

const SHORTCUT = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘\\" : "Ctrl+\\";

/** Focus mode: one-click toggle; while on, a visible "Focus mode ×" pill exits it. */
export function FocusToggle({ variant }: { variant?: BarVariant }) {
  const { prefs, update } = useUiPrefs();
  const [hint, setHint] = useState("");
  useEffect(() => setHint(SHORTCUT), []);
  if (prefs.focus)
    return (
      <button
        onClick={() => update({ focus: false })}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-brand/40 bg-brand-soft px-2.5 text-[12.5px] font-semibold text-brand-ink hover:border-brand"
        title={`Exit focus mode (${hint || "Esc"})`}
        aria-label="Exit focus mode"
      >
        <Focus className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Focus mode</span>
        <X className="h-3.5 w-3.5" />
      </button>
    );
  return (
    <button onClick={() => update({ focus: true })} className={cn("hidden sm:block", iconBtn(variant))} title={`Focus mode (${hint})`} aria-label="Turn on focus mode">
      <Focus className="h-4 w-4" />
    </button>
  );
}

/** Display preferences: focus mode, density, theme, menu customisation, hidden panels. */
export function DisplayMenu({ variant }: { variant?: BarVariant }) {
  const { prefs, update } = useUiPrefs();
  const cx = isCx(usePathname());
  const router = useRouter();
  const [dark, setDark] = useTheme();
  const [customizing, setCustomizing] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);
  const hiddenCount = Object.values(prefs.panels).filter((p) => p.state === "hidden").length;
  return (
    <>
      <Menu
        align="right"
        className="w-72"
        trigger={(open) => (
          <button className={cn(iconBtn(variant), open && (variant === "brand" ? "bg-white/10 text-white" : "bg-surface-3 text-text"))} aria-label="Display options" aria-expanded={open} title="Display options">
            <SlidersHorizontal className="h-4 w-4" />
          </button>
        )}
      >
        {(close) => (
          <div className="text-[13px]">
            <div className="px-3 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-text-3 uppercase">Display</div>
            <button type="button" onClick={() => (close(), update({ focus: !prefs.focus }))} className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-3">
              <Focus className="h-4 w-4 text-text-3" />
              <span className="flex-1">Focus mode</span>
              {prefs.focus ? <Check className="h-4 w-4 text-brand-ink" /> : <kbd className="rounded border border-border px-1 text-[10.5px] text-text-3">{SHORTCUT}</kbd>}
            </button>
            <div className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="text-text-2">Density</span>
              <Segmented size="sm" value={prefs.density} onChange={(v) => update({ density: v })} options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} />
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="text-text-2">Theme</span>
              <Segmented size="sm" value={dark ? "dark" : "light"} onChange={(v) => setDark(v === "dark")} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
            </div>
            <MenuItem icon={<Palette className="h-4 w-4 text-text-3" />} onClick={() => (close(), setColorOpen(true))}>Color theme<span className="ml-auto h-3.5 w-3.5 rounded-full" style={{ background: prefs.colorTheme }} /></MenuItem>
            <div className="my-1 border-t border-border" />
            <MenuItem icon={<SlidersHorizontal className="h-4 w-4 text-text-3" />} onClick={() => (close(), setCustomizing(true))}>
              Customize menu…
            </MenuItem>
            {hiddenCount > 0 && (
              <MenuItem icon={<RotateCcw className="h-4 w-4 text-text-3" />} onClick={() => (close(), update({ panels: restorePanels(prefs.panels) }).then(() => router.refresh()))}>
                Show all hidden panels ({hiddenCount})
              </MenuItem>
            )}
          </div>
        )}
      </Menu>
      <ColorThemePicker open={colorOpen} onClose={() => setColorOpen(false)} />
      <CustomizeMenuDialog open={customizing} onClose={() => setCustomizing(false)} workspace={cx ? "cx" : "seo"} />
    </>
  );
}

/** Notification bell with the unread badge (links to Alerts). */
export function AlertsBell({ unread, variant, href = "/alerts", label = "Alerts" }: { unread: number; variant?: BarVariant; href?: string; label?: string }) {
  return (
    <Link href={href} className={cn("relative", iconBtn(variant))} aria-label={`${label}${unread ? `, ${unread} unread` : ""}`} title={label}>
      <Bell className="h-4 w-4" />
      {unread > 0 && <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-critical px-1 text-[10px] font-semibold text-white">{unread > 99 ? "99+" : unread}</span>}
    </Link>
  );
}

/** Avatar menu: account settings (profile included), sign out. `extra` adds workspace-specific entries. */
export function AccountMenu({ user, logoutAction, variant, extra }: { user: { name: string; email: string }; logoutAction: () => Promise<void>; variant?: BarVariant; extra?: ReactNode }) {
  // Super Admin and Admins: full Settings. Agents, supervisors and viewers: their own account page, outside the workspace.
  const { fullSettings = true } = useShellAccess();
  const pathname = usePathname();
  const settingsHref = fullSettings ? "/settings" : `/account?back=${encodeURIComponent(pathname || "/cx")}`;
  return (
    <Menu
      align="right"
      trigger={() => (
        <button className={cn("ml-1 flex items-center gap-2 rounded-md p-1", variant === "brand" ? "hover:bg-white/10" : "hover:bg-surface-3")} aria-label="Account menu">
          <span className={cn("flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-semibold uppercase", variant === "brand" ? "bg-white text-[var(--cx-header)]" : "bg-brand text-white")}>{(user.name || user.email)[0]}</span>
        </button>
      )}
    >
      <div className="border-b border-border px-3 py-2">
        <div className="text-[13px] font-medium text-text">{user.name || "Account"}</div>
        <div className="truncate text-[12px] text-text-3">{user.email}</div>
      </div>
      {extra}
      <MenuItem href={settingsHref} icon={<Settings className="h-4 w-4 text-text-3" />}>
        Account settings
      </MenuItem>
      <form action={logoutAction}>
        <button type="submit" className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] text-text hover:bg-surface-3">
          <LogOut className="h-4 w-4 text-text-3" /> Sign out
        </button>
      </form>
    </Menu>
  );
}

/**
 * SEO workspace topbar, light, at the CX header's proportions (42px bar, 14px icons), with the
 * Pre-Publish Optimizer module tabs as its second row (the CX workspace uses <CxHeader>).
 */
export function Topbar({ user, unread, onMenu, logoutAction }: { user: { name: string; email: string }; unread: number; onMenu: () => void; logoutAction: () => Promise<void> }) {
  return (
    <header className="seo-topbar no-print sticky top-0 z-30 border-b border-border bg-surface">
      <div className="flex h-[72px] items-center gap-1.5 px-4 sm:gap-2 sm:px-6">
        <button type="button" onClick={onMenu} className={cn(iconBtn(), "lg:hidden")} aria-label="Open navigation" aria-haspopup="dialog">
          <MenuIcon className="h-5 w-5" />
        </button>
        <WorkspaceSwitch />
        <GlobalSearch className="min-w-0" />
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <DisplayMenu />
          <ThemeToggle className="hidden sm:block" />
          <AlertsBell unread={unread} />
          <AccountMenu user={user} logoutAction={logoutAction} />
        </div>
      </div>
      <OptimizerTabs />
    </header>
  );
}
