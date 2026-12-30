"use client";

import {
  AlarmClock, AlertTriangle, Zap, ArrowLeft, ArrowUpRight, Check, ChevronDown, ChevronRight, CornerDownRight, Download, ExternalLink, Eye, FileText, Forward, GitBranch, GitMerge,
  Languages, Lock, Mail, Maximize2, MoreHorizontal, NotebookPen, Paperclip, Pencil, Plus, Send, Sparkles, Unlink, UserPlus, X, Bookmark, BookmarkCheck, ClipboardList, MessagesSquare,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { runQuickActionAction } from "@/app/(app)/cx/settings/automation/admin-actions";
import { manageReplyAction, mergeAction, moderateCommentAction, summarizeAction, translateMessageAction, unlinkParentAction, updateTicketsAction } from "@/app/(app)/cx/inbox/actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog, Menu } from "@/components/ui/dialog";
import { Callout } from "@/components/ui/feedback";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import { mentionHref, type LinkedInSpan, hasLittleMarkup, parseLittleText } from "@/lib/cx/inbox/linkedin-text";
import { assignableAgents, CLOSED_CASE, commentActions, crmLabel, describeChange, linkSegments, replyPlace, sentReplyActions, SETTABLE_STATUSES, type CrmStatus } from "@/lib/cx/inbox/model";
import { toast } from "@/components/ui/toast";
import type { Attachment, MessageRow, TicketDetail } from "@/lib/cx/inbox/store";
import { publicLink } from "@/lib/cx/inbox/links";
import { slaStatus } from "@/lib/cx/inbox/sla";
import { dateTimeLabel } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TicketReviewPanel } from "./ticket-review";
import { toggleBookmarkAction } from "@/app/(app)/cx/bookmarks/actions";
import { updateTaskAction } from "@/app/(app)/cx/tasks/actions";
import { TaskDialog } from "@/components/cx/ops/task-dialog";
import { taskDueState, taskStatusLabel } from "@/lib/cx/ops/model";
import type { Task } from "@/lib/cx/ops/tasks";
import { Composer } from "./composer";
import { useFeatures } from "./features";
import { ticketHref } from "@/lib/cx/inbox/stream";
import type { InboxProps } from "./inbox-client";
import { playAlert, usePrefs } from "./prefs";
import { AssignDialog, ChildDialog, CoachDialog, EmailDialog, FieldsPanel, fmtSize, ParentDialog, ReminderDialog, type EmailKind } from "./ticket-dialogs";
import { Ago, SlaClockRow, useNow } from "./time";
import { Avatar, ChannelIcon, channelLabel, KeyValue, SentimentBadge, statusLabel, StatusBadge } from "./ui";
import { engageSupport } from "@/lib/cx/engage-support";

export type ConversationProps = Pick<InboxProps, "brand" | "me" | "agents" | "teams" | "ai" | "settings" | "act" | "canned" | "emailSuggestions" | "fieldDefs" | "hasEmail" | "hasSignature" | "ops" | "quickActions" | "replyRights" | "role" | "severities" | "signals" | "tickets" | "tree">;
/** `fullPage`: rendered by the One Ticket View (/cx/ticket/[id]); related-ticket links then stay in that view. */
/** `headerTools`: extra icon buttons before Bookmark (the One Ticket View's Contact / Other tickets / Activity). */
type Props = ConversationProps & { detail: TicketDetail; backHref: string; fullPage?: boolean; headerTools?: React.ReactNode };
const INTENTS: Record<string, string> = { complaint: "Complaint", query: "Query", feedback: "Feedback", praise: "Praise", purchase: "Purchase intent", cancellation: "Cancellation / churn risk", spam: "Spam", other: "Other" };
type Live = { viewers: { name: string; typing: boolean }[]; lockedBy: { id: string; name: string } | null; visitorOnline: boolean | null; visitorTyping: boolean };
type DialogState = null | { kind: "reminder"; existing?: TicketDetail["reminders"][number] } | { kind: EmailKind } | { kind: "assign" | "child" | "parent" | "merge" | "coach" } | { kind: "task"; existing?: Task };
const initialDialog = (act: string | null, readOnly: boolean): DialogState => (readOnly ? null : act === "compose" ? { kind: "compose" } : act === "child" ? { kind: "child" } : act === "task" ? { kind: "task" } : null);
type Item = MessageRow & { from_ticket?: number | null };

