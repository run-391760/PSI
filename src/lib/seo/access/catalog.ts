import { ALL_TOOLS } from "@/components/shell/nav";
import { ESSENTIAL_TABS } from "./pure";

/** One grantable SEO tab. */
export type SeoTab = { href: string; label: string; group: string };

/** Every SEO tool that access can be granted to, minus the always-on essentials (e.g. Home). */
export const SEO_TABS: SeoTab[] = ALL_TOOLS.filter((t) => !ESSENTIAL_TABS.includes(t.href as (typeof ESSENTIAL_TABS)[number])).map((t) => ({ href: t.href, label: t.label, group: t.group }));

export const SEO_TAB_HREFS = SEO_TABS.map((t) => t.href);

/** Catalog grouped for the grant UI, in nav order. */
export function seoTabsByGroup(): { group: string; tabs: SeoTab[] }[] {
  const out: { group: string; tabs: SeoTab[] }[] = [];
  for (const t of SEO_TABS) {
    const g = out.find((x) => x.group === t.group);
    if (g) g.tabs.push(t);
    else out.push({ group: t.group, tabs: [t] });
  }
  return out;
}

/** Keep only hrefs that are real grantable tabs (drops stale/removed tools). */
export const sanitizeTabs = (tabs: string[]): string[] => tabs.filter((h) => SEO_TAB_HREFS.includes(h));
