import { ShieldAlert } from "lucide-react";
import { headers } from "next/headers";
import { Suspense, type ReactNode } from "react";
import { CX_SETTINGS_PANEL } from "@/components/shell/cx-nav";
import { Page, PageHeader } from "@/components/shell/page";
import { SectionLayout, SectionPanel } from "@/components/shell/section-panel";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { requirePageUser } from "@/lib/auth";
import { listCxBrands } from "@/lib/cx/context";

/**
 * Settings section: SETTINGS secondary panel (the main sidebar collapses to the rail) + the settings page.
 * Only the Super Admin (brand owner) and Admins open CX Settings; agents, supervisors and viewers are refused
 * (each page also checks the role for its own brand). Accepting an invite stays open to everyone invited.
 */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const path = (await headers()).get("x-pathname") ?? "";
  if (!path.startsWith("/cx/settings/users/accept")) {
    const user = await requirePageUser();
    const brands = await listCxBrands(user.id);
    if (!brands.some((b) => b.role === "owner" || b.role === "admin"))
      return (
        <Page>
          <PageHeader title="Settings" />
          <Card><EmptyState icon={<ShieldAlert className="h-5 w-5" />} title="Settings are for administrators" description="Only the Super Admin and Admins can open CX Settings. Ask your Super Admin if you need a change." /></Card>
        </Page>
      );
  }
  return (
    <SectionLayout
      panel={
        <Suspense fallback={<div className="lg:w-[208px]" />}>
          <SectionPanel {...CX_SETTINGS_PANEL} />
        </Suspense>
      }
    >
      {children}
    </SectionLayout>
  );
}
