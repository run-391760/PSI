"use client";

import { Check, EyeOff, ExternalLink, MailOpen, MessageCircle, Tag, ThumbsUp, Ticket, Tickets, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { bulkMentionsAction, createTicketAction, createTicketsAction, labelMentionAction, likeAction, replyMentionAction } from "@/app/(app)/cx/listening/actions";
import { Dialog } from "@/components/ui/dialog";
import { EmotionChips } from "@/components/cx/emotion-chips";
import { Textarea } from "@/components/ui/input";
import { engageSupport } from "@/lib/cx/engage-support";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Checkbox, Input } from "@/components/ui/input";
import { compact, dateTimeLabel, timeAgo } from "@/lib/format";
import { INTENTS, SENTIMENTS, languageName } from "@/lib/cx/listening/sources";
import { cn } from "@/lib/utils";
import { SourceIcon } from "./source-icon";

const KIND_TONE: Record<string, Tone> = { brand: "brand", competitor: "serious", campaign: "info", industry: "neutral" };

export type FeedMention = {
  id: string;
  topic_name: string | null;
  topic_kind: string | null;
  source: string;
  /** Reddit fullname: t1_ is a comment, t3_ a post. Absent for sources that have no such distinction. */
  external_id?: string | null;
  /** Which of the topic's keywords this text actually matched, when one does. */
  keyword?: string | null;
  url: string | null;
  author: string;
  author_handle: string | null;
  author_followers: number | null;
  title: string;
  body: string;
  language: string | null;
  /** English translation of an Indian-language mention (Sarvam AI). */
  translation?: string | null;
  published_at: string | null;
  sentiment: string | null;
  /** AI emotion and tone (null until AI has read it). */
  emotion?: string | null;
  sarcasm?: boolean | null;
  humor?: boolean | null;
  intent: string | null;
  engagement: Record<string, number>;
  status: "new" | "read" | "actioned" | "ignored";
  tags: string[];
  ticket_id: string | null;
  ticket_number: number | null;
};

/** Platform ids (YouTube channel ids, long numbers, URNs) are not handles people recognise. */
const isIdLike = (h: string) => /^(UC[\w-]{22}|urn:|\d{6,}$)/i.test(h.replace(/^@/, ""));

const SENT_TONE: Record<string, Tone> = { positive: "good", neutral: "neutral", negative: "critical" };
const chip = "h-6 rounded-md border px-1.5 text-[12px] font-medium focus:outline-none cursor-pointer";
const SENT_CLASS: Record<string, string> = {
  positive: "border-transparent bg-good-soft text-good-ink",
  neutral: "border-border bg-surface-2 text-text-2",
  negative: "border-transparent bg-critical-soft text-critical-ink",
};

