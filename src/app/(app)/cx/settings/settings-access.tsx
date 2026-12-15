"use client";

import { Eye } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { roleIn, useShellAccess } from "@/components/shell/access";

/** Settings pages agents may change; everywhere else they look but can't touch. */
const AGENT_EDIT = ["/cx/settings/topics", "/cx/settings/clusters", "/cx/settings/users/accept"];

/** Read-only Settings for agents and viewers: a notice, and every button, field and menu inside disabled. */
export function SettingsAccess({ children }: { children: ReactNode }) {
  const path = usePathname();
  const brand = useSearchParams().get("brand");
  const role = roleIn(useShellAccess(), brand);
  const viewOnly = (role === "agent" || role === "viewer") && !AGENT_EDIT.some((p) => path === p || path.startsWith(`${p}/`));
  if (!viewOnly) return <>{children}</>;
  return (
    <>
      <p className="mx-auto mb-3 flex max-w-[1400px] items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-[12.5px] text-text-2">
        <Eye className="h-4 w-4 shrink-0 text-text-3" />
        View only: {role === "viewer" ? "viewers" : "agents"} can see settings but not change them{role === "agent" ? " (Topics and Clusters you can edit)" : ""}. Ask an Admin for changes.
      </p>
      <fieldset disabled className="min-w-0 border-0 p-0">{children}</fieldset>
    </>
  );
}
