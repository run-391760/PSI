"use client";

import { AlertTriangle, Check, ChevronDown, FileText, History, Plus, ScanText, ShieldCheck, Sparkles, Trash2, Wand2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { analyzeAction, approveAction, deleteDocAction, humanizeAction } from "@/app/(app)/ai-detector/actions";
import { DETECT_DISCLAIMER, DETECT_LABELS, type DetectLabel } from "@/lib/ai-studio/detect";
import type { EnsembleResult } from "@/lib/ai-studio/ensemble";
import type { OriginalityResult } from "@/lib/ai-studio/originality";
import type { ContentFlag, FlagSeverity } from "@/lib/ai-studio/quality";
import type { AiDoc, AiDocSummary } from "@/lib/ai-studio/store";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Callout } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/input";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import "./studio.css";

const DETECT_TONE: Record<DetectLabel, Tone> = { human: "good", ai: "critical", mixed: "warning", unsure: "neutral", too_short: "neutral", not_checked: "neutral" };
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
    <div className="ai-studio-board space-y-5">
      <div className="min-w-0 space-y-4">
        {error && <Callout tone="critical">{error}</Callout>}

        <Card className="ai-studio-editor-card">
          <CardHeader title="Check your content" description="Paste your draft below to check its writing style, originality and SEO readiness."
            actions={<Button variant="secondary" size="sm" onClick={newDoc}><Plus className="h-[18px] w-[18px]" />New check</Button>} />
          <CardBody className="space-y-4">
            <Field label="Content to check" htmlFor="ai-text">
              <Textarea id="ai-text" value={text} onChange={(e) => setText(e.target.value)} rows={18} placeholder="Paste or write your content here…" className="ai-studio-editor" />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-text-3">
              <span aria-live="polite">{text.trim() ? text.trim().split(/\s+/u).length.toLocaleString() : 0} words<span className="mx-2" aria-hidden>·</span>{text.length.toLocaleString()} characters</span>
              {doc && edited && <span>Edited since last check — re-run to update.</span>}
            </div>
            <div className="ai-studio-editor-actions">
              <Field label="Title (optional)" htmlFor="ai-title"><Input id="ai-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Give this check a name" /></Field>
              <Button variant="primary" onClick={analyze} loading={busy === "analyze"} disabled={pending || !text.trim()}>
                <ScanText className="h-[18px] w-[18px]" />{doc && !edited ? "Re-run check" : "Check content"}
              </Button>
            </div>
          </CardBody>
        </Card>

        {doc?.detector && !edited && <Analysis detector={doc.detector} checks={doc.checks} originality={doc.originality} />}

        {doc && !edited && (
          <Card>
            <CardHeader
              title="Humanizer"
              description="Rewrite for clarity and natural tone. Protected by a fact guard (every number, date, name and link must survive) and an articulation guard (must be equal or better on every writing dimension). A failing guard withholds the rewrite."
            />
            <CardBody className="space-y-3">
              {!aiOn && <Callout tone="warning">Connect an AI key (Anthropic, OpenAI, Gemini or Sarvam) in Settings → Integrated apps to use the humanizer.</Callout>}
              <Field label="Extra instruction (optional)" htmlFor="ai-instr"><Input id="ai-instr" value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. keep it under 300 words; formal tone" disabled={!aiOn} /></Field>
              <Button variant="primary" onClick={humanizeIt} loading={busy === "humanize"} disabled={!aiOn || pending}>
                <Wand2 className="h-4 w-4" />{doc.humanized ? "Rewrite again" : "Humanize"}
              </Button>

              {doc.humanized && <HumanizerResult doc={doc} onApprove={approve} busy={busy === "approve"} pending={pending} />}
            </CardBody>
          </Card>
        )}
      </div>
      <aside aria-label="Saved checks">
        <details className="group/history rounded-2xl border border-border bg-surface">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-4 text-[14px] font-semibold text-text [&::-webkit-details-marker]:hidden">
            <History className="h-[18px] w-[18px] text-text-3" />Saved checks
            <span className="rounded-full bg-surface-3 px-2 py-0.5 text-[12px] text-text-2">{docs.length}</span>
            <ChevronDown className="ml-auto h-[18px] w-[18px] text-text-3 transition-transform group-open/history:rotate-180" />
          </summary>
          <div className="max-h-[360px] overflow-y-auto border-t border-border">
            {docs.length === 0 ? (
              <p className="px-3 py-4 text-[12.5px] text-text-3">No saved checks yet.</p>
            ) : (
              <ul className="grid gap-2 p-3 md:grid-cols-2 xl:grid-cols-3">
                {docs.map((d) => (
                  <li key={d.id} data-selected={d.id === doc?.id || undefined} className={cn("group flex items-center gap-2 rounded-xl border border-border px-3 py-3", d.id === doc?.id && "bg-surface-3")}>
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
                    <button onClick={() => remove(d.id)} aria-label="Delete" className="shrink-0 text-text-3 hover:text-critical-ink sm:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"><Trash2 className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
      </aside>
    </div>
  );
}

function Analysis({ detector, checks, originality }: { detector: EnsembleResult; checks: ContentFlag[]; originality: OriginalityResult | null }) {
  const info = DETECT_LABELS[detector.label];
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader title="AI-writing verdict" description={`${detector.metrics.words} words · ${detector.engine === "licensed" ? "licensed detectors" : "style heuristic"}`} />
          <CardBody className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={DETECT_TONE[detector.label]} className="h-6 px-2 text-[12.5px]"><Sparkles className="h-3.5 w-3.5" />{info.title}</Badge>
              {detector.band && <span className="text-[12px] text-text-3">{detector.band} confidence</span>}
              {detector.abstained && <Badge tone="neutral">abstained</Badge>}
            </div>
            {detector.providers.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[11.5px] text-text-3">Sources:</span>
                {detector.providers.map((p) => (
                  <Badge key={p.name} tone={p.label === "ai" ? "critical" : p.label === "human" ? "good" : "warning"}>{p.name}: {p.label}</Badge>
                ))}
              </div>
            )}
            <Callout tone="info">{DETECT_DISCLAIMER}</Callout>
            <ul className="space-y-1 text-[12.5px] text-text-2">
              {detector.reasons.map((r, i) => <li key={i} className="flex gap-2"><span className="text-text-3">•</span><span>{r}</span></li>)}
            </ul>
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

      {originality && (
        <Card>
          <CardHeader title="External originality (plagiarism)" description={originality.available ? `${originality.provider}${originality.matchedPercent != null ? ` · ${Math.round(originality.matchedPercent)}% matched` : ""}` : "Not checked"} />
          <CardBody>
            {!originality.available ? (
              <Callout tone="info">{originality.note}</Callout>
            ) : originality.matches.length === 0 ? (
              <p className="text-[12.5px] text-text-2">No external matches found. {originality.note}</p>
            ) : (
              <>
                <p className="mb-2 text-[12px] text-text-3">{originality.note}</p>
                <ul className="space-y-1.5">
                  {originality.matches.map((m, i) => (
                    <li key={i} className="flex items-center justify-between gap-2 text-[12.5px]">
                      <a href={m.url} target="_blank" rel="noreferrer" className="truncate text-link hover:underline">{m.title || m.url}</a>
                      {m.percent != null && <Badge tone="warning">{Math.round(m.percent)}%</Badge>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </CardBody>
        </Card>
      )}
    </>
  );
}

function HumanizerResult({ doc, onApprove, busy, pending }: { doc: AiDoc; onApprove: (a: boolean) => void; busy: boolean; pending: boolean }) {
  const blocked = doc.humanizeStatus === "blocked";
  const guard = doc.factGuard;
  const art = doc.articulation;
  return (
    <div className="space-y-3 pt-1">
      {blocked ? (
        <Callout tone="critical" title="Rewrite withheld — needs a person">
          The rewrite changed a fact or wasn't clearly better, so it can't be approved. Fix the original or edit by hand, then re-run.
        </Callout>
      ) : (
        <Callout tone="good" title="Passed the fact & articulation guards">Facts preserved and equal-or-better on every writing dimension.</Callout>
      )}

      {guard && guard.violations.length > 0 && (
        <div>
          <h4 className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold text-text"><AlertTriangle className="h-3.5 w-3.5 text-critical-ink" />Fact guard ({guard.violations.length})</h4>
          <ul className="space-y-1">
            {guard.violations.map((v, i) => (
              <li key={i} className="flex items-start gap-2 text-[12.5px] text-text-2">
                <Badge tone={v.severity === "critical" ? "critical" : "warning"}>{v.kind}</Badge>
                <span>{v.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {art?.available && art.dims.length > 0 && (
        <details className="text-[12px] text-text-3">
          <summary className="flex cursor-pointer items-center gap-1.5 select-none"><ShieldCheck className="h-3.5 w-3.5" />Articulation {art.pass ? "passed" : "regressed"} — per-dimension scores</summary>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1">
            {art.dims.map((d) => (
              <div key={d.id} className="flex items-center justify-between gap-2">
                <dt className={cn(d.regressed && "text-critical-ink")}>{d.label}</dt>
                <dd className="tabular-nums">{d.before} → <span className={cn("font-medium", d.after > d.before ? "text-good-ink" : d.regressed ? "text-critical-ink" : "")}>{d.after}</span></dd>
              </div>
            ))}
          </dl>
        </details>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <Panel title="Before" body={doc.original} />
        <Panel title={blocked ? "After (withheld)" : "After"} body={doc.humanized ?? ""} tone={!blocked} muted={blocked} />
      </div>

      {doc.changes.length > 0 && (
        <div>
          <h4 className="mb-1 text-[12.5px] font-semibold text-text">What changed</h4>
          <ul className="space-y-1">
            {doc.changes.map((c, i) => (
              <li key={i} className="flex items-start gap-2 text-[12.5px] text-text-2"><Badge tone="neutral">{c.type}</Badge><span>{c.note}</span></li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        {blocked ? (
          <span className="text-[12.5px] text-text-3">Approval is disabled while the rewrite is withheld.</span>
        ) : doc.status === "approved" ? (
          <>
            <Badge tone="good"><Check className="h-3 w-3" />Approved{doc.approvedBy ? ` by ${doc.approvedBy}` : ""}</Badge>
            <Button variant="ghost" size="sm" onClick={() => onApprove(false)} loading={busy} disabled={pending}>Unapprove</Button>
          </>
        ) : (
          <Button variant="secondary" onClick={() => onApprove(true)} loading={busy} disabled={pending}><Check className="h-4 w-4" />Approve this version</Button>
        )}
      </div>
    </div>
  );
}

function Panel({ title, body, tone, muted }: { title: string; body: string; tone?: boolean; muted?: boolean }) {
  return (
    <div className={cn("rounded-md border p-3", tone ? "border-good/40 bg-good-soft/30" : "border-border bg-surface-2", muted && "opacity-70")}>
      <div className="mb-1 text-[11.5px] font-semibold tracking-wide text-text-3 uppercase">{title}</div>
      <p className="max-h-80 overflow-auto text-[12.5px] whitespace-pre-wrap text-text-2">{body}</p>
    </div>
  );
}