export function Conversation(props: Props) {
  const { brand, me, detail, backHref, agents, teams, ai, settings } = props;
  const router = useRouter();
  const { prefs } = usePrefs();
  const t = detail.ticket;
  const [live, setLive] = useState<Live>({ viewers: [], lockedBy: null, visitorOnline: null, visitorTyping: false });
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"all" | "public" | "private">("all");
  const [replyTo, setReplyTo] = useState<MessageRow | null>(null);
  const readOnlyRole = props.role === "viewer";
  const [dialog, setDialog] = useState<DialogState>(() => initialDialog(props.act, readOnlyRole));
  const [bm, setBm] = useState<{ ticket: boolean; messages: string[] }>(props.ops?.bookmarks ?? { ticket: false, messages: [] });
  useEffect(() => setBm(props.ops?.bookmarks ?? { ticket: false, messages: [] }), [props.ops?.bookmarks]);
  const toggleBm = async (messageId?: string) => {
    const r = await toggleBookmarkAction(brand.id, { ticketId: t.id, messageId: messageId ?? null });
    if (!r.ok) return setError(r.error);
    toast(r.data.bookmarked ? (messageId ? "Message bookmarked" : "Ticket bookmarked") : "Bookmark removed");
    setBm((x) => messageId ? { ...x, messages: r.data.bookmarked ? [...x.messages, messageId] : x.messages.filter((m) => m !== messageId) } : { ...x, ticket: r.data.bookmarked });
  };
  const tasks = props.ops?.tasks ?? [];
  // A card action (?act=compose|child|task) opened a dialog on mount: drop the param so refreshes don't reopen it.
  useEffect(() => {
    if (!props.act) return;
    const u = new URL(window.location.href);
    u.searchParams.delete("act");
    router.replace(`${u.pathname}?${u.searchParams.toString()}`, { scroll: false });
  }, [props.act, router]);
  const listRow = props.tickets.find((x) => x.id === t.id);
  const [summary, setSummary] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const lastTyped = useRef(0);
  const lastIn = useRef<string | null>(null);
  const takeover = useRef<(() => void) | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const version = `${t.updated_at}|${(detail.messages ?? []).length}`;
  const now = useNow(15_000);
  const sla = slaStatus(t, now);
  const isEmail = t.channel_kind === "email";
  // Public social threads (comments, mentions, reviews): agents can answer a specific comment; own-post comments can be moderated.
  const threadKey = (t as unknown as { external_thread_id?: string | null }).external_thread_id ?? "";
  const socialThread = /^(fbc|fbp|fbr|igc|igm|lic\||lip\|)/.test(threadKey);
  const canModerate = !readOnlyRole && props.replyRights.comments;
  const { confirm, confirmDialog } = useConfirm();
  const moderate = async (m: MessageRow, action: "hide" | "unhide" | "delete") => {
    if (action === "delete" && !(await confirm({ title: "Delete this comment on the platform?", description: "It is removed from the network for everyone. This can't be undone." }))) return;
    const r = await moderateCommentAction(brand.id, t.id, m.id, action);
    if (!r.ok) setError(r.error);
    else { toast(action === "delete" ? "Comment deleted" : action === "hide" ? "Comment hidden" : "Comment unhidden"); router.refresh(); }
  };
  // The team's posted replies: edit (Facebook) or delete them on the platform too, by whoever may (own or anyone's).
  const net = replyPlace(t.channel_kind);
  const lastSentId = [...detail.messages].reverse().find((x) => x.direction === "out" && x.delivery === "sent")?.id ?? null;
  const manageReply = async (m: MessageRow, action: "edit" | "delete", text?: string) => {
    if (action === "delete" && !(await confirm({ title: t.channel_kind === "livechat" ? "Delete this chat reply?" : `Delete this reply on ${net}?`, description: `It is removed from ${net}${t.channel_kind === "livechat" ? "" : " for everyone"}. It stays in this conversation marked as deleted. This can't be undone.` }))) return false;
    const r = await manageReplyAction(brand.id, t.id, m.id, action, text);
    if (!r.ok) { setError(r.error); return false; }
    toast(action === "delete" ? "Reply deleted" : "Reply edited");
    router.refresh();
    return true;
  };
  const collapsedMode = isEmail && prefs.emailCollapsed;
  const readOnly = props.role === "viewer";

  // Poll: presence + collision lock, visitor typing, new messages (sound) → refresh.
  useEffect(() => {
    const controller = new AbortController();
    let checking = false;
    let lastRefresh = 0;
    const tick = async (method: "GET" | "POST" = "GET") => {
      if (method === "GET" && (checking || document.visibilityState !== "visible")) return;
      if (method === "GET") checking = true;
      try {
        const r = await fetch(`/api/cx/inbox/${t.id}?brand=${brand.id}${Date.now() - lastTyped.current < 5000 ? "&typing=1" : ""}${method === "POST" ? "&action=continue" : ""}`, { method, cache: "no-store", signal: controller.signal });
        if (!r.ok) return;
        const d = (await r.json()) as Live & { version: string; lastIn: string | null };
        if (controller.signal.aborted) return;
        const next: Live = { viewers: d.viewers, lockedBy: d.lockedBy, visitorOnline: d.visitorOnline, visitorTyping: d.visitorTyping };
        setLive((current) => (
          current.visitorOnline === next.visitorOnline && current.visitorTyping === next.visitorTyping &&
          current.lockedBy?.id === next.lockedBy?.id && current.lockedBy?.name === next.lockedBy?.name &&
          current.viewers.length === next.viewers.length &&
          current.viewers.every((viewer, i) => viewer.name === next.viewers[i].name && viewer.typing === next.viewers[i].typing)
        ) ? current : next);
        if (lastIn.current && d.lastIn && d.lastIn !== lastIn.current && prefs.soundNewMessage) playAlert("message");
        lastIn.current = d.lastIn;
        if (d.version !== version && Date.now() - lastRefresh >= 6000) {
          lastRefresh = Date.now();
          router.refresh();
        }
      } catch {
        // The next heartbeat retries after an interrupted request.
      } finally {
        if (method === "GET") checking = false;
      }
    };
    const check = () => { void tick(); };
    takeover.current = () => { void tick("POST"); };
    check();
    const iv = setInterval(check, 3000);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      clearInterval(iv);
      document.removeEventListener("visibilitychange", check);
      takeover.current = null;
    };
  }, [t.id, brand.id, version, router, prefs.soundNewMessage]);

  useEffect(() => {
    if (!collapsedMode) threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  }, [detail.messages?.length, tab, collapsedMode]);

  const patch = async (p: Parameters<typeof updateTicketsAction>[2]) => {
    setError(null);
    const r = await updateTicketsAction(brand.id, [t.id], p);
    if (!r.ok) setError(r.error);
    else toast(describeChange(p, { meId: me.id, nameOf: (id) => agents.find((a) => a.id === id)?.name }));
    router.refresh();
  };
  const done = ["solved", "closed", "ignored"].includes(t.crm_status);
  // Closed / Ignored: a closed case. Nothing can be done on it until someone reopens it (Reopen is logged).
  const closedCase = CLOSED_CASE.has(t.crm_status);
  // A listening mention (hashtag/tag post found by discovery) is read-only on a network the platform cannot
  // post to. Where it can — X, once the account is connected — the reply goes out on the original post, so
  // the agent is not sent off to x.com to do by hand what the ticket can do itself.
  const replyableMention = (detail.mentions ?? []).some((m) => engageSupport({ network: m.source, id: m.external_id ?? "" }).reply);
  const isListening = (t.tags ?? []).includes("listening") && !replyableMention;
  const disabled = readOnly ? "Viewers can't reply." : isListening ? "Listen-only — this is a listening mention on a network the platform can't post to. Open the original post to respond there." : detail.locked ? `Locked: resolved more than ${settings.lockDays} days ago, so it can't be edited or reopened.` : closedCase ? "This ticket is closed. Reopen it to reply, add a note or make changes." : live.lockedBy ? `${live.lockedBy.name} is working on this ticket. Press Continue to take over.` : null;
  const reopenDisabled = readOnly || detail.locked || !!live.lockedBy;
  const editDisabled = reopenDisabled || closedCase;
  // Admins/supervisors (and the owner) can leave a private coaching note for the handling agent.
  const isAdmin = props.role === "owner" || props.role === "admin" || props.role === "supervisor";
  // Features this person has (Settings → Users); the others are hidden.
  const has = useFeatures();
  const canStatus = (id: string) => has(`status:${id}`);

  const items: Item[] = useMemo(() => {
    const all: Item[] = [...(detail.messages ?? []), ...(detail.familyNotes ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const filtered = !settings.publicPrivateTabs || tab === "all" ? all : tab === "public" ? all.filter((m) => m.direction !== "note") : all.filter((m) => m.direction === "note");
    return collapsedMode && tab !== "private" ? [...filtered].reverse() : filtered;
  }, [detail.messages, detail.familyNotes, tab, settings.publicPrivateTabs, collapsedMode]);
  const publicN = (detail.messages ?? []).filter((m) => m.direction !== "note").length;
  const privateN = (detail.messages ?? []).filter((m) => m.direction === "note").length + (detail.familyNotes ?? []).length;
  const byId = useMemo(() => new Map((detail.messages ?? []).map((m) => [m.id, m])), [detail.messages]);
  const agentName = (id: string) => agents.find((a) => a.id === id)?.name ?? "";
  const openTicket = (id: string) => (props.fullPage ? ticketHref(brand.id, id) : `/cx/inbox?brand=${brand.id}&view=all&t=${id}`);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* header */}
      <div className="flex flex-wrap items-start gap-2 border-b border-border px-4 py-3">
        <Link href={backHref} scroll={false} className={cn("-ml-1 rounded p-1 text-text-3 hover:bg-surface-3", !props.fullPage && "lg:hidden")} aria-label="Back to list"><ArrowLeft className="h-4 w-4" /></Link>
        <div className="min-w-[14rem] flex-1">
          <h2 className="text-[15px] font-semibold break-words text-text"><span className="font-normal text-text-3">#{t.number}</span> {t.subject}</h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-text-2">
            <span className="inline-flex items-center gap-1"><ChannelIcon kind={t.channel_kind} />{t.channel_name ?? channelLabel(t.channel_kind)}</span>
            <span>·</span>
            {t.contact_id ? <Link href={`/cx/contacts/${t.contact_id}?brand=${brand.id}`} className="text-link hover:underline">{t.contact_name || t.contact_email}</Link> : <span>Unknown contact</span>}
            {t.contact_email && t.contact_name && <span className="hidden text-text-3 sm:inline">{t.contact_email}</span>}
            {detail.parent && <Link href={openTicket(detail.parent.id)} className="inline-flex items-center gap-0.5 text-link hover:underline"><GitBranch className="h-3 w-3" />Child of #{detail.parent.number}</Link>}
            {(detail.mentions ?? []).map((m) => m.url && (
              <a key={m.id} href={m.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-link hover:underline">View mention<ExternalLink className="h-3 w-3" /></a>
            ))}
            {live.visitorOnline != null && <Badge tone={live.visitorOnline ? "good" : "neutral"}>{live.visitorOnline ? "Visitor online" : "Visitor away"}</Badge>}
            {t.escalated_at && <Badge tone="serious" title={`Escalated ${dateTimeLabel(t.escalated_at)}`}>Escalated</Badge>}
            {detail.locked && <Badge tone="neutral"><Lock className="mr-0.5 inline h-3 w-3" />Locked</Badge>}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {!props.fullPage && <Link href={ticketHref(brand.id, t.id)} className="rounded-md border border-border-strong p-1.5 text-text-2 hover:bg-surface-3" aria-label="Open One Ticket View" title="Open One Ticket View (full page)"><Maximize2 className="h-4 w-4" /></Link>}
          {props.headerTools}
          <button type="button" onClick={() => toggleBm()} className="rounded-md border border-border-strong p-1.5 text-text-2 hover:bg-surface-3" aria-label={bm.ticket ? "Remove bookmark" : "Bookmark ticket"} title={bm.ticket ? "Bookmarked (see Bookmarks)" : "Bookmark ticket"}>
            {bm.ticket ? <BookmarkCheck className="h-4 w-4 text-link" /> : <Bookmark className="h-4 w-4" />}
          </button>
          <StatusBadge status={t.crm_status} />
          {!readOnly && !detail.locked && (!done ? canStatus("solved") && <Button size="sm" disabled={editDisabled} onClick={() => patch({ status: "solved" })}><Check className="h-3.5 w-3.5" />Resolve</Button> : canStatus("reopened") && <Button size="sm" disabled={reopenDisabled} onClick={() => patch({ status: "reopened" })}>Reopen</Button>)}
          <Menu align="right" trigger={() => <span className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2 text-[12.5px] text-text-2 hover:bg-surface-3" aria-label="More actions"><MoreHorizontal className="h-4 w-4" /></span>}>
            {(close) => {
              const go = (d: DialogState) => () => { close(); setDialog(d); };
              const MI = ({ icon, label, onClick, href, off }: { icon: React.ReactNode; label: string; onClick?: () => void; href?: string; off?: boolean }) =>
                href ? <a href={href} onClick={close} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] text-text hover:bg-surface-3">{icon}{label}</a>
                  : <button type="button" disabled={off} onClick={onClick} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] text-text hover:bg-surface-3 disabled:opacity-40">{icon}{label}</button>;
              return (
                <div className="w-60 p-1">
                  {props.quickActions.length > 0 && has("quick_actions") && <>
                    <div className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-text-3 uppercase">Quick actions</div>
                    {props.quickActions.map((q) => <MI key={q.id} icon={<Zap className="h-3.5 w-3.5" />} label={q.name} off={editDisabled} onClick={async () => { close(); setError(null); const r = await runQuickActionAction(brand.id, q.id, [t.id]); if (!r.ok) setError(r.error); else if (r.data.failed) setError("The quick action could not be applied to this ticket."); else toast(`Quick action applied: ${q.name}`); router.refresh(); }} />)}
                    <div className="my-1 border-t border-border" />
                  </>}
                  {has("tasks") && <MI icon={<AlarmClock className="h-3.5 w-3.5" />} label="Set reminder" off={readOnly || closedCase} onClick={go({ kind: "reminder" })} />}
                  {has("tasks") && <MI icon={<ClipboardList className="h-3.5 w-3.5" />} label="Create task" off={readOnly || closedCase} onClick={go({ kind: "task" })} />}
                  {listRow?.post_key && <MI icon={<MessagesSquare className="h-3.5 w-3.5" />} label={`View all comments on this post${listRow.post_tickets > 1 ? ` (${listRow.post_tickets})` : ""}`} href={`/cx/inbox?brand=${brand.id}&view=all&post=${encodeURIComponent(listRow.post_key)}`} />}
                  {has("assign") && <MI icon={<UserPlus className="h-3.5 w-3.5" />} label="Assign with note / media" off={editDisabled} onClick={go({ kind: "assign" })} />}
                  {isAdmin && <MI icon={<NotebookPen className="h-3.5 w-3.5" />} label="Leave a note for the agent" onClick={go({ kind: "coach" })} />}
                  <div className="my-1 border-t border-border" />
                  {has("send_email") && <>
                    <MI icon={<ArrowUpRight className="h-3.5 w-3.5" />} label="Escalate via email" off={readOnly || closedCase} onClick={go({ kind: "escalate" })} />
                    <MI icon={<Forward className="h-3.5 w-3.5" />} label="Forward" off={readOnly || closedCase} onClick={go({ kind: "forward" })} />
                    <MI icon={<Mail className="h-3.5 w-3.5" />} label="Compose mail" off={readOnly || closedCase} onClick={go({ kind: "compose" })} />
                  </>}
                  <div className="my-1 border-t border-border" />
                  {has("link_merge") && <MI icon={<Plus className="h-3.5 w-3.5" />} label="New child ticket" off={readOnly || closedCase || !!detail.parent} onClick={go({ kind: "child" })} />}
                  {!has("link_merge") ? null : detail.parent
                    ? <MI icon={<Unlink className="h-3.5 w-3.5" />} label={`Unlink from #${detail.parent.number}`} off={readOnly || closedCase} onClick={async () => { close(); const r = await unlinkParentAction(brand.id, t.id); if (!r.ok) setError(r.error); else toast("Unlinked from the parent ticket"); router.refresh(); }} />
                    : <MI icon={<GitBranch className="h-3.5 w-3.5" />} label="Link to parent ticket" off={readOnly || closedCase || detail.children.length > 0} onClick={go({ kind: "parent" })} />}
                  {has("link_merge") && <MI icon={<GitMerge className="h-3.5 w-3.5" />} label="Merge tickets" off={editDisabled} onClick={go({ kind: "merge" })} />}
                  <div className="my-1 border-t border-border" />
                  <MI icon={<Download className="h-3.5 w-3.5" />} label="Download history (.txt)" href={`/api/cx/inbox/${t.id}/transcript?brand=${brand.id}`} />
                  <MI icon={<Download className="h-3.5 w-3.5" />} label="Download history (Excel)" href={`/api/cx/inbox/${t.id}/transcript?brand=${brand.id}&format=xlsx`} />
                  {/* A copy fit to send on: the messages only, with no private notes and no activity log (TQ-020). */}
                  <MI icon={<Download className="h-3.5 w-3.5" />} label="Download without private notes (.txt)" href={`/api/cx/inbox/${t.id}/transcript?brand=${brand.id}&notes=0`} />
                </div>
              );
            }}
          </Menu>
        </div>
        {live.lockedBy && !detail.locked && (
          <div className="flex w-full flex-wrap items-center gap-2 rounded-md bg-warning-soft px-2.5 py-1.5 text-[12.5px] text-warning-ink">
            <Lock className="h-3.5 w-3.5" /><span className="flex-1">{live.lockedBy.name} is working on this ticket. Replies and changes are paused for you to avoid double handling.</span>
            {!readOnly && <Button size="sm" onClick={() => takeover.current?.()}>Continue</Button>}
          </div>
        )}
        {!live.lockedBy && live.viewers.length > 0 && (
          <div className="flex w-full items-center gap-1.5 rounded-md bg-surface-2 px-2.5 py-1.5 text-[12.5px] text-text-2">
            <Eye className="h-3.5 w-3.5" />{live.viewers.map((o) => `${o.name} is ${o.typing ? "typing a reply" : "viewing"}`).join(" · ")}
          </div>
        )}
        {closedCase && !detail.locked && (
          <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-surface-2 px-2.5 py-1.5 text-[12.5px] text-text-2" role="status">
            <Lock className="h-3.5 w-3.5" />
            <span className="flex-1">{t.crm_status === "ignored" ? "Ignored" : "Closed"}: this case is closed. Reopen it to reply, add a note or make changes. A new message from the customer starts a new ticket.</span>
            {!reopenDisabled && canStatus("reopened") && <Button size="sm" variant="secondary" onClick={() => patch({ status: "reopened" })}>Reopen</Button>}
          </div>
        )}
        {detail.locked && <div className="flex w-full items-center gap-1.5 rounded-md bg-surface-2 px-2.5 py-1.5 text-[12.5px] text-text-2"><Lock className="h-3.5 w-3.5" />Locked: resolved more than {settings.lockDays} days ago. It can't be edited or reopened; a new customer message starts a new ticket.</div>}
        {error && <Callout tone="critical" className="w-full">{error}</Callout>}
      </div>

      <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
        {/* thread + composer */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {settings.publicPrivateTabs && (
            <div className="scroll-thin flex items-center gap-1 overflow-x-auto border-b border-border bg-surface px-3 py-1.5" role="tablist" aria-label="Messages">
              {([["all", "All", publicN + privateN], ["public", "Public messages", publicN], ["private", "Private messages", privateN]] as const).map(([id, label, n]) => (
                <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("shrink-0 rounded-md px-2.5 py-1 text-[12.5px] whitespace-nowrap", tab === id ? "bg-brand-soft font-medium text-link" : "text-text-2 hover:bg-surface-3")}>{label} <span className="text-text-3 tabular-nums">{n}</span></button>
              ))}
              {collapsedMode && tab !== "private" && <span className="ml-auto hidden text-[11.5px] text-text-3 sm:inline">Newest first</span>}
            </div>
          )}
          <div ref={threadRef} className="scroll-thin min-h-[120px] flex-1 space-y-3 overflow-y-auto bg-bg px-4 py-4">
            {items.length === 0 && <p className="py-8 text-center text-[13px] text-text-3">{tab === "private" ? "No private messages yet. Internal notes, escalations and child-ticket notes appear here." : "No messages."}</p>}
            {items.map((m, i) => (
              <Message
                chat={t.channel_kind === "livechat"}
                key={`${m.id}-${m.from_ticket ?? ""}`} m={m}
                sourceUrl={m.direction === "note" || m.from_ticket || (m.direction === "out" && m.delivery !== "sent") ? null : publicLink({ threadKey, mentionUrl: detail.mentions?.find((mention) => mention.url)?.url, postUrl: t.post_url, firstBody: detail.messages.find((message) => message.direction === "in")?.body, commentId: m.external_id })}
                align={prefs.align} brand={brand.id} ai={ai} lang={prefs.translateTo}
                collapsible={collapsedMode && m.direction !== "note"} defaultOpen={!collapsedMode || i === 0 || m.direction === "note"}
                replyTo={m.reply_to ? byId.get(m.reply_to) ?? null : null}
                mentionNames={(m.mentions ?? []).map(agentName).filter(Boolean)}
                onReply={m.direction === "in" && !disabled && (isEmail || (socialThread && !!m.external_id && !m.external_id.startsWith("tag:"))) ? () => setReplyTo(m) : undefined}
                onModerate={!m.from_ticket && !closedCase && commentActions(m, threadKey, canModerate).delete ? (a) => moderate(m, a) : undefined}
                manage={!readOnlyRole && !closedCase && !m.from_ticket ? { ...sentReplyActions(m, t.channel_kind, threadKey, { rights: props.replyRights, me: me.id, latest: m.id === lastSentId }), net, run: (a, text) => manageReply(m, a, text) } : undefined}
                bookmarked={bm.messages.includes(m.id)} onBookmark={m.from_ticket ? undefined : () => toggleBm(m.id)}
              />
            ))}
            {live.visitorTyping && <div className="text-[12px] text-text-3 italic">Visitor is typing…</div>}
          </div>
          <Composer
            brand={brand} me={me} detail={detail} agents={agents} canned={props.canned} ai={ai} settings={settings} hasSignature={props.hasSignature} fieldDefs={props.fieldDefs}
            disabled={disabled} replyTo={replyTo} onClearReplyTo={() => setReplyTo(null)} onTyping={() => { lastTyped.current = Date.now(); }}
          />
        </div>

        {/* properties */}
        <aside className="scroll-thin border-t border-border bg-surface px-4 py-3 xl:w-[300px] xl:shrink-0 xl:overflow-y-auto xl:border-t-0 xl:border-l" aria-label="Ticket properties">
          <div className="grid grid-cols-2 gap-2 xl:grid-cols-1">
            <Prop label="Status">
              <Select value={t.crm_status} disabled={reopenDisabled} onChange={(e) => patch({ status: e.target.value as CrmStatus })} className="h-8 text-[12.5px]" aria-label="Status">
                {["assigned", "responded"].includes(t.crm_status) && <option value={t.crm_status} disabled>{crmLabel(t.crm_status)}</option>}
                {(closedCase ? SETTABLE_STATUSES.filter((s) => s.id === t.crm_status || s.id === "reopened") : SETTABLE_STATUSES).filter((s) => s.id === t.crm_status || canStatus(s.id)).map((s) => <option key={s.id} value={s.id} title={s.hint}>{s.id === "reopened" && closedCase ? "Reopen" : s.label}</option>)}
              </Select>
            </Prop>
            <Prop label="Priority">
              <Select value={t.priority} disabled={editDisabled || !has("triage")} onChange={(e) => patch({ priority: e.target.value as typeof t.priority })} className="h-8 text-[12.5px]" aria-label="Priority">
                {["urgent", "high", "normal", "low"].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
              </Select>
            </Prop>
            <Prop label="Severity">
              <Select value={t.severity ?? ""} disabled={editDisabled || !has("triage")} onChange={(e) => patch({ severity: e.target.value || null })} className="h-8 text-[12.5px]" aria-label="Severity">
                <option value="">Not set</option>
                {[...new Set([...props.severities, ...(t.severity ? [t.severity] : [])])].map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
            </Prop>
            <Prop label={`Sentiment${(t as unknown as { sentiment_manual?: boolean }).sentiment_manual ? " (manual)" : ""}`}>
              <Select value={t.sentiment ?? ""} disabled={editDisabled || !has("triage")} onChange={(e) => e.target.value && patch({ sentiment: e.target.value as "positive" })} className="h-8 text-[12.5px]" aria-label="Sentiment">
                {!t.sentiment && <option value="">n/a</option>}
                {["positive", "neutral", "negative", "mixed"].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
              </Select>
            </Prop>
            <Prop label="Assignee">
              <div className="flex gap-1">
                <Select value={t.assignee_id ?? ""} disabled={editDisabled || !has("assign")} onChange={(e) => patch({ assignee_id: e.target.value || null })} className="h-8 min-w-0 flex-1 text-[12.5px]" aria-label="Assignee">
                  <option value="">Unassigned</option>
                  {assignableAgents(agents, me.id).map((a) => <option key={a.id} value={a.id}>{a.id === me.id ? `${a.name} (me)` : a.name}{a.role ? ` · ${a.role}` : ""}</option>)}
                </Select>
                {has("assign") && <button type="button" disabled={editDisabled} title="Assign with a note and media" onClick={() => setDialog({ kind: "assign" })} className="rounded-md border border-border-strong px-1.5 text-text-2 hover:bg-surface-3 disabled:opacity-40"><Paperclip className="h-3.5 w-3.5" /></button>}
              </div>
            </Prop>
            <Prop label="Team">
              <TeamInput value={t.team} teams={teams} disabled={editDisabled || !has("triage")} onSave={(v) => patch({ team: v })} />
            </Prop>
          </div>
          <Prop label="Tags" className="mt-2">
            <TagEditor tags={t.tags ?? []} disabled={editDisabled || !has("content_tags")} onAdd={(v) => patch({ addTags: [v] })} onRemove={(v) => patch({ removeTags: [v] })} />
          </Prop>

          <Section title={`Tasks${tasks.length ? ` (${tasks.filter((k) => !["done", "cancelled"].includes(k.status)).length} open)` : ""}`} action={!readOnly && !closedCase && has("tasks") && <SmallBtn onClick={() => setDialog({ kind: "task" })}><Plus className="h-3 w-3" />Task</SmallBtn>}>
            {tasks.length === 0 ? <p className="text-[12px] text-text-3">No tasks. Create one to follow up on this ticket.</p> : (
              <ul className="space-y-1">
                {tasks.map((k) => {
                  const ds = taskDueState(k);
                  const done = ["done", "cancelled"].includes(k.status);
                  return (
                    <li key={k.id} className="flex items-start gap-1.5 text-[12px]">
                      <input type="checkbox" checked={done} disabled={readOnly} onChange={async (e) => { const r = await updateTaskAction(brand.id, k.id, { status: e.target.checked ? "done" : "open" }); if (!r.ok) setError(r.error); router.refresh(); }} className="mt-0.5 h-3.5 w-3.5 accent-[var(--brand)]" aria-label={`Mark T-${k.number} done`} />
                      <div className="min-w-0 flex-1">
                        <Link href={`/cx/tasks?brand=${brand.id}&view=all&task=${k.id}`} className={cn("block truncate font-medium hover:underline", done ? "text-text-3 line-through" : "text-text")}>T-{k.number} {k.title}</Link>
                        <span className={cn("block", ds === "overdue" ? "text-critical-ink" : ds === "today" ? "text-warning-ink" : "text-text-3")} suppressHydrationWarning>
                          {taskStatusLabel(k.status)}{k.due_at ? ` · due ${dateTimeLabel(k.due_at)}` : ""}{k.assignee_name ? ` · ${k.assignee_name}` : ""}
                        </span>
                      </div>
                      {!readOnly && has("tasks") && <button className="rounded p-0.5 text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Edit task" onClick={() => setDialog({ kind: "task", existing: k })}><Pencil className="h-3 w-3" /></button>}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section title="Reminders" action={!readOnly && !closedCase && has("tasks") && <SmallBtn onClick={() => setDialog({ kind: "reminder" })}><Plus className="h-3 w-3" />Add</SmallBtn>}>
            {detail.reminders.length === 0 ? <p className="text-[12px] text-text-3">No reminders.</p> : (
              <ul className="space-y-1">
                {detail.reminders.map((r) => (
                  <li key={r.id} className="flex items-start gap-1.5 text-[12px]">
                    <AlarmClock className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", r.fired_at ? "text-text-3" : "text-warning-ink")} />
                    <div className="min-w-0 flex-1">
                      <span className={cn("font-medium", r.fired_at ? "text-text-3 line-through" : "text-text")} suppressHydrationWarning>{dateTimeLabel(r.remind_at)}</span>
                      {r.note && <span className="block truncate text-text-2">{r.note}</span>}
                      <span className="block text-text-3">{r.user_ids.map(agentName).filter(Boolean).join(", ")}</span>
                    </div>
                    {!readOnly && has("tasks") && <button className="rounded p-0.5 text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Edit reminder" onClick={() => setDialog({ kind: "reminder", existing: r })}><Pencil className="h-3 w-3" /></button>}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {(detail.parent || detail.children.length > 0) && (
            <Section title={detail.parent ? "Parent ticket" : `Child tickets (${detail.children.filter((c) => !["solved", "closed", "ignored"].includes(c.crm_status)).length} open)`} action={!detail.parent && !readOnly && !closedCase && has("link_merge") && <SmallBtn onClick={() => setDialog({ kind: "child" })}><Plus className="h-3 w-3" />Child</SmallBtn>}>
              <ul className="space-y-1">
                {(detail.parent ? [detail.parent] : detail.children).map((c) => (
                  <li key={c.id} className="flex items-center gap-1.5 text-[12px]">
                    <GitBranch className="h-3 w-3 shrink-0 text-text-3" />
                    <Link href={openTicket(c.id)} className="min-w-0 flex-1 truncate text-link hover:underline">#{c.number} {c.subject}</Link>
                    <StatusBadge status={c.crm_status} />
                  </li>
                ))}
              </ul>
              {!detail.parent && detail.children.some((c) => !["solved", "closed", "ignored"].includes(c.crm_status)) && <p className="mt-1 text-[11.5px] text-text-3">This ticket stays open until all child tickets are closed.</p>}
            </Section>
          )}

          <Section title="Classification & fields">
            {props.fieldDefs.length || props.tree.length ? (
              <FieldsPanel brand={brand.id} ticketId={t.id} defs={props.fieldDefs} tree={props.tree} values={detail.fields.values} classificationIds={detail.fields.classificationIds} disabled={editDisabled || !has("classify")} />
            ) : (
              <p className="text-[12px] text-text-3">No classification or custom fields defined yet. <Link href={`/cx/settings/fields?brand=${brand.id}`} className="text-link hover:underline">Set them up →</Link></p>
            )}
          </Section>

          {props.signals && (
            <Section title="Signals">
              <KeyValue label="Predicted CSAT">{props.signals.csat.known ? `${props.signals.csat.value.toFixed(1)} / 5` : "n/a"}</KeyValue>
              <KeyValue label="Churn risk"><Badge tone={props.signals.churn.level === "high" ? "critical" : props.signals.churn.level === "medium" ? "warning" : "good"}>{props.signals.churn.level} · {props.signals.churn.score}</Badge></KeyValue>
              <KeyValue label="Escalation likelihood"><Badge tone={props.signals.escalation.level === "high" ? "critical" : props.signals.escalation.level === "medium" ? "warning" : "good"}>{props.signals.escalation.level} · {props.signals.escalation.score}</Badge></KeyValue>
              {[...props.signals.churn.reasons, ...props.signals.escalation.reasons].length > 0 && <p className="mt-1 text-[11.5px] text-text-3">{[...new Set([...props.signals.churn.reasons, ...props.signals.escalation.reasons])].slice(0, 4).join(" · ")}</p>}
            </Section>
          )}

          <Section title="SLA">
            <SlaClockRow label="First response" c={sla.firstResponse} />
            <SlaClockRow label="Resolution" c={sla.resolution} />
            {t.first_response_at && <KeyValue label="Responded">{dateTimeLabel(t.first_response_at)}</KeyValue>}
          </Section>

          {ai && has("ai_summary") && (
            <Section title="AI summary" action={<SmallBtn onClick={async () => { setBusy("sum"); const r = await summarizeAction(brand.id, t.id); setBusy(null); if (r.ok) setSummary(r.data ?? "No summary returned."); else setError(r.error); }}><Sparkles className="h-3 w-3" />{busy === "sum" ? "Working…" : summary ? "Refresh" : "Summarise"}</SmallBtn>}>
              {summary ? <p className="text-[12.5px] whitespace-pre-wrap text-text">{summary}</p> : <p className="text-[12px] text-text-3">Summarise the thread: issue, actions so far, next step.</p>}
            </Section>
          )}

          <Section title="Details">
            <KeyValue label="CSAT">{t.csat == null ? <span className="text-text-3">not rated</span> : `${t.csat} / 5`}</KeyValue>
            <KeyValue label="Sentiment"><SentimentBadge sentiment={t.sentiment} /></KeyValue>
            <KeyValue label="Intent">{t.intent ? INTENTS[t.intent] ?? t.intent : "n/a"}</KeyValue>
            <KeyValue label="Language">{t.language?.toUpperCase() ?? "n/a"}</KeyValue>
            <KeyValue label="Created"><Ago iso={t.created_at} /></KeyValue>
            {(t as unknown as { reopen_count?: number }).reopen_count ? <KeyValue label="Reopened">{(t as unknown as { reopen_count: number }).reopen_count}×</KeyValue> : null}
            {detail.chat?.pageUrl && <KeyValue label="Chat page"><span className="block max-w-[160px] truncate" title={detail.chat.pageUrl}>{detail.chat.pageUrl.replace(/^https?:\/\//, "")}</span></KeyValue>}
          </Section>

          {detail.emails.length > 0 && (
            <Section title="Emails from this ticket">
              <ul className="space-y-1.5">
                {detail.emails.map((e) => (
                  <li key={e.id} className="text-[12px]">
                    <div className="flex items-center gap-1"><Badge tone={e.status === "failed" ? "critical" : e.kind === "escalate" ? "serious" : "neutral"}>{e.kind === "escalate" ? "Escalated" : e.kind === "forward" ? "Forwarded" : "Composed"}</Badge><Ago iso={e.created_at} className="text-text-3" /></div>
                    <div className="truncate text-text-2" title={e.to_addrs.join(", ")}>to {e.to_addrs.join(", ")}</div>
                    {e.status === "failed" && <div className="text-critical-ink">{e.error}</div>}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title="Customer">
            <div className="flex items-center gap-2 py-1">
              <Avatar name={t.contact_name || t.contact_email || "?"} />
              <div className="min-w-0 text-[12.5px]">
                {t.contact_id ? <Link href={`/cx/contacts/${t.contact_id}?brand=${brand.id}`} className="block truncate font-medium text-link hover:underline">{t.contact_name || "Unnamed"}</Link> : <span>Unknown</span>}
                <div className="truncate text-text-3">{t.contact_email ?? (t as unknown as { contact_phone?: string }).contact_phone ?? ""}</div>
              </div>
            </div>
            {(detail.related ?? []).length > 0 && (
              <ul className="mt-1 space-y-1">
                {(detail.related ?? []).map((r) => (
                  <li key={r.id} className="flex items-center gap-1.5 text-[12px]">
                    <ChannelIcon kind={r.channel_kind} className="text-text-3" />
                    <Link href={openTicket(r.id)} className="min-w-0 flex-1 truncate text-link hover:underline">#{r.number} {r.subject}</Link>
                    <span className="text-text-3">{statusLabel(r.status)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <TicketReviewPanel brand={brand.id} ticketId={t.id} review={detail.review ?? null} canReview={props.role === "owner" || props.role === "admin"} closed={["solved", "closed", "ignored"].includes(t.status)} />

          {(detail.events ?? []).length > 0 && (
            <Section title="Activity">
              <ul className="space-y-1.5">
                {(detail.events ?? []).slice(-15).reverse().map((e) => (
                  <li key={e.id} className="text-[12px] text-text-2"><span className="font-medium text-text">{e.actor}</span> {e.detail} <Ago iso={e.created_at} className="text-text-3" /></li>
                ))}
              </ul>
            </Section>
          )}
        </aside>
      </div>

      {dialog?.kind === "reminder" && <ReminderDialog brand={brand.id} ticketId={t.id} agents={agents} me={me} existing={dialog.existing} onClose={() => setDialog(null)} />}
      {dialog && (dialog.kind === "escalate" || dialog.kind === "forward" || dialog.kind === "compose") && <EmailDialog brand={brand.id} kind={dialog.kind} detail={detail} suggestions={props.emailSuggestions} settings={settings} hasEmail={props.hasEmail} hasSignature={props.hasSignature} onClose={() => setDialog(null)} />}
      {dialog?.kind === "assign" && <AssignDialog brand={brand.id} detail={detail} agents={agents} me={me} onClose={() => setDialog(null)} />}
      {dialog?.kind === "coach" && <CoachDialog brand={brand.id} detail={detail} onClose={() => setDialog(null)} />}
      {dialog?.kind === "child" && <ChildDialog brand={brand.id} detail={detail} agents={agents} onClose={() => setDialog(null)} onCreated={(id) => { setDialog(null); router.push(openTicket(id)); }} />}
      {dialog?.kind === "parent" && <ParentDialog brand={brand.id} detail={detail} onClose={() => setDialog(null)} />}
      {dialog?.kind === "task" && <TaskDialog brand={brand.id} agents={agents} tree={props.tree} me={me} ticket={dialog.existing ? null : { id: t.id, number: t.number, subject: t.subject }} existing={dialog.existing ?? null} onClose={() => setDialog(null)} />}
      {dialog?.kind === "merge" && <MergeDialog brand={brand.id} detail={detail} onClose={() => setDialog(null)} onDone={() => { setDialog(null); router.refresh(); }} />}
      {confirmDialog}
    </div>
  );
}

// ---------------------------------------------------------------- messages

function Links({ text }: { text: string }) {
  return <>{linkSegments(text).map((s, i) => (s.href ? <a key={i} href={s.href} target="_blank" rel="noreferrer noopener" className="text-link underline">{s.text}</a> : <span key={i}>{s.text}</span>))}</>;
}

/**
 * Message text with LinkedIn's highlights: tagged people and organizations in bold link colour (pages open on
 * LinkedIn), hashtags linking to LinkedIn's hashtag feed — the way LinkedIn itself shows them.
 */
function Body({ text: raw, rich: richIn }: { text: string; rich?: LinkedInSpan[] | null }) {
  // LinkedIn markup still in a stored message (saved before it was parsed): parse it here so it never shows raw.
  const parsed = !richIn?.length && hasLittleMarkup(raw) ? parseLittleText(raw) : null;
  const text = parsed?.text ?? raw;
  const rich = parsed?.spans ?? richIn;
  const spans = (rich ?? []).filter((s) => s.start >= 0 && s.start + s.length <= text.length).sort((a, b) => a.start - b.start);
  if (!spans.length) return <Links text={text} />;
  const out: React.ReactNode[] = [];
  let at = 0;
  spans.forEach((s, i) => {
    if (s.start < at) return;
    if (s.start > at) out.push(<Links key={`t${i}`} text={text.slice(at, s.start)} />);
    const label = text.slice(s.start, s.start + s.length);
    const href = s.kind === "hashtag" ? `https://www.linkedin.com/feed/hashtag/${encodeURIComponent(s.tag.toLowerCase())}/` : mentionHref(s.urn);
    out.push(href
      ? <a key={`s${i}`} href={href} target="_blank" rel="noreferrer noopener" className="font-semibold text-link hover:underline">{label}</a>
      : <span key={`s${i}`} className="font-semibold text-link" title={s.kind === "mention" ? s.urn : undefined}>{label}</span>);
    at = s.start + s.length;
  });
  if (at < text.length) out.push(<Links key="end" text={text.slice(at)} />);
  return <>{out}</>;
}

type ManageReply = { edit: boolean; delete: boolean; net: string; run: (action: "edit" | "delete", text?: string) => Promise<boolean> };

function Message({ chat, m, sourceUrl, align, brand, ai, lang, collapsible, defaultOpen, replyTo, mentionNames, onReply, bookmarked, onBookmark, onModerate, manage }: { chat?: boolean; m: Item; sourceUrl: string | null; align: "split" | "left"; brand: string; ai: boolean; lang: string; collapsible: boolean; defaultOpen: boolean; replyTo: MessageRow | null; mentionNames: string[]; onReply?: () => void; bookmarked?: boolean; onBookmark?: () => void; onModerate?: (action: "hide" | "unhide" | "delete") => void; manage?: ManageReply }) {
  const [open, setOpen] = useState(defaultOpen);
  const canTranslate = useFeatures()("translate");
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saveEdit = async () => {
    if (!manage || editing === null || saving) return;
    setSaving(true);
    const ok = await manage.run("edit", editing);
    setSaving(false);
    if (ok) setEditing(null);
  };
  const [tr, setTr] = useState<string | null>(null);
  const [trBusy, setTrBusy] = useState(false);
  const out = m.direction === "out", note = m.direction === "note";
  const right = align === "split" && (out || note);
  if (collapsible && !open)
    return (
      <div className="flex w-full items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 hover:bg-surface-2">
        <button type="button" onClick={() => setOpen(true)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-3" />
          <span className="shrink-0 text-[12.5px] font-medium text-text">{m.author_name || (out ? "Agent" : "Customer")}</span>
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-text-3">{m.body.replace(/\s+/g, " ").slice(0, 160)}</span>
          {(m.attachments ?? []).length > 0 && <Paperclip className="h-3 w-3 shrink-0 text-text-3" />}
        </button>
        <Ago iso={m.created_at} absolute href={sourceUrl} className="shrink-0 text-[11.5px] text-text-3" />
      </div>
    );
  return (
    <div className={cn("flex gap-2", right ? "justify-end" : "justify-start")}>
      <div className={cn("min-w-0 rounded-lg border px-3 py-2", collapsible ? "w-full" : "max-w-[85%]", note ? "border-warning/40 bg-warning-soft" : out ? "border-link/20 bg-brand-soft" : "border-border bg-surface")}>
        <div className="mb-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-text-3">
          {collapsible && <button type="button" onClick={() => setOpen(false)} className="-ml-1 rounded p-0.5 hover:bg-surface-3" aria-label="Collapse"><ChevronDown className="h-3.5 w-3.5" /></button>}
          <span className="font-medium text-text-2">{m.author_name || (out ? "Agent" : "Customer")}</span>
          {note && <span className="inline-flex items-center gap-0.5 text-warning-ink"><Lock className="h-3 w-3" />{m.from_ticket ? `Note from #${m.from_ticket}` : "Private"}</span>}
          <Ago iso={m.created_at} absolute href={sourceUrl} />
          {onBookmark && <button type="button" onClick={onBookmark} className={cn("inline-flex items-center gap-0.5 hover:underline", bookmarked ? "text-link" : "text-text-3")} aria-label={bookmarked ? "Remove message bookmark" : "Bookmark message"} title={bookmarked ? "Bookmarked" : "Bookmark this message"}>{bookmarked ? <BookmarkCheck className="h-3 w-3" /> : <Bookmark className="h-3 w-3" />}{bookmarked ? "Saved" : ""}</button>}
          {onReply && <button type="button" onClick={onReply} className="inline-flex items-center gap-0.5 text-link hover:underline"><CornerDownRight className="h-3 w-3" />Reply to this</button>}
          {m.moderation === "hidden" && <span className="rounded bg-warning-soft px-1 text-warning-ink">Hidden on the platform</span>}
          {m.moderation === "deleted" && <span className="rounded bg-critical-soft px-1 text-critical-ink">{chat ? "Deleted from the chat" : "Deleted on the platform"}</span>}
          {onModerate && <button type="button" onClick={() => onModerate(m.moderation === "hidden" ? "unhide" : "hide")} className="text-link hover:underline" title="Hide or show this comment for everyone except its author and their friends">{m.moderation === "hidden" ? "Unhide" : "Hide"}</button>}
          {onModerate && <button type="button" onClick={() => onModerate("delete")} className="text-critical-ink hover:underline">Delete</button>}
          {m.edited_at && m.moderation !== "deleted" && <span title={`Edited ${dateTimeLabel(m.edited_at)}`}>Edited</span>}
          {manage?.edit && editing === null && <button type="button" onClick={() => setEditing(m.body)} className="inline-flex items-center gap-0.5 text-link hover:underline" title={`Change this reply on ${manage.net}`}><Pencil className="h-3 w-3" />Edit</button>}
          {manage?.delete && editing === null && <button type="button" onClick={() => manage.run("delete")} className="text-critical-ink hover:underline" title={`Remove this reply from ${manage.net}`}>Delete</button>}
          {ai && m.direction === "in" && canTranslate && (
            <button type="button" disabled={trBusy} onClick={async () => { if (tr) return setTr(null); setTrBusy(true); const r = await translateMessageAction(brand, m.id, lang); setTrBusy(false); setTr(r.ok ? r.data ?? "No translation returned." : r.error); }} className="inline-flex items-center gap-0.5 text-link hover:underline">
              <Languages className="h-3 w-3" />{trBusy ? "Translating…" : tr ? "Hide translation" : `Translate`}
            </button>
          )}
        </div>
        {replyTo && <div className="mb-1 border-l-2 border-border-strong pl-2 text-[12px] text-text-3">↪ {replyTo.author_name}: {replyTo.body.slice(0, 100)}</div>}
        {editing !== null ? (
          <div className="mt-1 space-y-1.5">
            <Textarea value={editing} onChange={(e) => setEditing(e.target.value)} rows={3} autoFocus aria-label="Edit reply" className="min-w-[260px] text-[13.5px]"
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void saveEdit(); } if (e.key === "Escape") setEditing(null); }} />
            <div className="flex items-center justify-end gap-2">
              <span className="mr-auto text-[11.5px] text-text-3">Updates the reply on {manage?.net} too.</span>
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
              <Button size="sm" variant="primary" onClick={saveEdit} loading={saving} disabled={!editing.trim() || editing.trim() === m.body.trim()}>Save</Button>
            </div>
          </div>
        ) : (
          <div className={cn("text-[13.5px] break-words whitespace-pre-wrap text-text [overflow-wrap:anywhere]", m.moderation === "deleted" && m.direction === "out" && "text-text-3 line-through")}>{m.body ? <Body text={m.body} rich={m.rich} /> : <span className="text-text-3 italic">(no text)</span>}</div>
        )}
        {tr && <div className="mt-1.5 border-t border-border pt-1.5 text-[13px] whitespace-pre-wrap text-text-2"><span className="text-[11px] text-text-3 uppercase">{lang}</span><br />{tr}</div>}
        {mentionNames.length > 0 && <div className="mt-1 text-[11.5px] text-text-3">Notified: {mentionNames.join(", ")}</div>}
        {(m.attachments ?? []).length > 0 && <Attachments list={m.attachments} />}
        {out && (
          <div className={cn("mt-1 flex items-center gap-1 text-[11px]", m.delivery === "failed" ? "text-critical-ink" : m.delivery === "sent" ? "text-good-ink" : "text-text-3")}>
            {m.delivery === "failed" ? <AlertTriangle className="h-3 w-3" /> : m.delivery === "sent" ? <Check className="h-3 w-3" /> : null}
            {m.delivery === "sent" ? `Sent${m.delivery_error ? ` — ${m.delivery_error}` : ""}` : m.delivery === "failed" ? `Failed: ${m.delivery_error ?? ""}` : `Stored only${m.delivery_error ? ` — ${m.delivery_error}` : ""}`}
          </div>
        )}
      </div>
    </div>
  );
}

function Attachments({ list }: { list: Attachment[] }) {
  // Images preview for everyone; other files open (or save) only with "Download attachments".
  const canSave = useFeatures()("download_attachments");
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {list.map((a, i) =>
        a.url && a.type?.startsWith("image/") ? (
          <a key={i} href={a.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded border border-border bg-surface" title={a.name}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.url} alt={a.name ?? "image"} className="h-20 max-w-[160px] object-cover" loading="lazy" />
          </a>
        ) : (
          <span key={i} className="inline-flex items-center gap-1 rounded border border-border bg-surface px-1.5 py-0.5 text-[11.5px] text-text-2">
            {a.url ? <FileText className="h-3 w-3" /> : <Paperclip className="h-3 w-3" />}
            {a.url && canSave ? <a href={a.url} target="_blank" rel="noreferrer" className="text-link">{a.name ?? a.type}</a> : a.name ?? a.type}
            {a.size ? ` · ${fmtSize(a.size)}` : ""}
          </span>
        ),
      )}
    </div>
  );
}

// ---------------------------------------------------------------- sidebar bits

function Prop({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="mb-1 text-[11.5px] font-medium tracking-wide text-text-3 uppercase">{label}</div>
      {children}
    </div>
  );
}
function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mt-3 border-t border-border pt-2.5">
      <div className="mb-1 flex items-center justify-between gap-2"><span className="text-[11.5px] font-medium tracking-wide text-text-3 uppercase">{title}</span>{action}</div>
      {children}
    </div>
  );
}
const SmallBtn = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => <button type="button" onClick={onClick} className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11.5px] text-link hover:bg-surface-3">{children}</button>;

function TeamInput({ value, teams, onSave, disabled }: { value: string | null; teams: string[]; onSave: (v: string | null) => void; disabled?: boolean }) {
  const [v, setV] = useState(value ?? "");
  useEffect(() => setV(value ?? ""), [value]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if ((v.trim() || null) !== value) onSave(v.trim() || null); }}>
      <Input list="cx-teams" disabled={disabled} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if ((v.trim() || null) !== value) onSave(v.trim() || null); }} placeholder="No team" className="h-8 text-[12.5px]" aria-label="Team" />
      <datalist id="cx-teams">{teams.map((t) => <option key={t} value={t} />)}</datalist>
    </form>
  );
}

function TagEditor({ tags, onAdd, onRemove, disabled }: { tags: string[]; onAdd: (t: string) => void; onRemove: (t: string) => void; disabled?: boolean }) {
  const [v, setV] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-1">
      {(tags ?? []).map((t, i) => (
        <span key={`${t}-${i}`} className="inline-flex items-center gap-0.5 rounded bg-surface-3 py-0.5 pr-0.5 pl-1.5 text-[12px] text-text-2">
          {t}{!disabled && <button onClick={() => onRemove(t)} className="rounded p-0.5 hover:bg-surface-2 hover:text-text" aria-label={`Remove tag ${t}`}><X className="h-3 w-3" /></button>}
        </span>
      ))}
      {!disabled && (
        <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) { onAdd(v.trim()); setV(""); } }}>
          <Input value={v} onChange={(e) => setV(e.target.value)} placeholder="+ add tag" className="h-7 w-24 text-[12px]" aria-label="Add tag" />
        </form>
      )}
    </div>
  );
}

function MergeDialog({ brand, detail, onClose, onDone }: { brand: string; detail: TicketDetail; onClose: () => void; onDone: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [numbers, setNumbers] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const candidates = (detail.related ?? []).filter((r) => r.status !== "closed");
  const nums = numbers.split(/[\s,#]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const merge = async () => {
    if (busy || (!picked.size && !nums.length)) return;
    setBusy(true);
    setError(null);
    const r = await mergeAction(brand, detail.ticket.id, [...picked], nums);
    setBusy(false);
    if (r.ok) { toast(`Tickets merged into #${detail.ticket.number}`); onDone(); } else setError(r.error);
  };
  return (
    <Dialog open onClose={onClose} title={`Merge into #${detail.ticket.number}`} error={error} onSubmit={merge}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={busy} disabled={busy || (!picked.size && !nums.length)}><Send className="h-3.5 w-3.5" />Merge</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="text-[12.5px] text-text-2">Messages of the selected tickets move into this ticket; those tickets are closed and tagged “merged”.</p>
        {candidates.length > 0 ? (
          <div>
            <div className="mb-1 text-text-2">Other open tickets from this customer</div>
            {candidates.map((r) => (
              <label key={r.id} className="flex items-center gap-2 py-1">
                <Checkbox checked={picked.has(r.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} />
                <ChannelIcon kind={r.channel_kind} className="text-text-3" />#{r.number} {r.subject} <span className="text-text-3">({statusLabel(r.status)})</span>
              </label>
            ))}
          </div>
        ) : <p className="text-text-3">This customer has no other open tickets.</p>}
        <div>
          <label className="mb-1 block text-text-2" htmlFor="merge-n">Or ticket numbers</label>
          <Input id="merge-n" value={numbers} onChange={(e) => setNumbers(e.target.value)} placeholder="e.g. 12, 15" />
        </div>
      </div>
    </Dialog>
  );
}
