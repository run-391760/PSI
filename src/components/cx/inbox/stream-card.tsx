"use client";

import {
  ArrowLeft, Ban, BookOpen, ChevronDown, CircleCheck, Copy, Download, ExternalLink, ClipboardPlus, FileText, Inbox, Languages, LayoutGrid, Link2, Loader2, Mail, MessageCircle,
  MessagesSquare, Mic, MicOff, MoreHorizontal, Pencil, Sparkles, PlayCircle, Send, Smile, SquarePlus, ThumbsUp, Trash2, UserPlus, Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { bookmarkNoteAction, deleteBookmarkAction, toggleBookmarkAction } from "@/app/(app)/cx/bookmarks/actions";
import { assignAction, manageReplyAction, moderateCommentAction, replyAction, translateTextAction, updateTicketsAction } from "@/app/(app)/cx/inbox/actions";
import { groundedReplyAction } from "@/app/(app)/cx/ask/actions";
import { AskAi } from "./composer";
import { removeFromQueueAction } from "@/app/(app)/cx/inbox/queued/actions";
import { respondToAssignerAction } from "@/app/(app)/cx/tasks/actions";
import { likeAction } from "@/app/(app)/cx/listening/actions";
import { createTicketFromMentionAction, mentionSentimentAction, mentionStatusAction, ticketThreadAction, type ThreadMessage } from "@/app/(app)/cx/ticket/actions";
import { EmotionChips } from "@/components/cx/emotion-chips";
import { NetworkIcon } from "@/components/cx/network-icon";
import { hasLittleMarkup, parseLittleText } from "@/lib/cx/inbox/linkedin-text";
import { TaskDialog } from "@/components/cx/ops/task-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, Menu } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/input";
import { crmLabel, describeChange, fillTemplate, statusActions, withTemplate, type CrmStatus } from "@/lib/cx/inbox/model";
import { TemplatePicker } from "./template-picker";
import { toast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/confirm";
import type { TicketPatch } from "@/lib/cx/inbox/store";
import { isImage, isVideo, needsClamp, richSegments, ticketHref, type CardItem, type CardMedia } from "@/lib/cx/inbox/stream";
import { profileBadge } from "@/lib/cx/ops/model";
import { dateTimeLabel } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ACCENT_BG, ACCENT_TEXT, useStream, useStreamHref } from "./stream-ui";
import { Ago } from "./time";
import { Avatar, SentimentBadge, StatusBadge } from "./ui";
import { LinkedInNameFix } from "./linkedin-name";
import { CommentFrom } from "./comment-from";
import { ClassifyMenu } from "./classify-menu";
import { useFeatures } from "./features";

export type CardVariant = "ticket" | "queued" | "message" | "bookmark";
const DONE = new Set(["solved", "closed", "ignored"]);
/** Closed / Ignored: a closed case; only Reopen until someone reopens it. */
const CLOSED = new Set(["closed", "ignored"]);

/**
 * Konnect ticket card: header (avatar + network badge, author, @handle, bookmark / real-time / related icons, relative
 * time), body with READ MORE clamp, #hashtag links and media thumbnails, the FIRST CONVERSATION panel, a footer with
 * Reply/Comment, the channel-profile badge and the hover action toolbar, and the TICKET ID bar with an inline thread.
 * `align` renders the conversational view (inbound left; replies right for "split").
 */
export function StreamCard({ c, variant, align, detailUrl }: { c: CardItem; variant: CardVariant; align?: "split" | "left" | null; detailUrl?: string }) {
  const { brand, readOnly, me } = useStream();
  // Features this person has (Settings → Users); the others are hidden.
  const has = useFeatures();
  const router = useRouter();
  const { href } = useStreamHref();
  const [bm, setBm] = useState(c.bookmarked);
  useEffect(() => setBm(c.bookmarked), [c.bookmarked]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  // Pointer over the card (shows its toolbar). Tracked with pointer events: the CSS :hover state can stay wrong after a
  // menu choice until the next click, which hid the toolbar while the pointer was on the card.
  const [hot, setHot] = useState(false);
  const [replying, setReplying] = useState(false);
  const [dialog, setDialog] = useState<null | "task" | "note" | "respond">(null);
  // Assigning to someone else asks first: with a note (kept as an internal note and in their task) or without.
  const [assignTo, setAssignTo] = useState<{ id: string; name: string } | null>(null);
  // Translate: the card's text in English, shown under the original (toggle).
  const [tr, setTr] = useState<{ busy: boolean; text: string | null; error?: string } | null>(null);
  const translate = async () => {
    if (tr && !tr.busy) return setTr(null);
    setTr({ busy: true, text: null });
    const r = await translateTextAction(brand, c.body || c.first?.body || "");
    setTr(r.ok ? { busy: false, text: r.data ?? "" } : { busy: false, text: null, error: r.error });
  };
  const isTicket = !!c.ticketId;
  const mention = c.kind === "mention";
  const showBar = isTicket && (variant === "ticket" || variant === "queued" || (variant === "bookmark" && c.kind === "ticket"));
  const detailHref = detailUrl ?? (c.ticketId ? ticketHref(brand, c.ticketId) : null);

  const { agents: people, me: self } = useStream();
  // Every action confirms itself with a short notice (top right, ~1.5 s): "Ticket closed", "Ticket assigned to Rumeen"…
  const act = async (key: string, fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void, done?: string) => {
    setBusy(key); setError(null);
    const r = await fn();
    setBusy(null);
    if (!r.ok) { toast(r.error ?? "Something went wrong.", "critical"); return setError(r.error ?? "Something went wrong."); }
    after?.();
    if (done) toast(done);
    router.refresh();
  };
  const patch = (key: string, p: TicketPatch) => act(key, () => updateTicketsAction(brand, [c.ticketId!], p), undefined,
    describeChange(p, { meId: self.id, nameOf: (id) => people.find((a) => a.id === id)?.name }));
  const toggleBm = () => {
    if (!c.ticketId) return;
    const was = bm;
    setBm(!was);
    act("bm", async () => {
      const r = c.bookmarkId && was ? await deleteBookmarkAction(brand, c.bookmarkId) : await toggleBookmarkAction(brand, { ticketId: c.ticketId!, messageId: c.kind === "message" ? c.messageId : null });
      if (!r.ok) setBm(was);
      return r;
    }, undefined, was ? "Bookmark removed" : "Bookmarked");
  };
  // The post may join a ticket this person already has open, rather than opening a second one: say which, so the
  // agent is not left wondering why no new ticket appeared (BUG-003, TQ-007).
  const createTicket = () => act("create", async () => {
    const r = await createTicketFromMentionAction(brand, c.mentionId!);
    if (r.ok) {
      const { number, threaded, existing, alsoCreated } = r.data;
      toast(threaded ? `Added to ticket #${number}` : existing ? `Already in ticket #${number}` : alsoCreated ? `Ticket #${number} created, plus ${alsoCreated} more for the other profiles tagged` : `Ticket #${number} created`);
      router.push(ticketHref(brand, r.data.id));
    }
    return r;
  });

  const bubbleRight = align === "split" && (c.direction === "out" || c.direction === "note");
  return (
    <li className={cn("group/card min-w-0 list-none", align && "flex", bubbleRight ? "justify-end" : "justify-start")} data-hot={hot || undefined}
      onPointerEnter={() => setHot(true)} onPointerMove={() => { if (!hot) setHot(true); }} onPointerLeave={() => setHot(false)}>
      <article data-ui="conversation-card" className={cn("w-full min-w-0 rounded-md border border-border bg-surface shadow-card", align && "max-w-[88%]", c.direction === "note" && "border-warning/40", bubbleRight && c.direction === "out" && "bg-brand-soft/40")} aria-label={`${mention ? "Mention" : c.kind === "message" ? "Message" : "Ticket"} from ${c.author}`}>
        <div className="flex gap-3 px-3 pt-3 sm:gap-3.5 sm:px-5 sm:pt-4">
          <span className="relative h-fit shrink-0">
            <Avatar name={c.author} src={c.avatar} className="h-10 w-10 bg-surface-3 text-text-2" />
            <span className="absolute -bottom-1 -left-1 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-surface" title={c.profile ?? c.network}>
              <NetworkIcon kind={c.network} className="h-[18px] w-[18px] text-text" />
            </span>
          </span>
          <div className="min-w-0 flex-1">
            {/* header */}
            <div className="flex flex-wrap items-start gap-x-2 gap-y-0.5">
              <div className="min-w-0 flex-1 basis-24">
                {detailHref ? <Link href={detailHref} className="block truncate text-[14px] font-semibold text-text hover:underline">{c.author}</Link> : <span className="block truncate text-[14px] font-semibold text-text">{c.author}</span>}
                {c.handle && <span className="block truncate text-[12px] text-text-3">{c.handle}</span>}
                {c.personUrn && /^LinkedIn (member|page)$/.test(c.author) && (
                  <button type="button" onClick={() => void navigator.clipboard?.writeText(c.personUrn!)} className="block truncate font-mono text-[11.5px] text-text-3 hover:text-text" title="LinkedIn member ID (click to copy). LinkedIn sends the ID but not the name.">ID {c.personUrn.replace(/^urn:li:person:/, "")}</button>
                )}
                {c.personUrn && /^LinkedIn (member|page)$/.test(c.author) && !readOnly && <LinkedInNameFix brand={brand} urn={c.personUrn} postUrl={c.url} />}
              </div>
              <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5 pt-0.5">
                {c.direction === "out" && <span className="rounded bg-surface-3 px-1.5 text-[10.5px] font-semibold tracking-wide text-text-2 uppercase">Reply</span>}
                {c.direction === "note" && <span className="rounded bg-warning-soft px-1.5 text-[10.5px] font-semibold tracking-wide text-warning-ink uppercase">Note</span>}
                {bm && isTicket && <button type="button" onClick={toggleBm} disabled={busy === "bm"} className={cn("rounded p-0.5 hover:bg-surface-3", ACCENT_TEXT)} title="Bookmarked: click to remove" aria-label="Remove bookmark"><BookOpen className="h-[18px] w-[18px]" /></button>}
                {c.realtime && <span className={ACCENT_TEXT} title="Real-time: arrived by webhook / live widget"><Zap className="h-[18px] w-[18px]" aria-label="Real-time" /></span>}
                {c.related > 0 && c.postKey && <Link href={href({ post: c.postKey, view: "all", status: null, t: null })} className="text-good-ink" title={`${c.related} related ticket${c.related === 1 ? "" : "s"} on the same post`}><LayoutGrid className="h-[18px] w-[18px]" aria-label="Related" /></Link>}
                {c.sentiment && c.sentiment !== "neutral" && <span className="hidden uppercase sm:inline"><SentimentBadge sentiment={c.sentiment} /></span>}
                <EmotionChips emotion={c.emotion} sarcasm={c.sarcasm} humor={c.humor} className="hidden sm:inline-flex" />
                <Ago iso={c.at} href={c.direction === "note" ? null : c.url} className="text-[13px] whitespace-nowrap text-text-2" />
              </div>
            </div>
            {/* body */}
            <Body text={c.body} media={c.media} tagged={c.tagged} />
            {tr && !tr.busy && (
              <div className="mt-2 rounded border-l-2 border-link bg-surface-2 px-3 py-2 text-[13.5px] leading-6 text-text">
                <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-text-3 uppercase"><Languages className="h-3.5 w-3.5" />Translated to English
                  <button type="button" onClick={() => setTr(null)} className="ml-auto font-normal tracking-normal normal-case text-link hover:underline">Show original only</button></div>
                {tr.error ? <p className="text-critical-ink">{tr.error}</p> : <p className="break-words whitespace-pre-line">{tr.text}</p>}
              </div>
            )}
            {c.note && <p className="mt-1.5 rounded bg-surface-2 px-2 py-1 text-[12px] text-text-2"><span className="font-medium">Bookmark note:</span> {c.note}</p>}
            {c.assigned && (
              <div className="mt-2 rounded border-l-2 border-link bg-brand-soft/50 px-3 py-2 text-[12.5px] text-text">
                <div className="flex flex-wrap items-center gap-x-1.5 text-[11.5px] font-semibold tracking-wide text-link uppercase">
                  <UserPlus className="h-3.5 w-3.5" />
                  {c.assigned.toId === me.id ? `Assigned to you by ${c.assigned.fromName}` : `Assigned to ${c.assigned.toName ?? "someone"} by ${c.assigned.fromName}`}
                </div>
                {c.assigned.note && <p className="mt-1 break-words whitespace-pre-line">{c.assigned.note}</p>}
              </div>
            )}
            {/* first conversation */}
            {c.first && (c.first.body || c.first.media.length > 0) && (
              <div className="relative mt-4 rounded bg-surface-3 px-3 pt-8 pb-3 sm:px-5">
                <span className={cn("absolute top-2.5 -left-2 rounded-sm px-3 py-1 text-[10.5px] font-semibold tracking-wider uppercase shadow-card", ACCENT_BG)}>First conversation</span>
                <Ago iso={c.first.at} className="absolute top-3 right-3 text-[11.5px] font-semibold tracking-wider text-text-2 uppercase sm:right-4" />
                <Body text={c.first.body} media={c.first.media} small tagged={c.tagged} />
              </div>
            )}
            {/* footer */}
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 pb-2">
              {mention ? (
                c.url ? <a href={c.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 text-[14px] text-text-2 hover:text-text" title="This source has no reply API: comment on the original post"><MessageCircle className="h-[18px] w-[18px]" />Comment</a>
                  : <span className="inline-flex items-center gap-1.5 text-[14px] text-text-3" title="No reply API for this source"><MessageCircle className="h-[18px] w-[18px]" />Comment</span>
              ) : (
                (has("reply_public") || has("reply_private")) && <button type="button" disabled={readOnly || !isTicket || (!!c.status && CLOSED.has(c.status))} title={c.status && CLOSED.has(c.status) ? "Closed: reopen the ticket to reply" : undefined} onClick={() => setReplying((x) => !x)} className="inline-flex items-center gap-1.5 text-[14px] text-text-2 hover:text-text disabled:opacity-50" aria-expanded={replying}>
                  {c.isPublic ? <MessageCircle className="h-[18px] w-[18px]" /> : <Send className="h-[18px] w-[18px]" />}{c.isPublic ? "Comment" : "Reply"}
                </button>
              )}
              {c.assigned && c.assigned.toId === me.id && c.assigned.fromId && c.assigned.fromId !== me.id && !readOnly && (
                <button type="button" onClick={() => setDialog("respond")} className="inline-flex items-center gap-1.5 text-[14px] font-medium text-link hover:underline">
                  <ArrowLeft className="h-[18px] w-[18px]" />Respond to {c.assigned.fromName}
                </button>
              )}
              {variant === "queued" && isTicket && !readOnly && (
                <button type="button" disabled={busy === "dequeue"} onClick={() => act("dequeue", () => removeFromQueueAction(brand, [c.ticketId!]), undefined, "Removed from the queue")} className="inline-flex items-center gap-1.5 text-[14px] text-text-2 hover:text-text">
                  <ArrowLeft className="h-[18px] w-[18px]" />Remove From Queue
                </button>
              )}
              <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                <span className={cn("max-w-full truncate rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide whitespace-nowrap uppercase", ACCENT_BG)} title={c.profile ?? undefined}>{profileBadge(c.mediaType, c.profile)}</span>
                {c.classification && <span className="max-w-full truncate rounded border border-link/40 bg-brand-soft px-1.5 py-0.5 text-[10.5px] font-semibold whitespace-nowrap text-link" title={`Classification: ${c.classification}`}>{c.classification}</span>}
                <Toolbar c={c} variant={variant} busy={busy} bm={bm} onBookmark={toggleBm} onPatch={patch} onAssign={setAssignTo} onCreate={createTicket} onTask={() => setDialog("task")} onNote={() => setDialog("note")}
                  onMention={(k, fn, done) => act(k, fn, undefined, done)} onTranslate={translate} translating={!!tr?.busy} translated={!!tr && !tr.busy} />
              </span>
            </div>
            {error && <p className="pb-2 text-[12px] text-critical-ink" role="alert">{error}</p>}
            {replying && isTicket && <QuickReply c={c} onDone={() => { setReplying(false); router.refresh(); }} />}
          </div>
        </div>
        {/* ticket id bar */}
        {showBar && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border px-3 py-2 sm:px-5">
            <Link href={detailHref!} className={cn("text-[12px] font-semibold tracking-wider uppercase hover:underline", ACCENT_TEXT)}>Ticket ID: {c.number}</Link>
            {variant === "queued" && c.queued?.assigned ? <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide", ACCENT_BG)}>ASSIGNED</span> : c.status ? <StatusBadge status={c.status} /> : null}
            {variant === "queued" && c.queued?.position != null && <span className="text-[11.5px] text-text-3">#{c.queued.position} in queue</span>}
            {c.assigneeName && variant !== "queued" && <span className="hidden truncate text-[11.5px] text-text-3 sm:inline">{c.assigneeName}</span>}
            <span className="ml-auto flex items-center gap-2">
              {c.messages > 1 && <span className={cn("text-[12px] font-semibold tabular-nums", ACCENT_TEXT)} title={`${c.messages} messages`}>{c.messages}</span>}
              <button type="button" onClick={() => setExpanded((x) => !x)} className="rounded p-0.5 text-text-2 hover:bg-surface-3" aria-expanded={expanded} aria-label={expanded ? "Collapse thread" : "Expand thread"}>
                <ChevronDown className={cn("h-[18px] w-[18px] transition-transform", expanded && "rotate-180")} />
              </button>
            </span>
          </div>
        )}
        {expanded && c.ticketId && <Thread ticketId={c.ticketId} />}
      </article>
      {dialog === "task" && c.ticketId && <TaskFor c={c} onClose={() => setDialog(null)} />}
      {dialog === "note" && c.bookmarkId && <NoteDialog c={c} onClose={() => setDialog(null)} />}
      {dialog === "respond" && c.assigned && <RespondDialog c={c} onClose={() => setDialog(null)} />}
      {assignTo && c.ticketId && <AssignNoteDialog c={c} to={assignTo} onClose={() => setAssignTo(null)} />}
    </li>
  );
}

// ---------------------------------------------------------------- body

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, (c) => `\\${c}`);

/** Split plain text so tagged people / pages (LinkedIn mentions) stand out, as LinkedIn shows them. */
function withTags(text: string, tagged: { name: string; urn: string }[], key: string) {
  const names = [...new Map(tagged.filter((x) => x.name.trim().length > 1).map((x) => [x.name, x])).values()].sort((a, b) => b.name.length - a.name.length);
  if (!names.length) return [<span key={key}>{text}</span>];
  const re = new RegExp(`(${names.map((x) => escapeRe(x.name)).join("|")})`, "g");
  return text.split(re).map((part, i) => {
    const hit = names.find((x) => x.name === part);
    if (!hit) return <span key={`${key}.${i}`}>{part}</span>;
    const org = /^urn:li:(?:organization|company):(\d+)$/.exec(hit.urn)?.[1];
    return org
      ? <a key={`${key}.${i}`} href={`https://www.linkedin.com/company/${org}/`} target="_blank" rel="noreferrer noopener" className={cn("font-semibold hover:underline", ACCENT_TEXT)}>{part}</a>
      : <span key={`${key}.${i}`} className={cn("font-semibold", ACCENT_TEXT)}>{part}</span>;
  });
}

function Body({ text: raw, media, small, tagged = [] }: { text: string; media: CardMedia[]; small?: boolean; tagged?: { name: string; urn: string }[] }) {
  // LinkedIn markup still in a stored message: show it the way LinkedIn does.
  const parsed = hasLittleMarkup(raw) ? parseLittleText(raw) : null;
  const text = parsed?.text ?? raw;
  const tags = parsed ? [...tagged, ...parsed.spans.flatMap((x) => (x.kind === "mention" ? [{ name: x.name, urn: x.urn }] : []))] : tagged;
  const { href } = useStreamHref();
  const [open, setOpen] = useState(false);
  const clamp = needsClamp(text) || media.length > 3;
  if (!text && !media.length) return null;
  return (
    <div className="mt-1.5">
      <div className={cn("whitespace-pre-line text-text [overflow-wrap:anywhere]", small ? "text-[13.5px] leading-6" : "text-[14px] leading-6", clamp && !open && "line-clamp-3")}>
        {richSegments(text).map((s, i) =>
          s.kind === "link" ? <a key={i} href={s.href} target="_blank" rel="noreferrer noopener" className={cn("hover:underline", ACCENT_TEXT)}>{s.text}</a>
          : s.kind === "hashtag" ? <Link key={i} href={href({ q: `#${s.tag}`, t: null })} className={cn("font-semibold hover:underline", ACCENT_TEXT)} scroll={false}>{s.text}</Link>
          : s.kind === "handle" ? <span key={i} className={ACCENT_TEXT}>{s.text}</span>
          : withTags(s.text, tags, String(i)),
        )}
      </div>
      {media.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {(open ? media : media.slice(0, 3)).map((m, i) => (
            <a key={i} href={m.url} target="_blank" rel="noreferrer noopener" className="block overflow-hidden rounded border border-border bg-surface-2" title={m.name ?? m.type}>
              {isImage(m) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.url} alt={m.name ?? "Attached image"} loading="lazy" className="h-20 max-w-[180px] object-cover" />
              ) : (
                <span className="flex h-20 w-28 flex-col items-center justify-center gap-1 text-[11px] text-text-2">
                  {isVideo(m) ? <PlayCircle className="h-6 w-6" /> : <FileText className="h-6 w-6" />}<span className="max-w-24 truncate">{m.name ?? m.type}</span>
                </span>
              )}
            </a>
          ))}
        </div>
      )}
      {clamp && (
        <div className="mt-2 text-center">
          <button type="button" onClick={() => setOpen((x) => !x)} className={cn("text-[12px] font-semibold tracking-[0.12em] uppercase hover:underline", ACCENT_TEXT)}>{open ? "Read less" : "Read more"}</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- toolbar

function Tool({ icon, label, onClick, href, external, off, active, busy }: { icon: ReactNode; label: string; onClick?: () => void; href?: string | null; external?: boolean; off?: boolean; active?: boolean; busy?: boolean }) {
  const cls = cn("inline-flex h-[36px] w-[36px] items-center justify-center rounded text-text-2 hover:bg-surface-3 hover:text-text", active && ACCENT_TEXT, off && "pointer-events-none opacity-35");
  const inner = busy ? <Loader2 className="h-[20px] w-[20px] animate-spin" /> : icon;
  if (href && !off) return external ? <a href={href} target="_blank" rel="noreferrer noopener" className={cls} title={label} aria-label={label}>{inner}</a> : <Link href={href} className={cls} title={label} aria-label={label}>{inner}</Link>;
  return <button type="button" onClick={onClick} disabled={off} className={cls} title={label} aria-label={label}>{inner}</button>;
}

function Toolbar({ c, variant, busy, bm, onBookmark, onPatch, onAssign, onCreate, onTask, onNote, onMention, onTranslate, translating, translated }: {
  c: CardItem; variant: CardVariant; busy: string | null; bm: boolean; onBookmark: () => void; onPatch: (key: string, p: TicketPatch) => void; onAssign: (to: { id: string; name: string }) => void; onCreate: () => void; onTask: () => void; onNote: () => void;
  onMention: (key: string, fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) => void;
  onTranslate: () => void; translating: boolean; translated: boolean;
}) {
  const { brand, readOnly, agents, me } = useStream();
  const has = useFeatures();
  const act = has("listening_act");
  const { href } = useStreamHref();
  const done = !!c.status && DONE.has(c.status);
  const closedCase = !!c.status && CLOSED.has(c.status);
  const ignored = c.status === "ignored" || c.mentionStatus === "ignored";
  // Shown while the card is hovered or focused, and kept visible while one of its menus is open: Safari does not focus
  // a clicked button, so without the last two the toolbar (and the open menu inside it) vanished as soon as the
  // pointer left the card, and nothing in the menu could be clicked. Menus close on an outside click or Escape.
  // The toolbar always keeps its space and only turns visible: toggling display made the footer wrap and the card
  // change height under the cursor, so the hover flickered on and off.
  const wrap = "flex flex-wrap items-center gap-0.5 transition-opacity duration-100 sm:invisible sm:opacity-0 sm:group-data-[hot]/card:visible sm:group-data-[hot]/card:opacity-100 sm:group-hover/card:visible sm:group-hover/card:opacity-100 sm:group-focus-within/card:visible sm:group-focus-within/card:opacity-100 sm:[&:has([data-classify-open])]:visible sm:[&:has([data-classify-open])]:opacity-100 sm:[&:has([aria-expanded=true])]:visible sm:[&:has([aria-expanded=true])]:opacity-100 sm:[&:has(:popover-open)]:visible sm:[&:has(:popover-open)]:opacity-100";
  // Like as the brand's own profile on the network (Publishing → Channels & roles). Instagram's API has no like.
  const [liked, setLiked] = useState(false);
  const likeable = ["facebook", "linkedin", "youtube", "x"].includes(c.network);
  const like = () => onMention("like", async () => {
    const r = await likeAction(brand, c.mentionId ? { mentionId: c.mentionId } : { ticketId: c.ticketId ?? "" });
    if (r.ok) setLiked(true);
    return r;
  }, "Liked as your brand");
  const likeTool = (
    <Tool icon={<ThumbsUp className={cn("h-[20px] w-[20px]", liked && "fill-current")} />} busy={busy === "like"} active={liked}
      label={!likeable ? (c.network === "instagram" ? "Instagram's API does not let apps like posts or comments" : "Liking is not available for this network") : liked ? "Liked" : "Like as your brand profile"}
      off={readOnly || !likeable || liked || !(c.kind === "mention" ? act : has("reply_public"))} onClick={like} />
  );
  const sentimentMenu = !(c.kind === "mention" ? act : has("triage")) ? null : (
    <Menu floating align="right" trigger={() => <span className={cn("inline-flex h-[36px] w-[36px] items-center justify-center rounded text-text-2 hover:bg-surface-3 hover:text-text", readOnly && "pointer-events-none opacity-35")} title="Sentiment" aria-label="Sentiment"><Smile className="h-[20px] w-[20px]" /></span>}>
      {(close) => (
        <div className="w-[192px] py-0.5">
          <div className="px-3 pt-1 pb-0.5 text-[11px] font-medium text-text-3 uppercase">Sentiment</div>
          {(["positive", "neutral", "negative"] as const).map((s) => (
            <button key={s} type="button" onClick={() => { close(); if (c.kind === "mention") onMention("sent", () => mentionSentimentAction(brand, c.mentionId!, s), `Sentiment set to ${s.charAt(0).toUpperCase()}${s.slice(1)}`); else onPatch("sent", { sentiment: s }); }} className={cn("flex w-full items-center justify-between px-3 py-1.5 text-left text-[13px] capitalize hover:bg-surface-3", c.sentiment === s ? ACCENT_TEXT : "text-text")}>
              {s}{c.sentiment === s && <span aria-hidden>✓</span>}
            </button>
          ))}
        </div>
      )}
    </Menu>
  );

  if (c.kind === "mention") {
    return (
      <span className={wrap}>
        {likeTool}
        <Tool icon={<SquarePlus className="h-[20px] w-[20px]" />} label={c.ticketId ? "Open ticket" : "Create ticket"} href={c.ticketId ? ticketHref(brand, c.ticketId) : null} onClick={onCreate} off={(readOnly || !act) && !c.ticketId} busy={busy === "create"} />
        {has("translate") && <Tool icon={<Languages className="h-[20px] w-[20px]" />} label={translated ? "Hide translation" : "Translate to English"} active={translated} busy={translating} off={!c.body} onClick={onTranslate} />}
        <Tool icon={<Ban className="h-[20px] w-[20px]" />} label={ignored ? "Restore (not spam)" : "Ignore / spam"} active={ignored} off={readOnly || !act} busy={busy === "ignore"} onClick={() => onMention("ignore", () => mentionStatusAction(brand, [c.mentionId!], ignored ? "read" : "ignored"), ignored ? "Mention restored" : "Mention marked as spam")} />
        {sentimentMenu}
        <Menu floating align="right" trigger={() => <span className="inline-flex h-[36px] w-[36px] items-center justify-center rounded border border-border text-text-2 hover:bg-surface-3" title="More" aria-label="More actions"><MoreHorizontal className="h-[20px] w-[20px]" /></span>}>
          {(close) => (
            <div className="w-[224px] py-0.5 text-[13px]">
              {!readOnly && act && <MI icon={<CircleCheck className="h-[18px] w-[18px] shrink-0" />} label="Mark as actioned" onClick={() => { close(); onMention("st", () => mentionStatusAction(brand, [c.mentionId!], "actioned"), "Mention marked as actioned"); }} />}
              {!readOnly && act && <MI icon={<Inbox className="h-[18px] w-[18px] shrink-0" />} label="Mark as read" onClick={() => { close(); onMention("st", () => mentionStatusAction(brand, [c.mentionId!], "read"), "Mention marked as read"); }} />}
              {c.url && <MI icon={<ExternalLink className="h-[18px] w-[18px] shrink-0" />} label="View original post" href={c.url} />}
              <MI icon={<ExternalLink className="h-[18px] w-[18px] shrink-0" />} label="Open in Listening" href={`/cx/listening?brand=${brand}&q=${encodeURIComponent(c.author)}`} />
              {c.url && <MI icon={<Copy className="h-[18px] w-[18px] shrink-0" />} label="Copy link" onClick={() => { close(); void navigator.clipboard?.writeText(c.url!); }} />}
            </div>
          )}
        </Menu>
      </span>
    );
  }

  const id = c.ticketId!;
  return (
    <span className={wrap}>
      {likeTool}
      <Tool icon={<FileText className="h-[20px] w-[20px]" />} label="Ticket details" href={ticketHref(brand, id)} />
      {has("link_merge") && <Tool icon={<SquarePlus className="h-[20px] w-[20px]" />} label="Create child ticket" href={ticketHref(brand, id, { act: "child" })} off={readOnly || closedCase || !!c.parentId} />}
      {has("translate") && <Tool icon={<Languages className="h-[20px] w-[20px]" />} label={translated ? "Hide translation" : "Translate to English"} active={translated} busy={translating} off={!c.body && !c.first?.body} onClick={onTranslate} />}
      {has("send_email") && <Tool icon={<Mail className="h-[20px] w-[20px]" />} label="Compose mail" href={ticketHref(brand, id, { act: "compose" })} off={readOnly || closedCase} />}
      <Tool icon={<Ban className="h-[20px] w-[20px]" />} label={ignored ? "Reopen (not spam)" : "Ignore / spam"} active={ignored} off={readOnly || (closedCase && !ignored) || !has(ignored ? "status:reopened" : "status:ignored")} busy={busy === "ignore"} onClick={() => onPatch("ignore", { status: ignored ? "reopened" : "ignored" })} />
      {sentimentMenu}
      <ClassifyMenu brand={brand} ticketId={id} current={c.classification ?? null} readOnly={readOnly || closedCase || !has("classify")} />
      {has("assign") && <Menu floating align="right" trigger={() => <span className={cn("inline-flex h-[36px] w-[36px] items-center justify-center rounded text-text-2 hover:bg-surface-3 hover:text-text", (readOnly || closedCase) && "pointer-events-none opacity-35")} title={closedCase ? "Closed: reopen the ticket to assign it" : "Assign"} aria-label="Assign"><UserPlus className="h-[20px] w-[20px]" /></span>}>
        {(close) => (
          <div className="max-h-72 w-[224px] overflow-y-auto py-0.5 text-[13px]">
            <div className="px-3 pt-1 pb-0.5 text-[11px] font-medium text-text-3 uppercase">Assign to</div>
            <MI label={`Me (${me.name})`} onClick={() => { close(); onPatch("assign", { assignee_id: me.id }); }} />
            {agents.filter((a) => a.id !== me.id).map((a) => <MI key={a.id} label={a.role ? `${a.name} · ${a.role}` : a.name} active={c.assigneeId === a.id} onClick={() => { close(); onAssign({ id: a.id, name: a.name }); }} />)}
            {c.assigneeId && <MI label="Unassign" onClick={() => { close(); onPatch("assign", { assignee_id: null }); }} />}
          </div>
        )}
      </Menu>}
      <Tool icon={<CircleCheck className="h-[20px] w-[20px]" />} label={done ? "Reopen" : "Close"} active={done} off={readOnly || !has(done ? "status:reopened" : "status:closed")} busy={busy === "close"} onClick={() => onPatch("close", { status: done ? "reopened" : "closed" })} />
      {has("tasks") && <Tool icon={<ClipboardPlus className="h-[20px] w-[20px]" />} label="Create task" off={readOnly || closedCase} onClick={onTask} />}
      <Menu floating align="right" trigger={() => <span className="inline-flex h-[36px] w-[36px] items-center justify-center rounded border border-border text-text-2 hover:bg-surface-3" title="More" aria-label="More actions"><MoreHorizontal className="h-[20px] w-[20px]" /></span>}>
        {(close) => (
          <div className="max-h-80 w-[240px] overflow-y-auto py-0.5 text-[13px]">
            <MI icon={<FileText className="h-[18px] w-[18px] shrink-0" />} label="Open One Ticket View" href={ticketHref(brand, id)} />
            {variant !== "bookmark" && <MI icon={<BookOpen className="h-[18px] w-[18px] shrink-0" />} label={bm ? "Remove bookmark" : "Bookmark"} onClick={() => { close(); onBookmark(); }} />}
            <MI icon={<Inbox className="h-[18px] w-[18px] shrink-0" />} label="Open in inbox" href={`/cx/inbox?brand=${brand}&view=all&t=${id}`} />
            {c.url && <MI icon={<ExternalLink className="h-[18px] w-[18px] shrink-0" />} label="View original post" href={c.url} />}
            {c.postKey && <MI icon={<MessagesSquare className="h-[18px] w-[18px] shrink-0" />} label={`View all comments on this post${c.related ? ` (${c.related + 1})` : ""}`} href={href({ post: c.postKey, view: "all", status: null, t: null })} />}
            {!readOnly && (
              <>
                <div className="my-1 border-t border-border" />
                <div className="px-3 pt-0.5 pb-0.5 text-[11px] font-medium text-text-3 uppercase">Status</div>
                {c.status && <div className="px-3 pb-1 text-[12px] text-text-3">Now: <span className="font-medium text-text-2">{crmLabel(c.status)}</span></div>}
                {statusActions(c.status).filter((s) => has(`status:${s.id}`)).map((s) => <MI key={s.id} label={s.label} onClick={() => { close(); onPatch("status", { status: s.id }); }} />)}
                {has("triage") && <div className="my-1 border-t border-border" />}
                {has("triage") && <div className="px-3 pt-0.5 pb-0.5 text-[11px] font-medium text-text-3 uppercase">Priority</div>}
                {has("triage") && (["urgent", "high", "normal", "low"] as const).map((p) => <MI key={p} label={p[0].toUpperCase() + p.slice(1)} active={c.priority === p} onClick={() => { close(); onPatch("prio", { priority: p }); }} />)}
              </>
            )}
            <div className="my-1 border-t border-border" />
            {variant === "bookmark" && c.bookmarkId && <MI icon={<Pencil className="h-[18px] w-[18px] shrink-0" />} label={c.note ? "Edit bookmark note" : "Add bookmark note"} onClick={() => { close(); onNote(); }} />}
            {variant === "bookmark" && c.bookmarkId && <MI icon={<Trash2 className="h-[18px] w-[18px] shrink-0" />} label="Remove bookmark" onClick={() => { close(); onBookmark(); }} />}
            <MI icon={<Link2 className="h-[18px] w-[18px] shrink-0" />} label="Copy ticket link" onClick={() => { close(); void navigator.clipboard?.writeText(`${window.location.origin}${ticketHref(brand, id)}`); }} />
            <MI icon={<Download className="h-[18px] w-[18px] shrink-0" />} label="Download transcript (.txt)" href={`/api/cx/inbox/${id}/transcript?brand=${brand}`} plain />
          </div>
        )}
      </Menu>
    </span>
  );
}

function MI({ icon, label, onClick, href, active, plain }: { icon?: ReactNode; label: string; onClick?: () => void; href?: string; active?: boolean; plain?: boolean }) {
  const cls = cn("flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-3", active ? ACCENT_TEXT : "text-text");
  if (href && /^https?:\/\//.test(href)) return <a href={href} target="_blank" rel="noreferrer noopener" className={cls}>{icon}{label}</a>;
  if (href) return plain ? <a href={href} className={cls}>{icon}{label}</a> : <Link href={href} className={cls}>{icon}{label}</Link>;
  return <button type="button" onClick={onClick} className={cls}>{icon}<span className="flex-1">{label}</span>{active && <span aria-hidden>✓</span>}</button>;
}

// ---------------------------------------------------------------- inline thread, quick reply, dialogs

function Thread({ ticketId }: { ticketId: string }) {
  const { brand } = useStream();
  const [state, setState] = useState<{ loading: boolean; error?: string; messages?: ThreadMessage[] }>({ loading: true });
  const [reload, setReload] = useState(0);
  const [deleting, setDeleting] = useState<string | null>(null);
  const { confirm, confirmDialog } = useConfirm();
  useEffect(() => {
    let live = true;
    void ticketThreadAction(brand, ticketId).then((r) => { if (live) setState(r.ok ? { loading: false, messages: r.data.messages } : { loading: false, error: r.error }); });
    return () => { live = false; };
  }, [brand, ticketId, reload]);
  // Delete a reply the team posted, on the platform too (own replies, or anyone's with the permission).
  const remove = async (m: ThreadMessage) => {
    if (!(await confirm({ title: m.place === "the visitor's chat" ? "Delete this chat reply?" : `Delete this reply on ${m.place}?`, description: `It is removed from ${m.place}. It stays in the ticket marked as deleted. This can't be undone.`, confirmLabel: "Delete reply", tone: "danger" }))) return;
    setDeleting(m.id);
    const r = await manageReplyAction(brand, ticketId, m.id, "delete");
    setDeleting(null);
    if (!r.ok) return setState((s) => ({ ...s, error: r.error }));
    toast("Reply deleted");
    setReload((n) => n + 1);
  };
  // Delete a customer's comment on the brand's own Facebook / Instagram post (needs "Hide or delete customers' comments").
  const removeComment = async (m: ThreadMessage) => {
    if (!(await confirm({ title: `Delete this comment on ${m.place}?`, description: `It is removed from ${m.place} for everyone. It stays in the ticket marked as deleted. This can't be undone.`, confirmLabel: "Delete comment", tone: "danger" }))) return;
    setDeleting(m.id);
    const r = await moderateCommentAction(brand, ticketId, m.id, "delete");
    setDeleting(null);
    if (!r.ok) return setState((s) => ({ ...s, error: r.error }));
    toast("Comment deleted");
    setReload((n) => n + 1);
  };
  return (
    <div className="space-y-2 border-t border-border bg-surface-2 px-3 py-3 sm:px-5">
      {state.loading && <p className="flex items-center gap-1.5 text-[12.5px] text-text-3"><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading thread…</p>}
      {state.error && <p className="text-[12.5px] text-critical-ink">{state.error}</p>}
      {state.messages?.map((m) => (
        <div key={m.id} className={cn("flex", m.direction === "in" ? "justify-start" : "justify-end")}>
          <div className={cn("max-w-[85%] rounded-md border px-2.5 py-1.5", m.direction === "note" ? "border-warning/40 bg-warning-soft" : m.direction === "out" ? "border-border bg-brand-soft" : "border-border bg-surface")}>
            <div className="mb-0.5 flex gap-2 text-[11px] text-text-3"><span className="font-medium text-text-2">{m.author_name || (m.direction === "in" ? "Customer" : "Agent")}</span>{m.direction === "note" && <span>Private note</span>}<time suppressHydrationWarning>{dateTimeLabel(m.created_at)}</time></div>
            <p className={cn("line-clamp-6 text-[13px] break-words whitespace-pre-line text-text", m.deleted && "text-text-3 line-through")}>{m.body || <span className="text-text-3 italic">(attachment)</span>}</p>
            {(m.deleted || m.deletable || m.removable) && (
              <div className="mt-1 flex justify-end gap-2 text-[11.5px]">
                {m.deleted && <span className="rounded bg-critical-soft px-1 text-critical-ink">Deleted</span>}
                {m.deletable && <button type="button" onClick={() => void remove(m)} disabled={deleting === m.id} className="inline-flex items-center gap-1 text-critical-ink hover:underline disabled:opacity-60" title={`Remove this reply from ${m.place}`}>{deleting === m.id && <Loader2 className="h-3 w-3 animate-spin" />}Delete</button>}
                {m.removable && <button type="button" onClick={() => void removeComment(m)} disabled={deleting === m.id} className="inline-flex items-center gap-1 text-critical-ink hover:underline disabled:opacity-60" title={`Remove this comment from ${m.place}`}>{deleting === m.id && <Loader2 className="h-3 w-3 animate-spin" />}Delete comment</button>}
              </div>
            )}
          </div>
        </div>
      ))}
      {state.messages && state.messages.length === 0 && <p className="text-[12.5px] text-text-3">No messages.</p>}
      {state.messages && <Link href={ticketHref(brand, ticketId)} className={cn("inline-block text-[12px] font-semibold hover:underline", ACCENT_TEXT)}>Open full ticket →</Link>}
      {confirmDialog}
    </div>
  );
}

function QuickReply({ c, onDone }: { c: CardItem; onDone: () => void }) {
  const { brand, me, closeOnReply } = useStream();
  const has = useFeatures();
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const closes = closeOnReply !== false && c.network !== "livechat" && has("status:closed");
  // "Comment from": public comments on Facebook / Instagram / LinkedIn can go out from other connected profiles too.
  const channelId = c.profileKey.startsWith("ch:") ? c.profileKey.slice(3) : null;
  const canPickFrom = c.isPublic && !!channelId && ["facebook", "instagram", "linkedin"].includes(c.network) && has("comment_from");
  const [fromIds, setFromIds] = useState<string[]>(channelId ? [channelId] : []);
  const [busy, setBusy] = useState<"reply" | "note" | "ai" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // AI: a brand-voice draft for this ticket, optionally steered by an instruction (rewrites the current draft).
  const draft = async (instruction?: string) => {
    setBusy("ai"); setError(null);
    const r = await groundedReplyAction(brand, c.ticketId!, { instruction, draft: instruction ? text : "" });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    if (!r.data.text) return setError(r.data.ai ? "The AI provider returned nothing. Try again." : "Connect an AI key (Gemini or Sarvam) to draft replies.");
    setText(r.data.text);
  };
  // Dictate: speech to text in the browser (Chrome, Edge, Safari).
  const recRef = useRef<{ stop: () => void } | null>(null);
  const [listening, setListening] = useState(false);
  useEffect(() => () => recRef.current?.stop(), []);
  const dictate = () => {
    if (listening) { recRef.current?.stop(); return; }
    const W = window as unknown as Record<string, unknown>;
    const R = (W.SpeechRecognition ?? W.webkitSpeechRecognition) as (new () => { lang: string; continuous: boolean; interimResults: boolean; start: () => void; stop: () => void; onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void; onend: () => void; onerror: () => void }) | undefined;
    if (!R) return setError("Dictation isn't supported in this browser. Use Chrome or Edge (or Safari on a Mac).");
    const rec = new R();
    rec.lang = navigator.language || "en-US"; rec.continuous = true; rec.interimResults = false;
    rec.onresult = (e) => {
      let s = "";
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) s += e.results[i][0].transcript;
      if (s) setText((x) => (x && !/\s$/.test(x) ? `${x} ` : x) + s.trim());
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    rec.start(); setListening(true);
  };
  const send = async (note: boolean) => {
    if (!text.trim()) return setError("Write a message first.");
    setBusy(note ? "note" : "reply"); setError(null);
    const from = canPickFrom && !note ? { asChannelId: fromIds[0] && fromIds[0] !== channelId ? fromIds[0] : null, alsoChannelIds: fromIds.slice(1) } : {};
    const r = await replyAction(brand, c.ticketId!, { body: text.trim(), note, status: note ? null : ((status || null) as CrmStatus | null), ...from });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setText("");
    toast(note ? "Note added" : `${c.isPublic ? "Comment posted" : "Reply sent"}${r.data.delivery === "failed" ? " (not delivered)" : r.data.status === "closed" ? " · ticket closed" : ""}`, r.data.delivery === "failed" ? "critical" : undefined);
    onDone();
  };
  return (
    <div className="mb-3 rounded-md border border-border bg-surface-2 p-2">
      <div className="mb-1.5 flex items-center gap-0.5">
        {has("ai_suggest") && <Menu floating trigger={() => <span className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3"><Sparkles className="h-3.5 w-3.5" />{busy === "ai" ? "Working…" : "AI"}</span>}>
          {(close) => (
            <div className="scroll-thin max-h-[60vh] w-72 overflow-y-auto p-1 text-[12.5px]">
              <AskAi hasDraft={!!text.trim()} onAsk={(i) => { close(); void draft(i); }} />
              <div className="my-1 border-t border-border" />
              <button type="button" onClick={() => { close(); void draft(); }} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-text hover:bg-surface-3"><Sparkles className="h-3.5 w-3.5" />Suggest a reply</button>
            </div>
          )}
        </Menu>}
        {has("dictate") && <button type="button" onClick={dictate} className={cn("inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] hover:bg-surface-3", listening ? "bg-critical-soft text-critical-ink" : "text-text-2")} title={listening ? "Stop dictation" : "Dictate (speech to text)"}>
          {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}{listening ? "Stop" : "Dictate"}
        </button>}
      </div>
      {canPickFrom && <CommentFrom brand={brand} kind={c.network} defaultId={channelId!} value={fromIds} onChange={setFromIds} preferUrns={(c.tagged ?? []).map((x) => x.urn)} />}
      <Textarea rows={3} autoFocus value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send(false); }}
        placeholder={c.isPublic ? `Public comment to ${c.author} (⌘/Ctrl + Enter to send)` : `Reply to ${c.author} (⌘/Ctrl + Enter to send)`} className="text-[13.5px]" aria-label={c.isPublic ? "Comment" : "Reply"} />
      {error && <p className="mt-1 text-[12px] text-critical-ink" role="alert">{error}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {has("templates") && <TemplatePicker brand={brand} draft={text} className="h-8 border border-border-strong" onPick={({ template, brandName }) => setText((x) => withTemplate(x, fillTemplate(template.body, { name: c.author, ticket: c.number ?? undefined, brand: brandName, agent: me.name })))} />}
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-8 rounded-md border border-border-strong bg-surface px-2 text-[12.5px] text-text" aria-label="Status after sending">
          <option value="">{closes ? "Then: Close" : "Keep status"}</option>
          {statusActions(c.status).filter((s) => !(closes && s.id === "closed") && has(`status:${s.id}`)).map((s) => <option key={s.id} value={s.id}>Then: {s.label}</option>)}
        </select>
        <Link href={ticketHref(brand, c.ticketId!)} className={cn("text-[12px] hover:underline", ACCENT_TEXT)}>Full composer (attachments, canned, private reply) →</Link>
        <span className="ml-auto flex gap-2">
          {has("reply_private") && <Button size="sm" variant="ghost" disabled={!!busy} loading={busy === "note"} onClick={() => send(true)}>Add note</Button>}
          {has("reply_public") && <Button size="sm" variant="primary" disabled={!!busy} loading={busy === "reply"} onClick={() => send(false)}>{busy !== "reply" && <Send className="h-3.5 w-3.5" />}{c.isPublic ? "Comment" : "Reply"}</Button>}
        </span>
      </div>
    </div>
  );
}

function TaskFor({ c, onClose }: { c: CardItem; onClose: () => void }) {
  const { brand, agents, tree, me } = useStream();
  return <TaskDialog brand={brand} agents={agents} tree={tree} me={me} ticket={{ id: c.ticketId!, number: c.number ?? 0, subject: c.body.slice(0, 80) }} onClose={onClose} />;
}

function NoteDialog({ c, onClose }: { c: CardItem; onClose: () => void }) {
  const { brand } = useStream();
  const router = useRouter();
  const [note, setNote] = useState(c.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    const r = await bookmarkNoteAction(brand, c.bookmarkId!, note);
    setSaving(false);
    if (!r.ok) return setError(r.error);
    toast("Bookmark note saved");
    onClose();
    router.refresh();
  };
  return (
    <Dialog open onClose={onClose} title="Bookmark note" size="sm" error={error} onSubmit={save} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={saving}>Save</Button></>}>
      <Textarea rows={3} value={note} maxLength={500} autoFocus onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }} aria-label="Note" placeholder="Why you saved this (only you see it)" />
    </Dialog>
  );
}

/** Answer the person who handed over the ticket (not the customer): kept as an internal note, ticket goes back to them. */
function RespondDialog({ c, onClose }: { c: CardItem; onClose: () => void }) {
  const { brand } = useStream();
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const from = c.assigned!.fromName;
  const send = async () => {
    setBusy(true); setError(null);
    const r = await respondToAssignerAction(brand, c.assigned!.taskId, text);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    toast(`Response sent to ${from}`);
    onClose(); router.refresh();
  };
  return (
    <Dialog open onClose={onClose} title={`Respond to ${from}`} error={error}
      description={`Your answer goes to ${from}, not to the customer. It's kept as an internal note on ticket #${c.number}, and the ticket goes back to ${from} to reply to the customer.`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={busy || !text.trim()} onClick={send}>{!busy && <Send className="h-3.5 w-3.5" />}Send to {from}</Button></>}>
      <Textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={`What should ${from} tell the customer?`} aria-label={`Response to ${from}`} autoFocus />
    </Dialog>
  );
}

/** Assign a ticket to someone from the card: with a note (they see it on the ticket and in their task) or without. */
function AssignNoteDialog({ c, to, onClose }: { c: CardItem; to: { id: string; name: string }; onClose: () => void }) {
  const { brand } = useStream();
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"note" | "plain" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = async (withNote: boolean) => {
    setBusy(withNote ? "note" : "plain"); setError(null);
    const r = await assignAction(brand, c.ticketId!, { assigneeId: to.id, note: withNote ? note.trim() : "", attachmentIds: [] });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    toast(`Ticket assigned to ${to.name}`);
    onClose(); router.refresh();
  };
  return (
    <Dialog open onClose={onClose} title={`Assign #${c.number} to ${to.name}`} error={error}
      description={`${to.name} is notified and the ticket moves to their queue and My Tasks. Add a note to tell them what you need.`}
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={!!busy}>Cancel</Button>
        <Button variant="secondary" onClick={() => go(false)} loading={busy === "plain"} disabled={!!busy}>Assign without note</Button>
        <Button variant="primary" onClick={() => go(true)} loading={busy === "note"} disabled={!!busy || !note.trim()}>{!busy && <UserPlus className="h-3.5 w-3.5" />}Assign with note</Button>
      </>}>
      <Textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`What should ${to.name} know? (optional)`} aria-label={`Note for ${to.name}`} autoFocus />
    </Dialog>
  );
}
