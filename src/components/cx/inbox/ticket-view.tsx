"use client";

import { Copy, Download, ExternalLink, History, Inbox, Layers, Mail, Phone, Printer, Tag, UserRound } from "lucide-react";
import { LinkedInNameFix } from "./linkedin-name";
import Link from "next/link";
import { useEffect, useState } from "react";
import { NetworkIcon } from "@/components/cx/network-icon";
import { Dialog, Menu } from "@/components/ui/dialog";
import type { TicketDetail } from "@/lib/cx/inbox/store";
import { ticketHref } from "@/lib/cx/inbox/stream";
import { profileBadge } from "@/lib/cx/ops/model";
import { cn } from "@/lib/utils";
import { Conversation, type ConversationProps } from "./conversation";
import { PrefsProvider } from "./prefs";
import { FeatureProvider } from "./features";
import { ACCENT_BG, ACCENT_TEXT } from "./stream-ui";
import { Ago, SlaChip } from "./time";
import { Avatar, ChannelIcon, PriorityBadge, StatusBadge, statusLabel } from "./ui";

type Props = ConversationProps & { detail: TicketDetail; mediaType: string; backHref: string; perms?: string[] };

/**
 * One Ticket View (/cx/ticket/[id]?brand=): the full-page ticket. Header bar (ticket id, status, priority, channel-profile
 * badge, SLA, print / transcript), the contact panel with activity, and the inbox Conversation component (thread,
 * composer with reply / comment / private reply / note, every action and the properties sidebar).
 */
