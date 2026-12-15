"use client";

import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { rescoreNowAction } from "@/app/(app)/cx/listening/actions";
import { setAppKeyAction } from "@/app/(app)/settings/key-actions";
import { ConfigureKey } from "@/components/settings/configure-key";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AI_TASKS, PROVIDER_CHOICES } from "@/lib/cx/ai-routing-model";

export type AiProviderRow = { id: string; label: string; env: string; set: boolean; app: boolean; configurable: boolean; detail: string | null };

/**
 * AI providers for this workspace: paste each provider's API key (saved encrypted, applied at once), and choose
 * which AI answers each task first: Ask AI and briefs, sentiment and emotions, reply drafts.
 */
export function AiProviders({ brand, providers, choices }: { brand: string; providers: AiProviderRow[]; choices: Record<string, string> }) {
  const router = useRouter();
  const [saving, setSaving] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [rescoring, setRescoring] = useState(false);
  const choose = async (env: string, value: string) => {
    setSaving(env); setMsg(null);
    const r = await setAppKeyAction(env, value);
    setSaving(null);
    setMsg(r.ok ? "Saved. It applies to the next request." : r.error);
    router.refresh();
  };
  const rescore = async () => {
    setRescoring(true); setMsg(null);
    const r = await rescoreNowAction(brand);
    setRescoring(false);
    setMsg(r.ok ? "Re-analysis started: mentions and tickets are read again by AI (sentiment, emotion, sarcasm, humor), newest first, within today's AI budget." : r.error);
  };
  const keyed = new Set(providers.filter((p) => p.set).map((p) => p.id));
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-border rounded-md border border-border">
        {providers.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-[13px]">
            <span className="min-w-0 flex-1">
              <span className="font-medium text-text">{p.label}</span>
              {p.detail && <span className="ml-1.5 text-[12px] text-text-3">{p.detail}</span>}
            </span>
            <Badge tone={p.set ? "good" : "neutral"}>{p.set ? (p.app ? "Key saved in app" : "Key set on server") : "No key"}</Badge>
            {p.configurable && <ConfigureKey name={p.env} app={p.app} set={p.set} />}
          </li>
        ))}
      </ul>
      <div className="space-y-2">
        <h3 className="text-[12px] font-semibold tracking-wide text-text-2 uppercase">Which AI does what</h3>
        {AI_TASKS.map((t) => {
          const v = choices[t.env] || t.fallback;
          const missing = v !== "auto" && !keyed.has(v);
          return (
            <div key={t.id} className="grid gap-1 rounded-md border border-border px-3 py-2 sm:grid-cols-[1fr_220px] sm:items-center">
              <div>
                <div className="text-[13px] font-medium text-text">{t.label}</div>
                <div className="text-[12px] text-text-3">{t.hint}</div>
                {missing && <div className="text-[12px] text-warning-ink">No key for this AI yet: the next configured AI answers until you add one.</div>}
              </div>
              <select value={v} disabled={saving === t.env} onChange={(e) => choose(t.env, e.target.value)} aria-label={`AI for ${t.label}`} className="h-8 rounded-md border border-border-strong bg-surface px-2 text-[13px] text-text">
                {PROVIDER_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}{c.id !== "auto" && !keyed.has(c.id) ? " (no key)" : ""}</option>)}
              </select>
            </div>
          );
        })}
        <p className="text-[12px] text-text-3">The chosen AI is tried first; if it fails or has no key, the other configured AIs answer, so nothing stops.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" loading={rescoring} onClick={rescore}><Sparkles className="h-3.5 w-3.5" /> Re-analyse sentiment with AI now</Button>
        {msg && <span className="text-[12.5px] text-text-2">{msg}</span>}
      </div>
    </div>
  );
}
