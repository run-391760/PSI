"use client";

import { toast } from "@/components/ui/toast";
import { CommentFrom } from "./comment-from";
import { AtSign, BookOpen, Braces, CornerDownRight, Languages, Link2, Lock, MessageSquareText, Mic, MicOff, Send, Sparkles, SpellCheck, StickyNote, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { aiRewriteAction, cannedUsedAction, replyAction, searchLinkedInPeopleAction, suggestLinkedInTagsAction } from "@/app/(app)/cx/inbox/actions";
import { groundedReplyAction } from "@/app/(app)/cx/ask/actions";
import type { KbHit } from "@/lib/cx/insights/kb";
import { Button } from "@/components/ui/button";
import { Dialog, Menu } from "@/components/ui/dialog";
import { Callout } from "@/components/ui/feedback";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import type { FieldDef } from "@/lib/cx/admin/fields";
import { BUILTIN_PLACEHOLDERS, crmLabel, fillTemplate, statusActions, type CrmStatus, type InboxSettings } from "@/lib/cx/inbox/model";
import type { Agent, Canned, MessageRow, TicketDetail } from "@/lib/cx/inbox/store";
import { dateTimeLabel } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FLOATING_STYLE, useFloating } from "@/components/ui/floating";
import { PersonAvatar, PersonHover, type PersonLike } from "./person-card";
import { usePrefs } from "./prefs";
import { AttachButton, PendingFiles, useUploads } from "./ticket-dialogs";
import { ChannelIcon, channelLabel } from "./ui";

const SENDS = new Set(["email", "livechat", "webform"]);
type Speech = { lang: string; continuous: boolean; interimResults: boolean; start: () => void; stop: () => void; onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error?: string }) => void) | null };

/** A clear message for a browser speech-recognition error code (null when the user just stopped). */
function dictationError(code?: string): string | null {
  if (code === "aborted") return null;
  if (code === "not-allowed" || code === "service-not-allowed") return "Microphone access is blocked. Click the padlock (or settings icon) left of the address bar, allow the microphone for this site, then try again.";
  if (code === "no-speech") return "No speech was heard. Click Dictate and start speaking straight away.";
  if (code === "audio-capture") return "No microphone was found. Connect or enable one and try again.";
  if (code === "network") return "Dictation needs an internet connection (the browser sends the audio to its speech service).";
  if (code === "language-not-supported") return "Dictation doesn't support your browser's language. Change the browser language to English and try again.";
  return "Dictation stopped. Try again.";
}

export type ComposerProps = {
  brand: { id: string; name: string };
  me: { id: string; name: string };
  detail: TicketDetail;
  agents: Agent[];
  canned: Canned[];
  ai: boolean;
  settings: InboxSettings;
  hasSignature: boolean;
  fieldDefs: FieldDef[];
  disabled: string | null;
  replyTo: MessageRow | null;
  onClearReplyTo: () => void;
  onTyping: () => void;
};

