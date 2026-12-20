"use client";

import { FileText, Loader2, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { cannedUsedAction, listTemplatesAction, saveTemplateAction } from "@/app/(app)/cx/inbox/actions";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import type { Canned } from "@/lib/cx/inbox/store";
import { cn } from "@/lib/utils";

export type PickedTemplate = { template: Canned; brandName: string };

/**
 * Response templates for any reply box: one icon opens the saved templates (loaded fresh each time, most used
 * first, searchable by title, /shortcut or text); choosing one fills the reply box. People who manage
 * templates (Automation settings permission) can save the current reply as a new template from here.
 */
export function TemplatePicker({ brand, draft, onPick, label = true, className }: {
  brand: string; draft: string; onPick: (p: PickedTemplate) => void; label?: boolean; className?: string;
}) {
  return (
    <Menu floating align="right" trigger={() => (
      <span className={cn("inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12.5px] text-text-2 hover:bg-surface-3", className)} title="Response templates: fill the reply with a saved response">
        <FileText className="h-3.5 w-3.5" />{label && <span>Templates</span>}
      </span>
    )}>
      {(close) => <TemplateList brand={brand} draft={draft} onPick={(p) => { onPick(p); close(); }} />}
    </Menu>
  );
}

function TemplateList({ brand, draft, onPick }: { brand: string; draft: string; onPick: (p: PickedTemplate) => void }) {
  const [data, setData] = useState<{ templates: Canned[]; canEdit: boolean; brandName: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState<{ title: string; shortcut: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const r = await listTemplatesAction(brand);
    if (r.ok) setData(r.data); else setError(r.error);
  };
  useEffect(() => { void load(); }, [brand]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    const s = q.trim().toLowerCase().replace(/^\//, "");
    const all = data?.templates ?? [];
    if (!s) return all;
    // Exact /shortcut first, then title matches, then text matches.
    const score = (c: Canned) => (c.shortcut === s ? 0 : c.title.toLowerCase().includes(s) ? 1 : c.shortcut.includes(s) ? 2 : `${c.body}`.toLowerCase().includes(s) ? 3 : 9);
    return all.map((c) => [c, score(c)] as const).filter(([, n]) => n < 9).sort((a, b) => a[1] - b[1]).map(([c]) => c);
  }, [data, q]);
  const pick = (c: Canned) => {
    void cannedUsedAction(brand, c.id);
    onPick({ template: c, brandName: data?.brandName ?? "" });
  };
  const save = async () => {
    if (!saving?.title.trim() || !draft.trim()) return;
    setBusy(true);
    const r = await saveTemplateAction(brand, { title: saving.title, shortcut: saving.shortcut, body: draft });
    setBusy(false);
    if (!r.ok) return toast(r.error, "critical");
    toast(`Template "${saving.title.trim()}" saved`);
    setSaving(null);
    await load();
  };

  return (
    <div className="w-80 max-w-[90vw] p-1">
      {saving ? (
        <form className="space-y-1.5 p-1" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="text-[12px] font-semibold text-text">Save this reply as a template</div>
          <Input autoFocus value={saving.title} onChange={(e) => setSaving({ ...saving, title: e.target.value })} placeholder="Title, e.g. Admission enquiry" aria-label="Template title" className="h-7 text-[12.5px]" />
          <Input value={saving.shortcut} onChange={(e) => setSaving({ ...saving, shortcut: e.target.value })} placeholder="Shortcut (optional), e.g. admission" aria-label="Template shortcut" className="h-7 text-[12.5px]" />
          <p className="line-clamp-3 rounded bg-surface-2 px-2 py-1 text-[11.5px] text-text-2">{draft}</p>
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="ghost" type="button" onClick={() => setSaving(null)}>Cancel</Button>
            <Button size="sm" variant="primary" type="submit" loading={busy} disabled={busy || !saving.title.trim()}>Save template</Button>
          </div>
        </form>
      ) : (
        <>
          <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && list[0]) { e.preventDefault(); pick(list[0]); } }}
            placeholder="Search templates or /shortcut" className="mb-1 h-7 text-[12.5px]" aria-label="Search response templates" autoFocus />
          <div className="scroll-thin max-h-72 overflow-y-auto" aria-label="Response templates">
            {!data && !error && <div className="flex items-center gap-1.5 px-2 py-2 text-[12px] text-text-3"><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading templates…</div>}
            {error && <div className="px-2 py-2 text-[12px] text-critical-ink">{error}</div>}
            {list.map((c) => (
              <button key={c.id} type="button" role="menuitem" onClick={() => pick(c)} className="block w-full rounded px-2 py-1.5 text-left hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:outline-none">
                <div className="text-[12.5px] font-medium text-text">{c.title}{c.shortcut && <span className="ml-1 font-normal text-text-3">/{c.shortcut}</span>}</div>
                <div className="line-clamp-2 text-[11.5px] text-text-3">{c.body}</div>
              </button>
            ))}
            {data && list.length === 0 && (
              <div className="px-2 py-2 text-[12px] text-text-3">
                {data.templates.length ? "No template matches." : data.canEdit ? "No templates yet. Write a reply and save it as a template." : "No templates yet. Ask an admin to add response templates."}
              </div>
            )}
          </div>
          {data?.canEdit && (
            <div className="mt-1 flex items-center justify-between gap-2 border-t border-border px-1 pt-1.5">
              <button type="button" disabled={!draft.trim()} onClick={() => setSaving({ title: "", shortcut: "" })} className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[12px] text-link hover:underline disabled:cursor-not-allowed disabled:text-text-3 disabled:no-underline" title={draft.trim() ? "Save the text in the reply box as a template" : "Write a reply first, then save it as a template"}>
                <Plus className="h-3.5 w-3.5" />Save reply as template
              </button>
              <Link href={`/cx/settings/automation?brand=${brand}#canned`} className="text-[12px] text-link hover:underline">Manage →</Link>
            </div>
          )}
        </>
      )}
    </div>
  );
}