export function MentionsFeed({ brandId, mentions }: { brandId: string; mentions: FeedMention[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tag, setTag] = useState("");
  const [labels, setLabels] = useState<Record<string, { sentiment?: string; intent?: string }>>({});

  const toggle = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const all = mentions.length > 0 && selected.size === mentions.length;

  const bulk = async (op: "read" | "new" | "ignored" | "tag", ids = [...selected]) => {
    if (!ids.length) return;
    setBusy(op);
    setError(null);
    const r = await bulkMentionsAction(brandId, ids, op, op === "tag" ? tag.trim() : undefined);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setNotice(`${r.data.count} ${r.data.count === 1 ? "mention" : "mentions"} updated.`);
    setSelected(new Set());
    if (op === "tag") setTag("");
    router.refresh();
  };

  const label = async (id: string, patch: { sentiment?: string; intent?: string }) => {
    setLabels((cur) => ({ ...cur, [id]: { ...cur[id], ...patch } }));
    const r = await labelMentionAction(brandId, id, patch);
    if (!r.ok) setError(r.error);
  };

  // One ticket per selected mention, created several at a time.
  const ticketAll = async () => {
    const ids = [...selected].filter((id) => !mentions.find((m) => m.id === id)?.ticket_id);
    if (!ids.length) return setNotice("Every selected mention already has a ticket.");
    setBusy("tickets");
    setError(null);
    const r = await createTicketsAction(brandId, ids);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setNotice(`${r.data.created} ${r.data.created === 1 ? "ticket" : "tickets"} created${r.data.threaded ? `, ${r.data.threaded} added to tickets those people already had open` : ""}${r.data.existing ? `, ${r.data.existing} already had one` : ""}${r.data.failed ? `, ${r.data.failed} failed` : ""}.`);
    setSelected(new Set());
    router.refresh();
  };
  const [liked, setLiked] = useState<Set<string>>(new Set());
  const like = async (id: string) => {
    setBusy(`like:${id}`);
    setError(null);
    const r = await likeAction(brandId, { mentionId: id });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setLiked((cur) => new Set(cur).add(id));
    setNotice(`Liked as ${r.data.as}.`);
  };
  const [replyTo, setReplyTo] = useState<FeedMention | null>(null);
  const [replyText, setReplyText] = useState("");
  const sendReply = async () => {
    if (!replyTo) return;
    setBusy("reply");
    setError(null);
    const r = await replyMentionAction(brandId, replyTo.id, replyText);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setNotice(`Replied as ${r.data.as}.`);
    setReplyTo(null);
    setReplyText("");
    router.refresh();
  };

  const ticket = async (id: string) => {
    setBusy(`ticket:${id}`);
    setError(null);
    const r = await createTicketAction(brandId, id);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setNotice(r.data.existing ? `Already linked to ticket #${r.data.number}.` : `Ticket #${r.data.number} created in the inbox.`);
    router.refresh();
  };

  return (
    <div>
      <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 shadow-card">
        <label className="flex items-center gap-2 text-[12.5px] text-text-2">
          <Checkbox checked={all} onChange={() => setSelected(all ? new Set() : new Set(mentions.map((m) => m.id)))} aria-label="Select all on this page" />
          {selected.size ? `${selected.size} selected` : "Select"}
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" disabled={busy === "read" || !selected.size} loading={busy === "read"} onClick={() => bulk("read")}>
            <MailOpen className="h-3.5 w-3.5" /> Mark read
          </Button>
          <Button size="sm" disabled={busy === "new" || !selected.size} loading={busy === "new"} onClick={() => bulk("new")}>
            Mark unread
          </Button>
          <Button size="sm" disabled={busy === "ignored" || !selected.size} loading={busy === "ignored"} onClick={() => bulk("ignored")}>
            <EyeOff className="h-3.5 w-3.5" /> Ignore
          </Button>
          <Button size="sm" disabled={busy === "tickets" || !selected.size} loading={busy === "tickets"} onClick={ticketAll} title="Create one inbox ticket for each selected mention">
            <Tickets className="h-3.5 w-3.5" /> Create tickets
          </Button>
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              bulk("tag");
            }}
          >
            <Input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Tag" maxLength={40} className="h-7 w-28 text-[12.5px]" aria-label="Tag name" />
            <Button size="sm" type="submit" disabled={busy === "tag" || !selected.size || !tag.trim()} loading={busy === "tag"}>
              <Tag className="h-3.5 w-3.5" /> Tag
            </Button>
          </form>
        </div>
        {notice && (
          <span className="ml-auto flex items-center gap-1 text-[12.5px] text-good-ink">
            <Check className="h-3.5 w-3.5" /> {notice}
            <button onClick={() => setNotice(null)} aria-label="Dismiss" className="text-text-3 hover:text-text">
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        )}
      </div>
      {error && <Callout tone="critical" className="mb-3">{error}</Callout>}
      <ul className="grid grid-cols-1 gap-2.5">
        {mentions.map((m) => {
          const sentiment = labels[m.id]?.sentiment ?? m.sentiment ?? "neutral";
          const intent = labels[m.id]?.intent ?? m.intent ?? "other";
          const eng = Object.entries(m.engagement ?? {}).filter(([, v]) => v != null);
          return (
            <li
              key={m.id}
              className={cn(
                "min-w-0 overflow-hidden rounded-lg border bg-surface p-3.5 shadow-card",
                selected.has(m.id) ? "border-brand" : "border-border",
                m.status === "ignored" && "opacity-60",
              )}
            >
              <div className="flex gap-3">
                <Checkbox checked={selected.has(m.id)} onChange={() => toggle(m.id)} aria-label="Select mention" className="mt-1" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
                    <SourceIcon source={m.source} />
                    <span className="font-medium text-text">{m.author}</span>
                    {m.author_handle && !isIdLike(m.author_handle) && <span className="max-w-48 truncate text-text-3">{m.author_handle}</span>}
                    {m.author_followers != null && <span className="text-text-3">{compact(m.author_followers)} followers</span>}
                    <span className="text-text-3" title={m.published_at ? dateTimeLabel(m.published_at) : undefined}>
                      · {m.published_at ? timeAgo(m.published_at) : "date n/a"}
                    </span>
                    {/^t1_/.test(m.external_id ?? "") && <Badge>Comment</Badge>}
                    {/^t3_/.test(m.external_id ?? "") && <Badge>Post</Badge>}
                    {m.status === "new" && <Badge tone="brand">New</Badge>}
                    {m.status === "ignored" && <Badge>Ignored</Badge>}
                    <EmotionChips emotion={m.emotion} sarcasm={m.sarcasm} humor={m.humor} />
                  </div>
                  {m.title && <div className="mt-1.5 text-[14px] leading-snug font-semibold [overflow-wrap:anywhere] text-text">{m.title}</div>}
                  {m.body && <p className="mt-1 line-clamp-4 text-[13px] leading-relaxed [overflow-wrap:anywhere] text-text-2">{m.body}</p>}
                  {m.translation && (
                    <p className="mt-1.5 line-clamp-4 border-l-2 border-border-strong pl-2 text-[12.5px] leading-relaxed [overflow-wrap:anywhere] text-text-2">
                      <span className="mr-1 text-[11px] font-semibold tracking-wide text-text-3 uppercase">English · Sarvam AI</span>
                      {m.translation}
                    </p>
                  )}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <select
                      value={sentiment}
                      onChange={(e) => label(m.id, { sentiment: e.target.value })}
                      className={cn(chip, SENT_CLASS[sentiment])}
                      aria-label="Sentiment"
                    >
                      {SENTIMENTS.map((s) => (
                        <option key={s} value={s}>
                          {s[0].toUpperCase() + s.slice(1)}
                        </option>
                      ))}
                    </select>
                    <select value={intent} onChange={(e) => label(m.id, { intent: e.target.value })} className={cn(chip, "border-border bg-surface-2 text-text-2")} aria-label="Intent">
                      {Object.entries(INTENTS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                    {m.topic_name && <Badge tone={KIND_TONE[m.topic_kind ?? ""] ?? "neutral"}>{m.topic_name}</Badge>}
                    {m.keyword && <Badge>Keyword: {m.keyword}</Badge>}
                    {m.language && m.language !== "en" && <Badge>{languageName(m.language)}</Badge>}
                    {m.tags.map((t) => (
                      <span key={t} className="inline-flex items-center gap-1 rounded bg-surface-3 px-1.5 py-0.5 text-[11.5px] text-text-2">
                        <Tag className="h-3 w-3" /> {t}
                      </span>
                    ))}
                    {eng.length > 0 && <span className="text-[12px] text-text-3">{eng.map(([k, v]) => `${compact(v)} ${k}`).join(" · ")}</span>}
                    <span className="ml-auto flex items-center gap-1">
                      {(() => {
                        const sup = engageSupport({ network: m.source, id: m.external_id ?? "" });
                        return (
                          <>
                            <button type="button" disabled={!sup.like || liked.has(m.id) || busy === `like:${m.id}`} onClick={() => like(m.id)} title={sup.like ? (liked.has(m.id) ? "Liked" : "Like as your brand profile") : sup.why} aria-label="Like"
                              className={cn("inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] hover:bg-surface-3 disabled:cursor-not-allowed", liked.has(m.id) ? "text-link" : sup.like ? "text-text-2" : "text-text-3 opacity-50")}>
                              <ThumbsUp className={cn("h-3.5 w-3.5", liked.has(m.id) && "fill-current")} /> {liked.has(m.id) ? "Liked" : "Like"}
                            </button>
                            {sup.reply && (m.source === "youtube" || m.source === "x") && (
                              <button type="button" onClick={() => { setReplyTo(m); setReplyText(""); }} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3" title="Reply as your brand profile">
                                <MessageCircle className="h-3.5 w-3.5" /> Reply
                              </button>
                            )}
                          </>
                        );
                      })()}
                      {m.url && (
                        <a href={m.url} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-link hover:bg-surface-3">
                          <ExternalLink className="h-3.5 w-3.5" /> Open
                        </a>
                      )}
                      {m.status === "new" && (
                        <Button size="sm" variant="ghost" onClick={() => bulk("read", [m.id])}>
                          Mark read
                        </Button>
                      )}
                      {m.ticket_id ? (
                        <Link href={`/cx/inbox?brand=${brandId}&ticket=${m.ticket_id}`} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-link hover:bg-surface-3">
                          <Ticket className="h-3.5 w-3.5" /> Ticket #{m.ticket_number ?? ""}
                        </Link>
                      ) : (
                        <Button size="sm" loading={busy === `ticket:${m.id}`} onClick={() => ticket(m.id)}>
                          <Ticket className="h-3.5 w-3.5" /> Create ticket
                        </Button>
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {replyTo && (
        <Dialog open onClose={() => setReplyTo(null)} title={`Reply to ${replyTo.author}`} description={`Posted publicly on ${replyTo.source === "x" ? "X" : "YouTube"} as your brand profile (Publishing → Channels & roles).`}
          onSubmit={sendReply} footer={<><Button variant="ghost" onClick={() => setReplyTo(null)}>Cancel</Button><Button type="submit" variant="primary" loading={busy === "reply"} disabled={!replyText.trim()}>Send reply</Button></>}>
          <p className="mb-2 line-clamp-3 rounded bg-surface-2 px-2 py-1.5 text-[12.5px] text-text-2">{replyTo.title || replyTo.body}</p>
          <Textarea rows={4} value={replyText} onChange={(e) => setReplyText(e.target.value)} maxLength={replyTo.source === "x" ? 280 : 10000} aria-label="Reply" autoFocus />
          {replyTo.source === "x" && <p className="mt-1 text-right text-[11.5px] text-text-3">{replyText.length}/280</p>}
        </Dialog>
      )}
    </div>
  );
}

export { SENT_TONE };
