import { ExternalLink, UserRoundSearch } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { BrandSwitcher } from "@/components/cx/brand-switcher";
import { NoBrand } from "@/components/cx/inbox/ui";
import { LinkedInNameFix } from "@/components/cx/inbox/linkedin-name";
import { Page, PageHeader } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { requirePageUser } from "@/lib/auth";
import { cxContext } from "@/lib/cx/context";
import { unnamedMembers } from "@/lib/cx/inbox/linkedin-naming";
import { requestOrigin } from "../settings/_admin/settings-page";
import { BookmarkletLink } from "./bookmarklet";

export const metadata: Metadata = { title: "Unnamed LinkedIn members" };

/** Every LinkedIn member still shown as "LinkedIn member", with their mention post and the one-click naming bookmark. */
export default async function UnnamedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const { brand, switcher } = await cxContext(user.id, sp);
  const crumbs = [{ label: "CX" }, { label: "LinkedIn" }, { label: "Unnamed members" }];
  if (!brand) return <NoBrand title="Unnamed LinkedIn members" breadcrumbs={crumbs} redirect="/cx/linkedin-names" />;
  const [rows, origin] = await Promise.all([unnamedMembers(brand.id), requestOrigin()]);
  const canEdit = brand.role !== "viewer";
  return (
    <Page wide>
      <PageHeader title="Unnamed LinkedIn members" subject={brand.name} breadcrumbs={crumbs} className="mb-4"
        description="LinkedIn sends only an ID for people who mention your page. Name them here in one click each: new mentions appear as they're pulled."
        meta={<Badge tone={rows.length ? "warning" : "good"}>{rows.length} waiting</Badge>}
        actions={<BrandSwitcher brands={switcher} current={brand.id} />} />

      <Card className="mb-4 p-4">
        <ol className="list-decimal space-y-1.5 pl-5 text-[13px] text-text-2">
          <li>Once: drag this button to your browser&apos;s bookmarks bar → <span className="ml-1 align-middle"><BookmarkletLink origin={origin} /></span></li>
          <li>Click <b>Open post</b> on a member below (you need to be signed in to LinkedIn in this browser).</li>
          <li>On the post, click the <b>Send name to Nerve Signal</b> bookmark. The author&apos;s name and profile link are saved for every ticket from them, and the small window closes by itself.</li>
        </ol>
        <p className="mt-2 text-[12px] text-text-3">The bookmark only reads the post you&apos;re looking at, in your own browser. If LinkedIn changes its page and the name isn&apos;t found, it asks you to type it.</p>
      </Card>

      {!rows.length ? (
        <Card><EmptyState icon={<UserRoundSearch className="h-5 w-5" />} title="Everyone has a name" description="Members who mention your page without LinkedIn sending their name will appear here." /></Card>
      ) : (
        <section className="overflow-x-auto rounded-lg border border-border bg-surface shadow-card">
          <table className="w-full min-w-[860px] text-left text-[13px]">
            <thead className="bg-surface-2 text-[11.5px] font-semibold tracking-wide text-text-3 uppercase">
              <tr><th className="px-4 py-2.5">Member ID</th><th className="px-3 py-2.5">Their mention</th><th className="px-3 py-2.5">Tickets</th><th className="px-3 py-2.5">Last seen</th><th className="px-3 py-2.5"></th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => {
                const post = `https://www.linkedin.com/feed/update/${r.post}/#ns=${encodeURIComponent(r.urn)}`;
                return (
                  <tr key={r.urn} className="align-top">
                    <td className="px-4 py-2.5 font-mono text-[12px] text-text-2">{r.urn.replace(/^urn:li:person:/, "")}</td>
                    <td className="max-w-[460px] px-3 py-2.5 text-text"><Link href={`/cx/ticket/${r.ticketId}?brand=${brand.id}`} className="text-link hover:underline">#{r.ticketNumber}</Link> <span className="text-text-2">{r.preview}</span></td>
                    <td className="px-3 py-2.5 tabular-nums">{r.tickets}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-text-3">{new Date(r.lastSeen).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <a href={post} target="_blank" rel="noreferrer noopener" className="mr-3 inline-flex items-center gap-1 rounded-md bg-brand px-2.5 py-1 text-[12.5px] font-medium text-white"><ExternalLink className="h-3.5 w-3.5" />Open post</a>
                      {canEdit && <LinkedInNameFix brand={brand.id} urn={r.urn} postUrl={post} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </Page>
  );
}
