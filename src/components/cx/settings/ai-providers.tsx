"use client";

import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { rescoreNowAction } from "@/app/(app)/cx/listening/actions";
import { clearAppKeyAction, setAppKeyAction, testAiProviderAction } from "@/app/(app)/settings/key-actions";
import { ConfigureKey } from "@/components/settings/configure-key";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { AI_TASKS, PROVIDER_CHOICES } from "@/lib/cx/ai-routing-model";
import { cn } from "@/lib/utils";

export type AiProviderRow = { id: string; label: string; env: string; set: boolean; app: boolean; configurable: boolean; detail: string | null };
/** One provider card: key, model (from the provider's own list) and, in one word each, what it's used for. */
export type AiProviderCard = {
  id: string; company: string;
  keyEnv: string; keySet: boolean; keyApp: boolean; keyConfigurable: boolean;
  modelEnv: string; model: string; defaultModel: string; modelIsDefault: boolean; models: string[]; modelsLive: boolean;
  used: string[];
};

const CUSTOM = "__custom__";

function ProviderCard({ c }: { c: AiProviderCard }) {
  const router = useRouter();
  const [test, setTest] = useState<{ busy?: boolean; ok?: boolean; message?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [custom, setCustom] = useState<string | null>(null);
  const status = !c.keySet ? { text: "No key", cls: "bg-surface-3 text-text-3" }
    : test?.busy ? { text: "Testing…", cls: "bg-surface-3 text-text-2" }
    : test?.ok === true ? { text: "Working", cls: "bg-good-soft text-good-ink" }
    : test?.ok === false ? { text: "Not working", cls: "bg-critical-soft text-critical-ink" }
    : { text: "Key saved", cls: "bg-good-soft text-good-ink" };
  const run = async () => {
    setTest({ busy: true });
    const r = await testAiProviderAction(c.id);
    const t = r.ok ? { ok: r.data.ok, message: r.data.message } : { ok: false, message: r.error };
    setTest(t);
    toast(`${c.company}: ${t.ok ? "working" : "not working"}`, t.ok ? "good" : "critical");
  };
  const pick = async (value: string) => {
    if (value === CUSTOM) return setCustom("");
    setSaving(true);
    const r = value === c.defaultModel && c.modelIsDefault ? { ok: true as const } : value === c.defaultModel ? await clearAppKeyAction(c.modelEnv) : await setAppKeyAction(c.modelEnv, value);
    setSaving(false);
    if (!r.ok) return toast(r.error, "critical");
    toast(`${c.company} model set to ${value}`);
    setTest(null);
    router.refresh();
  };
  const saveCustom = async () => {
    const v = (custom ?? "").trim();
    if (!v) return;
    setCustom(null);
    await pick(v);
  };
  const options = c.models.includes(c.model) ? c.models : [c.model, ...c.models];
  return (
    <section className="flex min-w-0 flex-col rounded-lg border border-border bg-surface p-4 shadow-card" aria-label={c.company}>
      <header className="mb-3 flex items-center gap-2">
        <h3 className="min-w-0 flex-1 truncate text-[15px] font-semibold text-text">{c.company}</h3>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11.5px] font-medium", status.cls)}>{status.text}</span>
      </header>

      <div className="space-y-3 text-[13px]">
        <div>
          <div className="mb-1 text-[11px] font-semibold tracking-wide text-text-3 uppercase">API key</div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-text-2">{c.keySet ? (c.keyApp ? "Saved" : "Server") : "Missing"}</span>
            <span className="ml-auto flex items-center gap-1.5">
              {c.keySet && <Button size="sm" variant="secondary" loading={test?.busy} disabled={test?.busy} onClick={run} title="Send one tiny request to check the key, credit and model">Test</Button>}
              {c.keyConfigurable && <ConfigureKey name={c.keyEnv} app={c.keyApp} set={c.keySet} />}
            </span>
          </div>
          {test?.message && <p role="status" className={cn("mt-1 text-[12px]", test.ok ? "text-good-ink" : "text-critical-ink")}>{test.message}</p>}
        </div>

        <div>
          <div className="mb-1 text-[11px] font-semibold tracking-wide text-text-3 uppercase">Model</div>
          {custom == null ? (
            <Select value={c.model} disabled={!c.keySet || saving} onChange={(e) => pick(e.target.value)} aria-label={`${c.company} model`} className="h-8 w-full text-[13px]">
              {options.map((m) => <option key={m} value={m}>{m}{m === c.defaultModel ? " (default)" : ""}</option>)}
              <option value={CUSTOM}>Custom…</option>
            </Select>
          ) : (
            <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void saveCustom(); }}>
              <Input autoFocus value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Exact model ID" aria-label={`${c.company} custom model`} className="h-8 min-w-0 flex-1 text-[13px]" />
              <Button size="sm" type="submit" disabled={!custom.trim()}>Save</Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => setCustom(null)}>Cancel</Button>
            </form>
          )}
          {c.keySet && !c.modelsLive && <p className="mt-1 text-[11.5px] text-text-3">Model list unavailable; use Custom for another model.</p>}
        </div>

        <div>
          <div className="mb-1 text-[11px] font-semibold tracking-wide text-text-3 uppercase">Used for</div>
          {c.used.length ? (
            <div className="flex flex-wrap gap-1">
              {c.used.map((u) => <span key={u} className="rounded-md bg-brand-soft px-2 py-0.5 text-[12px] font-medium text-link">{u}</span>)}
            </div>
          ) : <span className="text-text-3">{c.keySet ? "Nothing" : "Needs key"}</span>}
        </div>
      </div>
    </section>
  );
}

/**
 * AI providers for this workspace: a card per provider (key, model, what it's used for), and which AI answers
 * each CX task first: Ask AI and briefs, sentiment and emotions, reply drafts.
 */
export function AiProviders({ brand, providers, cards, choices }: { brand: string; providers: AiProviderRow[]; cards: AiProviderCard[]; choices: Record<string, string> }) {
  const router = useRouter();
  const [saving, setSaving] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [rescoring, setRescoring] = useState(false);
  const choose = async (env: string, value: string) => {
    setSaving(env); setMsg(null);
    const r = await setAppKeyAction(env, value);
    setSaving(null);
    if (r.ok) toast("Saved: applies to the next request"); else setMsg(r.error);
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
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => <ProviderCard key={c.id} c={c} />)}
      </div>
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