export function TicketView(props: Props & { prefs: Parameters<typeof PrefsProvider>[0]["initial"] }) {
  const { detail, brand, mediaType } = props;
  const t = detail.ticket;
  const [copied, setCopied] = useState(false);
  // Keep the thread live (the Conversation component polls presence and refreshes on new messages).
  useEffect(() => { document.title = `#${t.number} ${t.subject} · Ticket`; }, [t.number, t.subject]);
  return (
    <FeatureProvider perms={props.perms}>
    <PrefsProvider brand={brand.id} initial={props.prefs}>
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-border bg-surface px-3 py-2 shadow-card sm:px-4">
        <span className={cn("text-[12.5px] font-semibold tracking-wider uppercase", ACCENT_TEXT)}>Ticket ID: {t.number}</span>
        <StatusBadge status={t.crm_status} />
        <PriorityBadge priority={t.priority} />
        <span className={cn("max-w-full truncate rounded px-1.5 py-0.5 text-[10.5px] font-semibold tracking-wide uppercase", ACCENT_BG)}>{profileBadge(mediaType, t.channel_name)}</span>
        <SlaChip ticket={t} />
        {t.assignee_name && <span className="text-[12.5px] text-text-2">Assigned to <span className="font-medium text-text">{t.assignee_name}</span></span>}
        <span className="text-[12px] text-text-3">Created <Ago iso={t.created_at} /></span>
        <span className="no-print ml-auto flex flex-wrap items-center gap-1.5">
          <Link href={`/cx/inbox?brand=${brand.id}&view=all&t=${t.id}`} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text-2 hover:bg-surface-3"><Inbox className="h-3.5 w-3.5" /><span className="hidden sm:inline">Open in inbox</span></Link>
          <button type="button" onClick={() => window.print()} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text-2 hover:bg-surface-3" title="Print or save as PDF"><Printer className="h-3.5 w-3.5" /><span className="hidden sm:inline">Print</span></button>
          <Menu align="right" trigger={() => <span className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text-2 hover:bg-surface-3"><Download className="h-3.5 w-3.5" /><span className="hidden sm:inline">Transcript</span></span>}>
            {(close) => (
              <div className="w-56 p-1 text-[13px]">
                <a onClick={close} href={`/api/cx/inbox/${t.id}/transcript?brand=${brand.id}`} className="block rounded px-2 py-1.5 text-text hover:bg-surface-3">Download transcript (.txt)</a>
                <a onClick={close} href={`/api/cx/inbox/${t.id}/transcript?brand=${brand.id}&format=xlsx`} className="block rounded px-2 py-1.5 text-text hover:bg-surface-3">Download history (Excel)</a>
                <a onClick={close} href={`/api/cx/inbox/${t.id}/transcript?brand=${brand.id}&notes=0`} className="block rounded px-2 py-1.5 text-text hover:bg-surface-3">Download without private notes (.txt)</a>
              </div>
            )}
          </Menu>
          <button type="button" onClick={() => { void navigator.clipboard?.writeText(`${window.location.origin}${ticketHref(brand.id, t.id)}`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text-2 hover:bg-surface-3" title="Copy link to this ticket"><Copy className="h-3.5 w-3.5" /><span className="hidden sm:inline">{copied ? "Copied" : "Copy link"}</span></button>
        </span>
      </div>
      {/* The conversation takes the whole width and the height left in the window, so the reply box and Send stay
          visible at 100% zoom on laptops; contact, other tickets and activity open as pop-ups from its header. */}
      <div className="flex h-[calc(100dvh-var(--cx-header-height,72px)-165px)] min-h-[360px] overflow-hidden rounded-md border border-border bg-surface shadow-card print:h-auto print:overflow-visible">
        <Conversation {...props} fullPage headerTools={<TicketSideTools detail={detail} brand={brand.id} />} />
      </div>
    </PrefsProvider>
    </FeatureProvider>
  );
}

/** "@handle" for social accounts; sites, phone numbers and existing "@…" values as they are. */
function showHandle(kind: string, v: string) {
  if (v.startsWith("@") || /^\+?\d[\d\s-]+$/.test(v) || /^www\./i.test(v) || ["news", "web", "blogs", "hackernews", "appstore"].includes(kind)) return v;
  return `@${v}`;
}

type Pane = "contact" | "tickets" | "activity";
/** Contact, Other tickets and Activity as icon buttons (with counts) that open each panel as a pop-up. */
function TicketSideTools({ detail, brand }: { detail: TicketDetail; brand: string }) {
  const [open, setOpen] = useState<Pane | null>(null);
  const related = (detail.related ?? []).length;
  const events = (detail.events ?? []).length;
  const btn = "relative rounded-md border border-border-strong p-1.5 text-text-2 hover:bg-surface-3";
  const count = (n: number) => n > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-4 rounded-full bg-brand px-1 text-center text-[10px] leading-4 font-semibold text-white">{n > 99 ? "99+" : n}</span>;
  const titles: Record<Pane, string> = { contact: "Contact", tickets: `Other tickets from this contact (${related})`, activity: "Activity" };
  return (
    <>
      <button type="button" className={btn} onClick={() => setOpen("contact")} aria-label="Contact" title="Contact"><UserRound className="h-4 w-4" /></button>
      <button type="button" className={btn} onClick={() => setOpen("tickets")} aria-label={titles.tickets} title={titles.tickets}><Layers className="h-4 w-4" />{count(related)}</button>
      <button type="button" className={btn} onClick={() => setOpen("activity")} aria-label="Activity" title="Activity"><History className="h-4 w-4" />{count(events)}</button>
      {open && (
        <Dialog open onClose={() => setOpen(null)} title={titles[open]} size="sm">
          <div className="scroll-thin max-h-[min(70dvh,34rem)] overflow-y-auto">
            <ContactPanel detail={detail} brand={brand} only={open} />
          </div>
        </Dialog>
      )}
    </>
  );
}

function ContactPanel({ detail, brand, only }: { detail: TicketDetail; brand: string; only: Pane }) {
  const t = detail.ticket as TicketDetail["ticket"] & { contact_phone?: string | null; contact_handles?: Record<string, string>; contact_tags?: string[]; contact_attributes?: Record<string, string> };
  // Visitor / session ids (live chat, web form) are not handles worth showing.
  const handles = Object.entries(t.contact_handles ?? {}).filter(([, v]) => v && v.length <= 40 && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(v) && !/^urn:/i.test(v));
  const attrs = Object.entries(t.contact_attributes ?? {}).filter(([, v]) => v != null && String(v).trim()).slice(0, 12);
  const events = (detail.events ?? []).slice(-100).reverse();
  return (
    <div className="space-y-3" aria-label={only}>
      {only === "contact" && <section>
        <div className="flex items-center gap-2.5">
          <span className="relative">
            <Avatar name={t.contact_name || t.contact_email || "?"} className="h-11 w-11" />
            <span className="absolute -bottom-1 -left-1 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-surface"><NetworkIcon kind={t.channel_kind} className="h-3 w-3 text-text" /></span>
          </span>
          <div className="min-w-0">
            {t.contact_id ? <Link href={`/cx/contacts/${t.contact_id}?brand=${brand}`} className="block truncate text-[14px] font-semibold text-link hover:underline">{t.contact_name || t.contact_email || "Unnamed contact"}</Link> : <span className="text-[14px] font-semibold text-text">Unknown contact</span>}
            {(t.contact_attributes?.username || handles[0]) && <span className="block truncate text-[12px] text-text-3">{t.contact_attributes?.username ? `@${String(t.contact_attributes.username).replace(/^@/, "")}` : showHandle(handles[0][0], handles[0][1])}</span>}
            {t.channel_kind === "linkedin" && /^(LinkedIn member)?$/.test(t.contact_name ?? "") && /^urn:li:person:/.test(t.contact_handles?.linkedin ?? "") && (
              <>
              <span className="block font-mono text-[11.5px] text-text-3" title="LinkedIn member ID: LinkedIn sends the ID but not the name">LinkedIn ID {t.contact_handles!.linkedin.replace(/^urn:li:person:/, "")}</span>
              <LinkedInNameFix brand={brand} urn={t.contact_handles!.linkedin} postUrl={(t.external_thread_id ?? "").startsWith("lip|") ? `https://www.linkedin.com/feed/update/${(t.external_thread_id ?? "").slice(4)}/` : null} />
              </>
            )}
          </div>
        </div>
        <ul className="mt-3 space-y-1.5 text-[12.5px]">
          {t.contact_email && <li className="flex items-center gap-2 text-text-2"><Mail className="h-3.5 w-3.5 shrink-0 text-text-3" /><a href={`mailto:${t.contact_email}`} className="truncate hover:underline">{t.contact_email}</a></li>}
          {t.contact_phone && <li className="flex items-center gap-2 text-text-2"><Phone className="h-3.5 w-3.5 shrink-0 text-text-3" /><a href={`tel:${t.contact_phone}`} className="truncate hover:underline">{t.contact_phone}</a></li>}
          {handles.map(([k, v]) => <li key={k} className="flex items-center gap-2 text-text-2"><ChannelIcon kind={k} className="text-text-3" /><span className="truncate">{v}</span></li>)}
          {(detail.mentions ?? []).filter((m) => m.url).slice(0, 3).map((m) => <li key={m.id}><a href={m.url!} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-link hover:underline"><ExternalLink className="h-3 w-3" />View original post</a></li>)}
        </ul>
        {(t.contact_tags ?? []).length > 0 && <div className="mt-2 flex flex-wrap gap-1">{(t.contact_tags ?? []).map((g) => <span key={g} className="inline-flex items-center gap-0.5 rounded bg-surface-3 px-1.5 text-[11.5px] text-text-2"><Tag className="h-3 w-3" />{g}</span>)}</div>}
        {attrs.length > 0 && (
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t border-border pt-2 text-[12px]">
            {attrs.map(([k, v]) => <div key={k} className="contents"><dt className="text-text-3">{k}</dt><dd className="truncate text-right text-text">{String(v)}</dd></div>)}
          </dl>
        )}
      </section>}
      {only === "tickets" && <section>
        {(detail.related ?? []).length === 0 ? <p className="text-[12px] text-text-3">No other tickets from this contact.</p> : (
          <ul className="space-y-1.5">
            {(detail.related ?? []).slice(0, 50).map((r) => (
              <li key={r.id} className="flex items-center gap-1.5 text-[12.5px]">
                <ChannelIcon kind={r.channel_kind} className="text-text-3" />
                <Link href={ticketHref(brand, r.id)} className="min-w-0 flex-1 truncate text-link hover:underline">#{r.number} {r.subject}</Link>
                <span className="shrink-0 text-[11.5px] text-text-3">{statusLabel(r.status)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>}
      {only === "activity" && <section>
        {events.length === 0 ? <p className="text-[12px] text-text-3">No activity yet.</p> : (
          <ol className="relative space-y-2 border-l border-border pl-3">
            {events.map((e) => (
              <li key={e.id} className="relative text-[12px] text-text-2">
                <span className="absolute top-0 -left-[15.5px] mt-1.5 h-1.5 w-1.5 rounded-full bg-text-3" aria-hidden />
                <span className="font-medium text-text">{e.actor}</span> {e.detail}
                <Ago iso={e.created_at} className="block text-[11px] text-text-3" />
              </li>
            ))}
          </ol>
        )}
      </section>}
    </div>
  );
}