export function Composer(p: ComposerProps) {
  const { brand, me, detail, settings } = p;
  const t = detail.ticket;
  const router = useRouter();
  const { prefs } = usePrefs();
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const [text, setText] = useState("");
  const [status, setStatus] = useState<CrmStatus | "">("");
  const [signature, setSignature] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [mention, setMention] = useState<{ q: string; start: number } | null>(null);
  const [listening, setListening] = useState(false);
  const [sources, setSources] = useState<KbHit[] | null>(null);
  const recRef = useRef<Speech | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const uploads = useUploads(brand.id);
  const canSend = SENDS.has(t.channel_kind) || ["whatsapp", "facebook", "instagram", "linkedin", "discord", "discourse", "telegram"].includes(t.channel_kind);
  const isEmail = t.channel_kind === "email" || t.channel_kind === "webform";
  // Comment / mention / tag threads on Facebook and Instagram are answered in public on the post.
  const threadKey = (t as unknown as { external_thread_id?: string | null }).external_thread_id ?? "";
  const publicReply = /^(fbc|fbp|fbr|igc|igm|lic\||lip\|)/.test(threadKey);
  // Private replies (DM to the commenter) exist for Facebook/Instagram comments only.
  const privateOk = /^(fbc|igc):/.test(threadKey) || /^igm:[^:]+:.+/.test(threadKey);
  const [privateReply, setPrivateReply] = useState(false);
  // LinkedIn public replies: tag people from the brand's LinkedIn people ("@" picker or AI suggestion).
  const linkedinTagging = t.channel_kind === "linkedin" && /^(lic|lip)\|/.test(threadKey);
  const [tagged, setTagged] = useState<PersonLike[]>([]);
  // "Comment from": the brand's profiles on this network that post a public reply (received-on profile by default;
  // LinkedIn pages tagged in the thread listed next). The first ticked posts first, the others post the same reply.
  const fromKinds = ["facebook", "instagram", "linkedin"];
  const canPickFrom = publicReply && fromKinds.includes(t.channel_kind) && !!t.channel_id;
  const [fromIds, setFromIds] = useState<string[]>(t.channel_id ? [t.channel_id] : []);
  const taggedUrns = useMemo(() => [...new Set(detail.messages.flatMap((m) => ((m as { rich?: { kind: string; urn?: string }[] | null }).rich ?? []).filter((x) => x.kind === "mention" && x.urn).map((x) => x.urn!)))], [detail.messages]);
  const [liQuery, setLiQuery] = useState<{ q: string; start: number } | null>(null);
  const [liPeople, setLiPeople] = useState<PersonLike[]>([]);
  useEffect(() => {
    if (!liQuery) return setLiPeople([]);
    const h = setTimeout(async () => { const r = await searchLinkedInPeopleAction(brand.id, liQuery.q); if (r.ok) setLiPeople(r.data); }, 180);
    return () => clearTimeout(h);
  }, [liQuery, brand.id]);
  const pickPerson = (person: PersonLike) => {
    if (!liQuery) return;
    const end = liQuery.start + 1 + liQuery.q.length;
    setText(`${text.slice(0, liQuery.start)}@${person.name} ${text.slice(end)}`);
    setTagged((x) => (x.some((y) => y.urn === person.urn) ? x : [...x, person]));
    setLiQuery(null);
    requestAnimationFrame(() => taRef.current?.focus());
  };
  const suggestTags = async () => {
    setBusy("tags"); setError(null); setNotice(null);
    const r = await suggestLinkedInTagsAction(brand.id, t.id);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setText(r.data.comment); setTagged(r.data.mentions); setMode("reply");
    if (!r.data.mentions.length) setNotice("No one in LinkedIn People fits this post closely, so the draft tags nobody.");
  };
  const [speechOk, setSpeechOk] = useState(false);
  useEffect(() => { const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }; setSpeechOk(!!(w.SpeechRecognition || w.webkitSpeechRecognition)); }, []);
  useEffect(() => { if (p.replyTo) setMode("reply"); }, [p.replyTo]);
  useEffect(() => () => recRef.current?.stop(), []);

  const vars = { name: t.contact_name, ticket: t.number, brand: brand.name, agent: me.name, fields: detail.fields.values, contact: (t as unknown as { contact_attributes?: Record<string, string> }).contact_attributes ?? {} };
  const insert = (s: string) => {
    const ta = taRef.current;
    if (!ta) return setText((x) => x + s);
    const a = ta.selectionStart ?? text.length, b = ta.selectionEnd ?? text.length;
    const next = text.slice(0, a) + s + text.slice(b);
    setText(next);
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(a + s.length, a + s.length); });
  };
  const mentionList = useMemo(() => (mention ? p.agents.filter((a) => a.id !== me.id && `${a.name} ${a.email}`.toLowerCase().includes(mention.q.toLowerCase())).slice(0, 6) : []), [mention, p.agents, me.id]);
  const pickMention = (a: Agent) => {
    if (!mention) return;
    const end = mention.start + 1 + mention.q.length;
    const next = `${text.slice(0, mention.start)}@${a.name} ${text.slice(end)}`;
    setText(next); setMention(null);
    requestAnimationFrame(() => taRef.current?.focus());
  };
  const needStatus = mode === "reply" && settings.requireStatusOnReply && !status;

  const send = async () => {
    if ((!text.trim() && !uploads.files.length) || busy || p.disabled || uploads.busy) return;
    if (needStatus) return setError("Choose the status to send with this reply.");
    setBusy("send"); setError(null); setNotice(null);
    // Only people still written as "@Name" in the final text are tagged.
    const mentions = linkedinTagging && mode === "reply" ? tagged.filter((x) => text.includes(`@${x.name}`)).map(({ name, urn }) => ({ name, urn })) : [];
    const r = await replyAction(brand.id, t.id, { mentions, asChannelId: canPickFrom && fromIds[0] && fromIds[0] !== t.channel_id ? fromIds[0] : null, alsoChannelIds: canPickFrom && !privateReply ? fromIds.slice(1) : [], body: text, note: mode === "note", status: mode === "reply" ? status || null : null, attachmentIds: uploads.ids, replyToId: mode === "reply" ? p.replyTo?.id ?? null : null, signature: isEmail && p.hasSignature ? signature : false, privateReply: mode === "reply" && privateOk && privateReply });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    if (r.data.delivery === "failed") setError(`Not delivered: ${r.data.note}`);
    else if (r.data.note) setNotice(r.data.note);
    if (r.data.delivery !== "failed") toast(mode === "note" ? "Note added" : privateReply ? "Private reply sent" : publicReply ? "Comment posted" : "Reply sent");
    setText(""); setStatus(""); setPrivateReply(false); setTagged([]); uploads.clear(); p.onClearReplyTo();
    router.refresh();
  };
  const ai = async (kind: "grammar" | "translate" | "suggest" | "custom", lang?: string) => {
    setBusy(kind); setError(null);
    // Your own instruction: rewrites the current draft, or drafts a reply that follows it.
    if (kind === "custom") {
      const g = await groundedReplyAction(brand.id, t.id, { instruction: lang ?? "", draft: text });
      setBusy(null);
      if (!g.ok) return setError(g.error);
      if (!g.data.text) return setError(g.data.ai ? "The AI provider returned nothing. Try again." : "Connect an AI key to use AI drafting.");
      setText(g.data.text); setMode("reply");
      return;
    }
    if (kind === "suggest" && linkedinTagging && mode === "reply") {
      // LinkedIn: one draft in the brand's voice that greets the author and tags the PU people closest to the post.
      const r = await suggestLinkedInTagsAction(brand.id, t.id, { allowNoCandidates: true });
      if (r.ok && r.data.comment) {
        setBusy(null);
        setText(r.data.comment); setTagged(r.data.mentions); setMode("reply");
        if (!r.data.mentions.length) setNotice("No one in LinkedIn People fits this post closely, so the draft tags nobody. Add departments and notes in Settings → LinkedIn People.");
        return;
      }
    }
    if (kind === "suggest") {
      const g = await groundedReplyAction(brand.id, t.id);
      setBusy(null);
      if (!g.ok) return setError(g.error);
      setSources(g.data.sources);
      if (!g.data.text) return setError(g.data.ai ? "The AI provider returned nothing. Try again." : "Connect an AI key to draft replies; related articles are listed below.");
      setText(g.data.text); setMode("reply");
      return;
    }
    const r = await aiRewriteAction(brand.id, kind, text, lang);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    if (!r.data) return setError("The AI provider returned nothing. Try again.");
    setText(r.data);
  };
  const dictate = () => {
    if (listening) { recRef.current?.stop(); return; }
    const W = window as unknown as { SpeechRecognition?: new () => Speech; webkitSpeechRecognition?: new () => Speech };
    const R = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!R) return setError("Dictation isn't supported in this browser. Use Chrome or Edge (or Safari on a Mac).");
    const rec = new R();
    rec.lang = navigator.language || "en-US"; rec.continuous = true; rec.interimResults = false;
    rec.onresult = (e) => {
      let s = "";
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) s += e.results[i][0].transcript;
      if (s) setText((x) => (x && !/\s$/.test(x) ? `${x} ` : x) + s.trim());
    };
    rec.onend = () => setListening(false);
    rec.onerror = (e) => { setListening(false); const m = dictationError(e?.error); if (m) setError(m); };
    recRef.current = rec;
    rec.start(); setListening(true);
  };
  const customPlaceholders = p.fieldDefs.filter((d) => d.scope === "ticket" && !d.hidden && !d.encrypted);
  const attrKeys = Object.keys(vars.contact);
  // Suggestion lists float in the top layer next to the reply box: the composer scrolls (it is capped in height),
  // so a list positioned inside it would be cut off.
  const liListRef = useRef<HTMLUListElement>(null);
  const mentionListRef = useRef<HTMLUListElement>(null);
  useFloating(!!liQuery && liPeople.length > 0, taRef, liListRef, { prefer: "above", maxHeight: 340 });
  useFloating(!!mention && mentionList.length > 0, taRef, mentionListRef, { prefer: "above", maxHeight: 300 });

  return (
    // At most 60% of the conversation's height (laptops at 100% zoom): extra content scrolls inside and the status /
    // Send row sticks to the bottom, so Send is always on screen.
    <div className="scroll-thin max-h-[60%] shrink-0 overflow-y-auto border-t border-border bg-surface px-3 pt-3 print:hidden">
      <div className="mb-2 flex flex-wrap items-center gap-1">
        <button onClick={() => { setMode("reply"); setPrivateReply(false); }} className={cn("inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12.5px]", mode === "reply" && !privateReply ? "bg-brand-soft font-medium text-link" : "text-text-2 hover:bg-surface-3")} title={publicReply ? "Public comment on the post" : "Reply to the customer"}><MessageSquareText className="h-3.5 w-3.5" />{publicReply ? "Comment" : "Reply"}</button>
        {privateOk && <button onClick={() => { setMode("reply"); setPrivateReply(true); }} className={cn("inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12.5px]", mode === "reply" && privateReply ? "bg-brand-soft font-medium text-link" : "text-text-2 hover:bg-surface-3")} title="Private reply: a DM to the commenter (Meta allows one per comment, within 7 days)"><Lock className="h-3.5 w-3.5" />Private reply</button>}
        <button onClick={() => setMode("note")} className={cn("inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12.5px]", mode === "note" ? "bg-warning-soft font-medium text-warning-ink" : "text-text-2 hover:bg-surface-3")}><StickyNote className="h-3.5 w-3.5" />Note</button>
        <div className="ml-auto flex flex-wrap items-center gap-0.5">
          {p.ai ? (
            <Menu floating align="right" trigger={() => <span className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3"><Sparkles className="h-3.5 w-3.5" />{busy && ["grammar", "translate", "suggest", "custom"].includes(busy) ? "Working…" : "AI"}</span>}>
              {(close) => (
                <div className="scroll-thin max-h-[60vh] w-72 overflow-y-auto p-1 text-[12.5px]">
                  <AskAi hasDraft={!!text.trim()} onAsk={(instruction) => { close(); ai("custom", instruction); }} />
                  <div className="my-1 border-t border-border" />
                  <AiItem icon={<Sparkles className="h-3.5 w-3.5" />} label="Suggest a reply" onClick={() => { close(); ai("suggest"); }} />
                  <AiItem icon={<SpellCheck className="h-3.5 w-3.5" />} label="Fix spelling & grammar" disabled={!text.trim()} onClick={() => { close(); ai("grammar"); }} />
                  <AiItem icon={<Languages className="h-3.5 w-3.5" />} label={`Translate to ${t.language && t.language !== "en" ? `customer language (${t.language.toUpperCase()})` : prefs.translateTo}`} disabled={!text.trim()} onClick={() => { close(); ai("translate", t.language && t.language !== "en" ? `the language with code "${t.language}"` : prefs.translateTo); }} />
                  {["Spanish", "French", "Hindi", "Arabic", "Portuguese"].map((l) => <AiItem key={l} icon={<Languages className="h-3.5 w-3.5 opacity-50" />} label={`Translate to ${l}`} disabled={!text.trim()} onClick={() => { close(); ai("translate", l); }} />)}
                </div>
              )}
            </Menu>
          ) : (
            <span className="hidden items-center gap-1 px-1 text-[11.5px] text-text-3 xl:inline-flex" title="Set an AI key (Anthropic, OpenAI, Gemini or Sarvam) on the server"><Sparkles className="h-3.5 w-3.5" />Connect an AI key for AI helpers</span>
          )}
          {speechOk && <button type="button" onClick={dictate} className={cn("inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] hover:bg-surface-3", listening ? "bg-critical-soft text-critical-ink" : "text-text-2")} title={listening ? "Stop dictation" : "Dictate (speech to text)"}>{listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}<span className="hidden md:inline">{listening ? "Stop" : "Dictate"}</span></button>}
          <AttachButton uploads={uploads} />
          <button type="button" onClick={() => setLinkOpen(true)} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3" title="Insert hyperlink"><Link2 className="h-3.5 w-3.5" /><span className="hidden sm:inline">Link</span></button>
          <Menu floating align="right" trigger={() => <span className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3" title="Insert placeholder"><Braces className="h-3.5 w-3.5" /><span className="hidden md:inline">Fields</span></span>}>
            {(close) => (
              <div className="scroll-thin max-h-72 w-64 overflow-y-auto p-1 text-[12.5px]">
                <div className="px-2 py-1 text-[11px] font-medium text-text-3 uppercase">Ticket</div>
                {BUILTIN_PLACEHOLDERS.map((x) => <PlaceholderItem key={x.key} label={x.label} code={`{{${x.key}}}`} onPick={(c) => { insert(c); close(); }} />)}
                <div className="px-2 pt-2 pb-1 text-[11px] font-medium text-text-3 uppercase">Custom fields</div>
                {customPlaceholders.length ? customPlaceholders.map((d) => <PlaceholderItem key={d.id} label={d.label} code={`{{field.${d.key}}}`} onPick={(c) => { insert(c); close(); }} />) : <div className="px-2 py-1 text-text-3">None defined yet (Settings → Fields).</div>}
                {attrKeys.length > 0 && <div className="px-2 pt-2 pb-1 text-[11px] font-medium text-text-3 uppercase">Contact attributes</div>}
                {attrKeys.map((k) => <PlaceholderItem key={k} label={k} code={`{{contact.${k}}}`} onPick={(c) => { insert(c); close(); }} />)}
              </div>
            )}
          </Menu>
          {linkedinTagging && mode === "reply" && p.ai && (
            <button type="button" onClick={suggestTags} disabled={!!busy} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3 disabled:opacity-60" title="Draft a comment that appreciates the post and tags relevant PU people from LinkedIn People">
              <AtSign className="h-3.5 w-3.5" />{busy === "tags" ? "Suggesting…" : "Suggest people to tag"}
            </button>
          )}
          <CannedPicker canned={p.canned} brand={brand.id} onPick={(c) => { setText((x) => (x ? `${x}\n\n` : "") + fillTemplate(c.body, vars)); cannedUsedAction(brand.id, c.id); }} />
          <button type="button" onClick={async () => { setBusy("kb"); const g = await groundedReplyAction(brand.id, t.id); setBusy(null); if (g.ok) setSources(g.data.sources); else setError(g.error); }} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3" title="Knowledge base articles related to this ticket"><BookOpen className="h-3.5 w-3.5" /><span className="hidden md:inline">{busy === "kb" ? "Searching…" : "KB"}</span></button>
        </div>
      </div>
      {linkedinTagging && mode === "reply" && tagged.some((x) => text.includes(`@${x.name}`)) && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[12px] text-text-3">
          <span>Tagging on LinkedIn:</span>
          {tagged.filter((x) => text.includes(`@${x.name}`)).map((x) => (
            <PersonHover key={x.urn} p={x}>
            <span tabIndex={0} className="inline-flex items-center gap-1 rounded-full bg-brand-soft py-0.5 pr-2 pl-0.5 font-medium text-link">
              <PersonAvatar p={x} size={20} />
              {x.name}
              <button type="button" onClick={() => { setText((v) => v.replace(`@${x.name}`, x.name)); setTagged((v) => v.filter((y) => y.urn !== x.urn)); }} aria-label={`Don't tag ${x.name}`} className="rounded-full hover:bg-surface-3"><X className="h-3 w-3" /></button>
            </span>
            </PersonHover>
          ))}
        </div>
      )}
      {p.replyTo && mode === "reply" && (
        <div className="mb-2 flex items-center gap-1.5 rounded-md bg-surface-2 px-2.5 py-1.5 text-[12px] text-text-2">
          <CornerDownRight className="h-3.5 w-3.5 shrink-0" /><span className="min-w-0 flex-1 truncate">Replying to {p.replyTo.author_name || "the customer"}’s {isEmail ? "email" : "comment"} of {dateTimeLabel(p.replyTo.created_at)}: “{p.replyTo.body.slice(0, 80)}”</span>
          <button onClick={p.onClearReplyTo} className="rounded p-0.5 hover:bg-surface-3" aria-label="Cancel reply-to"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {/*
        Which identity the reply goes out as. A brand runs several pages on one platform -- two LinkedIn
        organizations here, plus Facebook and Instagram -- and the ticket header names the page only in
        passing. An agent about to answer as the wrong university page has no other warning.
      */}
      {mode === "reply" && canSend && canPickFrom && !privateReply && (
        <CommentFrom brand={brand.id} kind={t.channel_kind} defaultId={t.channel_id!} value={fromIds} onChange={setFromIds} preferUrns={taggedUrns} />
      )}
      {mode === "reply" && canSend && (
        <p className="mb-2 flex flex-wrap items-center gap-1.5 text-[12px] text-text-3">
          <ChannelIcon kind={t.channel_kind} className="h-3.5 w-3.5" />
          <span>
            Replying as{" "}
            <span className="font-medium text-text-2">{fromIds.length > 1 ? `${fromIds.length} profiles` : t.channel_name || channelLabel(t.channel_kind)}</span>
            {privateReply ? " · privately to the commenter" : publicReply ? " · publicly on the post" : ""}
          </span>
        </p>
      )}
      {mode === "reply" && !canSend && <p className="mb-2 text-[12px] text-text-3">{channelLabel(t.channel_kind)} has no reply integration: your reply is saved on this ticket only (marked “stored”). Respond on the original post{(detail.mentions ?? []).some((m) => m.url) ? " via View mention" : ""}.</p>}
      {mode === "reply" && t.channel_kind === "webform" && <p className="mb-2 text-[12px] text-text-3">Web form replies go by email to {t.contact_email ?? "the customer"} through your email channel.</p>}
      <div className="relative">
        <Textarea
          ref={taRef}
          value={text}
          disabled={!!p.disabled}
          onChange={(e) => {
            setText(e.target.value);
            p.onTyping();
            const pos = e.target.selectionStart ?? e.target.value.length;
            const m = mode === "note" ? /(^|\s)@([\w.-]{0,30})$/.exec(e.target.value.slice(0, pos)) : null;
            setMention(m ? { q: m[2], start: pos - m[2].length - 1 } : null);
            // LinkedIn names have spaces: "@Riya Sh" keeps searching until a name is picked.
            const li = linkedinTagging && mode === "reply" ? /(^|\s)@([\p{L}][\p{L} .'-]{0,38})?$/u.exec(e.target.value.slice(0, pos)) : null;
            setLiQuery(li ? { q: li[2] ?? "", start: pos - (li[2] ?? "").length - 1 } : null);
          }}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (files.length) { e.preventDefault(); uploads.upload(files.map((f, i) => (f.name && f.name !== "image.png" ? f : new File([f], `screenshot-${Date.now()}-${i}.${(f.type.split("/")[1] || "png").replace("jpeg", "jpg")}`, { type: f.type })))); }
          }}
          onKeyDown={(e) => {
            if (mention && mentionList.length && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); pickMention(mentionList[0]); return; }
            if (liQuery && liPeople.length && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); pickPerson(liPeople[0]); return; }
            if (e.key === "Escape") { setMention(null); setLiQuery(null); }
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            if (e.metaKey || e.ctrlKey || (prefs.enterToSend && !e.shiftKey)) { e.preventDefault(); send(); }
          }}
          rows={3}
          placeholder={p.disabled ? p.disabled : mode === "note" ? "Internal note — only your team sees this. Type @ to mention a teammate." : `${publicReply && !privateReply ? "Public reply on the post, visible to everyone" : privateReply ? "Private message to the commenter" : `Reply to ${t.contact_name || "the customer"}`}…  (${prefs.enterToSend ? "Enter to send, Shift+Enter for a new line" : "⌘/Ctrl + Enter to send"}; paste screenshots)`}
          className={cn("text-[13.5px]", mode === "note" && "bg-warning-soft/40")}
          aria-label={mode === "note" ? "Internal note" : "Reply"}
        />
        {liQuery && liPeople.length > 0 && (
          <ul ref={liListRef} popover="manual" style={FLOATING_STYLE} className="scroll-thin w-96 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-md border border-border bg-surface p-1 text-text shadow-card" role="listbox" aria-label="Tag a person on LinkedIn">
            {liPeople.map((x) => (
              <li key={x.urn}>
                <button type="button" onMouseDown={(e) => { e.preventDefault(); pickPerson(x); }} className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-surface-3">
                  <PersonAvatar p={x} size={32} badge />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-medium text-text">{x.name}</span>
                    {(x.department || x.notes || !!x.tags?.length) && <span className="block truncate text-[11.5px] text-text-2">{[x.department, x.tags?.join(", "), x.notes].filter(Boolean).join(" · ")}</span>}
                    {x.context?.[0] && <span className="block truncate text-[11px] text-text-3">{x.context[0]}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {mention && mentionList.length > 0 && (
          <ul ref={mentionListRef} popover="manual" style={FLOATING_STYLE} className="scroll-thin w-64 overflow-y-auto overscroll-contain rounded-md border border-border bg-surface p-1 text-text shadow-card" role="listbox" aria-label="Mention a teammate">
            {mentionList.map((a) => (
              <li key={a.id}><button type="button" onMouseDown={(e) => { e.preventDefault(); pickMention(a); }} className="block w-full rounded px-2 py-1 text-left text-[12.5px] hover:bg-surface-3"><span className="font-medium text-text">{a.name}</span> <span className="text-text-3">{a.email}</span></button></li>
            ))}
          </ul>
        )}
      </div>
      <PendingFiles uploads={uploads} />
      {sources && (
        <div className="mt-2 rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-[12px]">
          <div className="mb-1 flex items-center justify-between text-text-3"><span>Knowledge base sources</span><button onClick={() => setSources(null)} className="rounded p-0.5 hover:bg-surface-3" aria-label="Hide sources"><X className="h-3 w-3" /></button></div>
          {sources.length === 0 ? <p className="text-text-3">No related articles. <Link href={`/cx/knowledge?brand=${brand.id}`} className="text-link hover:underline">Add articles →</Link></p> : (
            <ul className="space-y-1">
              {sources.map((s) => (
                <li key={s.id} className="flex items-start gap-1.5">
                  <BookOpen className="mt-0.5 h-3 w-3 shrink-0 text-text-3" />
                  <span className="min-w-0 flex-1"><a href={s.url} target="_blank" rel="noreferrer" className="font-medium text-link hover:underline">{s.title}</a> <span className="text-text-3">{s.snippet}</span></span>
                  <button type="button" onClick={() => insert(`[${s.title}](${s.url.startsWith("http") ? s.url : `${location.origin}${s.url}`})`)} className="shrink-0 text-link hover:underline">Insert link</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && <Callout tone="critical" className="mt-2">{error}</Callout>}
      {notice && <Callout tone="warning" className="mt-2">{notice}</Callout>}
      <div className="sticky bottom-0 z-10 -mx-3 mt-2 flex flex-wrap items-center justify-end gap-2 border-t border-border/60 bg-surface px-3 py-2">
        {mode === "reply" && isEmail && p.hasSignature && (
          <label className="mr-auto flex items-center gap-1.5 text-[12px] text-text-2"><input type="checkbox" checked={signature} onChange={(e) => setSignature(e.target.checked)} className="accent-brand" />Signature</label>
        )}
        {mode === "reply" && (
          <Select value={status} onChange={(e) => setStatus(e.target.value as CrmStatus | "")} className={cn("h-8 w-auto text-[12.5px]", needStatus && "border-warning")} aria-label="Status after sending">
            <option value="">{settings.requireStatusOnReply ? "Choose status (required)…" : `Keep status (${crmLabel(t.crm_status === "new" ? "open" : t.crm_status)})`}</option>
            {statusActions(t.crm_status).map((s) => <option key={s.id} value={s.id}>Then: {s.label}</option>)}
          </Select>
        )}
        <Button variant="primary" onClick={send} loading={busy === "send"} disabled={!!p.disabled || busy === "send" || (!text.trim() && !uploads.files.length) || uploads.busy || needStatus}>
          {mode === "note" ? <><Lock className="h-3.5 w-3.5" />Add note</> : <>{busy !== "send" && <Send className="h-3.5 w-3.5" />}Send</>}
        </Button>
      </div>
      {linkOpen && <LinkDialog selected={taRef.current ? text.slice(taRef.current.selectionStart, taRef.current.selectionEnd) : ""} onClose={() => setLinkOpen(false)} onInsert={(s) => { setLinkOpen(false); insert(s); }} />}
    </div>
  );
}

function PlaceholderItem({ label, code, onPick }: { label: string; code: string; onPick: (c: string) => void }) {
  return <button type="button" onClick={() => onPick(code)} className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left hover:bg-surface-3"><span className="truncate text-text">{label}</span><code className="shrink-0 text-[11px] text-text-3">{code}</code></button>;
}
function AiItem({ icon, label, onClick, disabled }: { icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" disabled={disabled} onClick={onClick} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-text hover:bg-surface-3 disabled:opacity-40">{icon}{label}</button>;
}

function LinkDialog({ selected, onClose, onInsert }: { selected: string; onClose: () => void; onInsert: (s: string) => void }) {
  const [label, setLabel] = useState(selected);
  const [url, setUrl] = useState("https://");
  const ok = /^https?:\/\/[^\s]+\.[^\s]+/.test(url);
  return (
    <Dialog open onClose={onClose} size="sm" title="Insert link" description="Shown as a clickable link in email; chat and social channels get the text and URL."
      onSubmit={() => ok && onInsert(label.trim() ? `[${label.trim().replace(/[[\]]/g, "")}](${url.trim()})` : url.trim())}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" disabled={!ok}>Insert</Button></>}>
      <div className="space-y-3">
        <Field label="Text" htmlFor="ln-t"><Input id="ln-t" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Track your order" autoFocus={!selected} /></Field>
        <Field label="URL" htmlFor="ln-u"><Input id="ln-u" value={url} onChange={(e) => setUrl(e.target.value)} type="url" autoFocus={!!selected} /></Field>
      </div>
    </Dialog>
  );
}

function CannedPicker({ canned, onPick, brand }: { canned: Canned[]; onPick: (c: Canned) => void; brand: string }) {
  const [q, setQ] = useState("");
  const list = useMemo(() => canned.filter((c) => !q || `${c.title} ${c.shortcut} ${c.body}`.toLowerCase().includes(q.toLowerCase())), [canned, q]);
  return (
    <Menu floating align="right" trigger={() => <span className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3"><MessageSquareText className="h-3.5 w-3.5" /><span className="hidden sm:inline">Canned</span></span>}>
      {(close) => (
        <div className="w-72 p-1">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search responses" className="mb-1 h-7 text-[12.5px]" aria-label="Search canned responses" autoFocus />
          <div className="scroll-thin max-h-64 overflow-y-auto">
            {list.map((c) => (
              <button key={c.id} onClick={() => { onPick(c); close(); }} className="block w-full rounded px-2 py-1.5 text-left hover:bg-surface-3">
                <div className="text-[12.5px] font-medium text-text">{c.title}{c.shortcut && <span className="ml-1 font-normal text-text-3">/{c.shortcut}</span>}</div>
                <div className="truncate text-[11.5px] text-text-3">{c.body}</div>
              </button>
            ))}
            {list.length === 0 && <div className="px-2 py-2 text-[12px] text-text-3">No canned responses{canned.length ? " match" : " yet"}.</div>}
          </div>
          <Link href={`/cx/settings/automation?brand=${brand}#canned`} className="mt-1 block border-t border-border px-2 pt-1.5 text-[12px] text-link hover:underline">Manage canned responses →</Link>
        </div>
      )}
    </Menu>
  );
}

/** Type what the AI should do ("shorter", "more formal", "mention the scholarship"), or pick a quick instruction. */
export function AskAi({ hasDraft, onAsk }: { hasDraft: boolean; onAsk: (instruction: string) => void }) {
  const [v, setV] = useState("");
  const quick = hasDraft ? ["Make it shorter", "More formal", "Warmer and more personal", "Add a thank-you", "Simpler English"] : ["Short and warm", "Formal and detailed", "Congratulate them"];
  return (
    <div className="space-y-1.5 p-1.5">
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onAsk(v.trim()); }} className="flex gap-1">
        <input value={v} onChange={(e) => setV(e.target.value)} autoFocus placeholder={hasDraft ? "Tell AI how to change the draft…" : "Tell AI what to write…"} aria-label="Instruction for AI"
          className="h-7 min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-2 text-[12.5px] text-text outline-none focus:border-link" maxLength={500} />
        <button type="submit" disabled={!v.trim()} className="inline-flex h-7 items-center rounded-md bg-brand px-2 text-[12px] font-medium text-white disabled:opacity-50">Go</button>
      </form>
      <div className="flex flex-wrap gap-1">
        {quick.map((q) => <button key={q} type="button" onClick={() => onAsk(q)} className="rounded-full border border-border px-2 py-0.5 text-[11.5px] text-text-2 hover:bg-surface-3">{q}</button>)}
      </div>
    </div>
  );
}
