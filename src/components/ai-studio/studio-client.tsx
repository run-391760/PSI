"use client";

import { Check, FileText, Plus, ScanText, Sparkles, Trash2, Wand2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { analyzeAction, approveAction, deleteDocAction, humanizeAction } from "@/app/(app)/ai-detector/actions";
import { DETECT_DISCLAIMER, DETECT_LABELS, type DetectResult, type DetectLabel } from "@/lib/ai-studio/detect";
import type { ContentFlag, FlagSeverity } from "@/lib/ai-studio/quality";
import type { AiDoc, AiDocSummary } from "@/lib/ai-studio/store";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Callout } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/input";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const DETECT_TONE: Record<DetectResult["label"], Tone> = { human: "good", ai: "critical", mixed: "warning", unsure: "neutral", too_short: "neutral", not_checked: "neutral" };
const FLAG_TONE: Record<FlagSeverity, Tone> = { critical: "critical", warn: "warning", info: "info", good: "good" };
const labelShort = (l: DetectLabel | null) => (l ? DETECT_LABELS[l].title : null);

export function StudioClient({ docs, doc, aiOn }: { docs: AiDocSummary[]; doc: AiDoc | null; aiOn: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [title, setTitle] = useState(doc?.title ?? "");
  const [text, setText] = useState(doc?.original ?? "");
  const [instructions, setInstructions] = useState(doc?.instructions ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"analyze" | "humanize" | "approve" | null>(null);

  // The open document is the source of truth once saved; local text drives a fresh/edited draft.
  const edited = !doc || text !== doc.original || title !== doc.title;

  const run = (kind: "analyze" | "humanize" | "approve", fn: () => Promise<{ ok: boolean; error?: string; data?: unknown }>, after?: (data: AiDoc) => void) => {
    setError(null);
    setBusy(kind);
    start(async () => {
      try {
        const res = await fn();
        if (!res.ok) setError(res.error ?? "Something went wrong.");
        else if (after && res.data) after(res.data as AiDoc);
      } finally {
        setBusy(null);
      }
    });
  };

  const analyze = () =>
    run("analyze", () => analyzeAction({ id: doc?.id, title, text }), (d) => {
      if (d.id === doc?.id) router.refresh();
      else router.push(`/ai-detector?doc=${d.id}`);
    });
  const humanizeIt = () => run("humanize", () => humanizeAction({ id: doc!.id, instructions }), () => router.refresh());
  const approve = (approve: boolean) => run("approve", () => approveAction({ id: doc!.id, approve }), () => router.refresh());
  const newDoc = () => { setTitle(""); setText(""); setInstructions(""); setError(null); router.push("/ai-detector"); };
  const remove = (id: string) => {
    if (!window.confirm("Delete this document and its analysis? This cannot be undone.")) return;
    start(async () => {
      await deleteDocAction(id);
      if (doc?.id === id) newDoc();
      else router.refresh();
    });
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      {/* Saved documents */}
      <aside className="space-y-2">
        <Button variant="secondary" size="sm" className="w-full" onClick={newDoc}><Plus className="h-4 w-4" />New check</Button>
        <div className="rounded-lg border border-border bg-surface">
          {docs.length === 0 ? (
            <p className="px-3 py-4 text-[12.5px] text-text-3">No saved checks yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {docs.map((d) => (
                <li key={d.id} className={cn("group flex items-center gap-2 px-3 py-2", d.id === doc?.id && "bg-surface-3")}>
                  <button onClick={() => router.push(`/ai-detector?doc=${d.id}`)} className="min-w-0 flex-1 text-left">
                    <span className="flex items-center gap-1.5 truncate text-[13px] font-medium text-text">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-text-3" />
                      <span className="truncate">{d.title || "Untitled"}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-text-3">
                      {d.status === "approved" && <Badge tone="good">Approved</Badge>}
                      {labelShort(d.label as DetectLabel) ?? "Not analysed"} · {timeAgo(d.updatedAt)}
                    </span>
                  </button>
                  <button onClick={() => remove(d.id)} aria-label="Delete" className="shrink-0 text-text-3 opacity-0 hover:text-critical-ink group-hover:opacity-100"><Trash2 className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Workspace */}
      <div className="min-w-0 space-y-4">
        {error && <Callout tone="critical">{error}</Callout>}

        <Card>
          <CardHeader title="Content" description="Paste or write the draft, then run the check." />
          <CardBody className="space-y-3">
            <Field label="Title (optional)" htmlFor="ai-title"><Input id="ai-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. BBA admissions page" /></Field>
            <Field label="Content" htmlFor="ai-text">
              <Textarea id="ai-text" value={text} onChange={(e) => setText(e.target.value)} rows={12} placeholder="Paste the article or section here…" className="font-mono text-[12.5px]" />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={analyze} loading={busy === "analyze"} disabled={pending || !text.trim()}>
                <ScanText className="h-4 w-4" />{doc && !edited ? "Re-run check" : "Check content"}
              </Button>
              {doc && edited && <span className="text-[12px] text-text-3">Edited since last check — re-run to update.</span>}
            </div>
          </CardBody>
        </Card>

        {doc?.detector && !edited && <Analysis detector={doc.detector} checks={doc.checks} />}

        {doc && !edited && (
          <Card>
            <CardHeader
              title="Humanizer"
              description="Rewrite for clarity and a natural tone. Facts, numbers and names are preserved; anything uncertain becomes a [bracketed placeholder]. Shown as a preview — nothing is applied automatically."
            />
            <CardBody className="space-y-3">
              {!aiOn && <Callout tone="warning">Connect an AI key (Anthropic, OpenAI, Gemini or Sarvam) in Settings → Integrated apps to use the humanizer.</Callout>}
              <Field label="Extra instruction (optional)" htmlFor="ai-instr"><Input id="ai-instr" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. keep it under 300 words; formal tone" disabled={!aiOn} /></Field>
              <Button variant="primary" onClick={humanizeIt} loading={busy === "humanize"} disabled={!aiOn || pending}>
                <Wand2 className="h-4 w-4" />{doc.humanized ? "Rewrite again" : "Humanize"}
              </Button>

              {doc.humanized && (
                <div className="space-y-3 pt-1">
                  <div className="grid gap-3 md:grid-cols-2">
                    <Panel title="Before" body={doc.original} />
                    <Panel title="After" body={doc.humanized} tone />
                  </div>
                  {doc.changes.length > 0 && (
                    <div>
                      <h4 className="mb-1 text-[12.5px] font-semibold text-text">What changed</h4>
                      <ul className="space-y-1">
                        {doc.changes.map((c, i) => (
                          <li key={i} className="flex items-start gap-2 text-[12.5px] text-text-2">
                            <Badge tone="neutral">{c.type}</Badge>
                            <span>{c.note}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                    {doc.status === "approved" ? (
                      <>
                        <Badge tone="good"><Check className="h-3 w-3" />Approved{doc.approvedBy ? ` by ${doc.approvedBy}` : ""}</Badge>
                        <Button variant="ghost" size="sm" onClick={() => approve(false)} loading={busy === "approve"} disabled={pending}>Unapprove</Button>
                      </>
                    ) : (
                      <Button variant="secondary" onClick={() => approve(true)} loading={busy === "approve"} disabled={pending}><Check className="h-4 w-4" />Approve this version</Button>
                    )}
                  </div>
                </div>
              )}
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}

function Analysis({ detector, checks }: { detector: DetectResult; checks: ContentFlag[] }) {
  const info = DETECT_LABELS[detector.label];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader title="AI-writing hint" description={`${detector.metrics.words} words analysed`} />
        <CardBody className="space-y-3">
          <div className="flex items-center gap-2">
            <Badge tone={DETECT_TONE[detector.label]} className="h-6 px-2 text-[12.5px]"><Sparkles className="h-3.5 w-3.5" />{info.title}</Badge>
            {detector.band && <span className="text-[12px] text-text-3">{detector.band} confidence</span>}
          </div>
          <Callout tone="info">{DETECT_DISCLAIMER}</Callout>
          <ul className="space-y-1 text-[12.5px] text-text-2">
            {detector.reasons.map((r, i) => <li key={i} className="flex gap-2"><span className="text-text-3">•</span><span>{r}</span></li>)}
          </ul>
          <details className="text-[12px] text-text-3">
            <summary className="cursor-pointer select-none">Details</summary>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
              <dt>Avg sentence length</dt><dd className="text-right tabular-nums">{detector.metrics.avgSentenceWords} words</dd>
              <dt>Sentence-length variety</dt><dd className="text-right tabular-nums">{detector.metrics.burstiness}</dd>
              <dt>Vocabulary variety</dt><dd className="text-right tabular-nums">{detector.metrics.lexicalDiversity}</dd>
              <dt>Generic AI phrases</dt><dd className="text-right tabular-nums">{detector.metrics.clicheHits.length}</dd>
              <dt>Formal connectors / 1k words</dt><dd className="text-right tabular-nums">{detector.metrics.connectivePer1k}</dd>
            </dl>
          </details>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Content & SEO checks" description="Originality, thin content and AI-search readiness" />
        <CardBody>
          <ul className="space-y-2">
            {checks.map((f) => (
              <li key={f.id} className="flex items-start gap-2">
                <Badge tone={FLAG_TONE[f.severity]}>{f.severity === "good" ? "OK" : f.severity}</Badge>
                <div>
                  <div className="text-[13px] font-medium text-text">{f.title}</div>
                  <div className="text-[12.5px] text-text-2">{f.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}

function Panel({ title, body, tone }: { title: string; body: string; tone?: boolean }) {
  return (
    <div className={cn("rounded-md border p-3", tone ? "border-good/40 bg-good-soft/30" : "border-border bg-surface-2")}>
      <div className="mb-1 text-[11.5px] font-semibold tracking-wide text-text-3 uppercase">{title}</div>
      <p className="max-h-80 overflow-auto text-[12.5px] whitespace-pre-wrap text-text-2">{body}</p>
    </div>
  );
}
