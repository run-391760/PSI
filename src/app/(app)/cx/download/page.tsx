import type { Metadata } from "next";
import { BrandSwitcher } from "@/components/cx/brand-switcher";
import { NoBrand } from "@/components/cx/inbox/ui";
import { Page, PageHeader } from "@/components/shell/page";
import { EmptyState } from "@/components/ui/feedback";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/cx/admin/roles";
import { cxContext } from "@/lib/cx/context";
import { scopeOptions } from "@/lib/cx/ops/scope";
import { parseSpec } from "@/lib/cx/download/spec";
import { listColumnSets, listRuns } from "@/lib/cx/download/store";
import { messageColumnCatalogue } from "@/lib/cx/download/rows-other";
import { ticketColumnCatalogue } from "@/lib/cx/download/rows-tickets";
import { DownloadClient } from "./download-client";

export const metadata: Metadata = { title: "Download" };

/**
 * Download centre (Konnect MESSAGES → Download): every ticket, message and mention the filters select, as a
 * spreadsheet, with the filters behind each file recorded next to it.
 */
export default async function DownloadPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const { brand, switcher } = await cxContext(user.id, sp);
  const crumbs = [{ label: "CX" }, { label: "Messages" }, { label: "Download" }];
  if (!brand) return <NoBrand title="Download" breadcrumbs={crumbs} redirect="/cx/download" />;

  const canDownload = await can(brand.id, user.id, "export").catch(() => false);
  if (!canDownload) {
    return (
      <Page wide>
        <PageHeader title="Download" subject={brand.name} breadcrumbs={crumbs} actions={<BrandSwitcher brands={switcher} current={brand.id} />} className="mb-4" />
        <EmptyState title="You cannot download data from this brand"
          description="Downloading tickets, messages and mentions needs the “Export / download” right. Ask an admin to grant it." />
      </Page>
    );
  }

  const everyone = await can(brand.id, user.id, "export_all").catch(() => false);
  const [scope, ticketColumns, messageColumns, sets, runs] = await Promise.all([
    scopeOptions(brand.id).catch(() => ({ clusters: [], topics: [], profiles: [] })),
    ticketColumnCatalogue(brand.id),
    messageColumnCatalogue(brand.id),
    listColumnSets(brand.id),
    listRuns(brand.id, { userId: everyone ? null : user.id, limit: 40 }),
  ]);
  // A pasted link carries its filters, so "repeat this download" and a shared link land on the same form.
  const initial = parseSpec((k) => (typeof sp[k] === "string" ? sp[k] : undefined));
  const dropped = (typeof sp.dropped === "string" ? sp.dropped : "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 20);

  return (
    <Page wide>
      <PageHeader title="Download" subject={brand.name} breadcrumbs={crumbs}
        meta={<span className="text-[12.5px] text-text-3">Tickets, messages, mentions and activity as Excel or CSV · every file records the filters behind it</span>}
        actions={<BrandSwitcher brands={switcher} current={brand.id} />} className="mb-4" />
      <DownloadClient
        brand={brand.id} scope={scope} ticketColumns={ticketColumns} messageColumns={messageColumns}
        sets={sets} runs={runs} everyone={everyone} canDownload={canDownload} initial={initial} dropped={dropped}
      />
    </Page>
  );
}
