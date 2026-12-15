import type { Metadata } from "next";
import { Page } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { departments, listPeople, peopleContext } from "@/lib/cx/inbox/linkedin-people";
import { settingsPage, SettingsHeader } from "../_admin/settings-page";
import { PeopleClient } from "./people-client";

export const metadata: Metadata = { title: "LinkedIn People" };

/**
 * Settings → LinkedIn People: everyone LinkedIn content about the brand has tagged (and the authors of posts
 * and comments). The team adds what each person is known for, so replies can tag the right people.
 */
export default async function LinkedInPeoplePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const { el, ctx } = await settingsPage(sp, { title: "LinkedIn People", path: "/cx/settings/linkedin-people", perm: "page:settings.team" });
  if (!ctx) return el;
  const q = typeof sp.q === "string" ? sp.q : "";
  const people = await listPeople(ctx.brand.id, q, 500);
  const context = Object.fromEntries(await peopleContext(ctx.brand.id, people.map((p) => p.urn), 1));
  const withNotes = people.filter((p) => p.notes || p.tags.length || p.department).length;
  return (
    <Page>
      <SettingsHeader
        title="LinkedIn People"
        ctx={ctx}
        description="People and pages tagged in LinkedIn posts about the university, and authors of posts and comments. Add what someone is known for (for example “Won SIH 2025” or “LeetCode 2400”): “Suggest people to tag” in a LinkedIn reply picks from these notes, and typing @ in a reply searches them."
        actions={<a href={`/cx/linkedin-names?brand=${ctx.brand.id}`} className="inline-flex h-8 items-center rounded-md border border-border-strong px-3 text-[12.5px] text-link hover:bg-surface-3">Name unnamed members →</a>}
        meta={<><Badge tone="info">{people.length} people</Badge>{withNotes > 0 && <Badge tone="good">{withNotes} with notes</Badge>}</>}
      />
      <PeopleClient brand={ctx.brand.id} canEdit={ctx.canEdit} q={q} people={people} context={context} departments={await departments(ctx.brand.id)} />
    </Page>
  );
}
