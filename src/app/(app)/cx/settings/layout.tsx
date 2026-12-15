import { Suspense, type ReactNode } from "react";
import { CX_SETTINGS_PANEL } from "@/components/shell/cx-nav";
import { SectionLayout, SectionPanel } from "@/components/shell/section-panel";
import { SettingsAccess } from "./settings-access";

/**
 * Settings section: SETTINGS secondary panel (the main sidebar collapses to the rail) + the settings page.
 * Everyone in the brand can open Settings. Agents and viewers see it read-only (SettingsAccess disables every
 * control and the server refuses their changes), except Topics and Clusters, which agents create and edit.
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <SectionLayout
      panel={
        <Suspense fallback={<div className="lg:w-[208px]" />}>
          <SectionPanel {...CX_SETTINGS_PANEL} />
        </Suspense>
      }
    >
      <SettingsAccess>{children}</SettingsAccess>
    </SectionLayout>
  );
}
