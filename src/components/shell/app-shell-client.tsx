"use client";

import { Toaster } from "@/components/ui/toast";
import { usePathname } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { colorThemeStyle } from "@/lib/cx/ui/color-theme";
import { isFocusShortcut, type UiPrefs } from "@/lib/cx/ui/prefs-logic";
import { isCxPath } from "./cx-nav";
import { CxHeader } from "./cx-header";
import { CxMenu } from "./cx-menu";
import { CxSidebar } from "./cx-sidebar";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";
import { UiPrefsProvider, useUiPrefs } from "./ui-prefs";
import { AccessProvider } from "./access";
import "./declutter.css";
import "./cx-shell.css";
import "./color-theme.css";
import "./typography.css";
import "./seo-shell.css";

const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

type FrameProps = { user: { name: string; email: string }; unread: number; cxUnread?: number; logoutAction: () => Promise<void>; available?: Record<string, boolean>; allowedTools?: string[] | null; access?: { seo: boolean; cxAdmin: boolean; cxTabs?: string[] | null; cxItems?: string[] | null; brandRoles?: [string, string][]; fullSettings?: boolean }; children: ReactNode };

function useFocusShortcuts() {
  const { prefs, update } = useUiPrefs();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isFocusShortcut(e)) {
        e.preventDefault();
        update({ focus: !prefs.focus });
      } else if (e.key === "Escape" && prefs.focus && !editable(e.target) && !document.querySelector("dialog[open]") && !document.querySelector("[aria-modal='true']:not([inert])")) {
        update({ focus: false });
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [prefs.focus, update]);
  return prefs;
}

/** SEO tools with the shared workspace palette and white navigation. */
function SeoFrame({ user, unread, logoutAction, available, allowedTools, children }: FrameProps) {
  const prefs = useFocusShortcuts();
  const { accent } = useUiPrefs();
  const pathname = usePathname();
  const contentRef = useRef<HTMLElement>(null);
  useEffect(() => { contentRef.current?.scrollTo({ top: 0 }); }, [pathname]);
  const [mobileOpen, setMobileOpen] = useState(false);
  const close = useCallback(() => setMobileOpen(false), []);
  return (
    <div style={colorThemeStyle(accent)} className="group/shell platform-shell seo-shell flex min-h-screen" data-shell="seo" data-focus={prefs.focus ? "on" : "off"} data-density={prefs.density}>
      <Sidebar mobileOpen={mobileOpen} onClose={close} available={available} allowedTools={allowedTools} />
      <div className="seo-workspace flex min-h-0 min-w-0 flex-1 flex-col">
        <Topbar user={user} unread={unread} onMenu={() => setMobileOpen(true)} logoutAction={logoutAction} />
        <main ref={contentRef} className="seo-content min-h-0 min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

/** CX workspace: a light navigation shell, responsive rail, and independent design tokens. */
function CxFrame({ user, cxUnread = 0, logoutAction, children }: FrameProps) {
  const prefs = useFocusShortcuts();
  const { accent } = useUiPrefs();
  useEffect(() => {
    try {
      const shell = document.querySelector<HTMLElement>('[data-shell="cx"]');
      if (shell) shell.dataset.theme = localStorage.getItem("synapse.cx.theme") === "dark" ? "dark" : "light";
    } catch {}
  }, []);
  const [menuOpen, setMenuOpen] = useState(false);
  const close = useCallback(() => setMenuOpen(false), []);
  return (
    <div
      style={colorThemeStyle(accent)}
      className="group/shell platform-shell cx-shell flex min-h-screen flex-col bg-bg"
      data-shell="cx"
      data-theme="light"
      data-focus={prefs.focus ? "on" : "off"}
      data-density={prefs.density}
      data-rail={prefs.focus || prefs.collapsed ? "on" : "off"}
    >
      <CxHeader user={user} unread={cxUnread} onMenu={() => setMenuOpen(true)} logoutAction={logoutAction} />
      <div className="flex min-w-0 flex-1">
        <CxSidebar />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
      <CxMenu open={menuOpen} onClose={close} />
    </div>
  );
}

function Frame(props: FrameProps) {
  const cx = isCxPath(usePathname());
  return cx ? <CxFrame {...props} /> : <SeoFrame {...props} />;
}

export function AppShellClient({ prefs, ...props }: { prefs: UiPrefs } & FrameProps) {
  return (
    <UiPrefsProvider initial={prefs}>
      <AccessProvider value={props.access ?? { seo: true, cxAdmin: true }}>
        <Frame {...props} />
        <Toaster />
      </AccessProvider>
    </UiPrefsProvider>
  );
}
