"use client";

import { toast } from "@/components/ui/toast";
import { Check, Loader2, Search, Tags } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { classificationTreeAction, classifyAction, seedClassificationsAction, type ClassNode } from "@/app/(app)/cx/inbox/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const DOT: Record<string, string> = { positive: "bg-good", negative: "bg-critical", neutral: "bg-text-3" };

export function ClassifyMenu({ brand, ticketId, current, readOnly }: { brand: string; ticketId: string; current: string | null; readOnly?: boolean }) {
  const router = useRouter();
  const [phase, setPhase] = useState<"closed" | "open" | "restoring-focus">("closed");
  const [nodes, setNodes] = useState<ClassNode[] | null>(null);
  const [canSetUp, setCanSetUp] = useState(false);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const open = phase === "open";

  useLayoutEffect(() => {
    if (phase !== "restoring-focus") return;
    triggerRef.current?.focus({ preventScroll: true });
    setPhase("closed");
  }, [phase]);

  const rows = useMemo(() => {
    const children = new Map<string | null, ClassNode[]>();
    for (const node of nodes ?? []) {
      const siblings = children.get(node.parentId);
      if (siblings) siblings.push(node);
      else children.set(node.parentId, [node]);
    }
    const ordered: (ClassNode & { path: string })[] = [];
    const walk = (parent: string | null, prefix: string) => {
      for (const node of children.get(parent) ?? []) {
        const path = prefix ? `${prefix} › ${node.label}` : node.label;
        ordered.push({ ...node, path });
        walk(node.id, path);
      }
    };
    walk(null, "");
    return ordered;
  }, [nodes]);
  const term = q.trim().toLowerCase();
  const matches = term ? rows.filter((node) => node.path.toLowerCase().includes(term)) : rows;

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await classificationTreeAction(brand);
      if (!result.ok) return setError(result.error);
      setNodes(result.data.nodes);
      setCanSetUp(result.data.canSetUp);
    } catch {
      setError("Could not load classifications. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const show = () => {
    setQ("");
    setError(null);
    setPhase("open");
    if (!nodes && !loading) void load();
  };

  const close = () => setPhase("restoring-focus");

  const pick = async (id: string | null) => {
    setBusy(id ?? "clear");
    setError(null);
    try {
      const result = await classifyAction(brand, ticketId, { classificationIds: id ? [id] : [] });
      if (!result.ok) return setError(result.error);
      toast(id ? `Classified as ${rows.find((r) => r.id === id)?.path ?? "selected"}` : "Classification cleared");
      close();
      router.refresh();
    } catch {
      setError("Could not save the classification. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const seed = async () => {
    setBusy("seed");
    setError(null);
    try {
      const result = await seedClassificationsAction(brand);
      if (!result.ok) return setError(result.error);
      await load();
    } catch {
      setError("Could not add the starter set. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-classify-open={phase !== "closed" || undefined}>
      <button ref={triggerRef} type="button" disabled={readOnly} onClick={show} aria-expanded={open} aria-haspopup="dialog" title={current ? `Classified: ${current}` : "Classify"} aria-label="Classify"
        className={cn("inline-flex h-[36px] w-[36px] items-center justify-center rounded hover:bg-surface-3 disabled:opacity-35", current ? "text-link" : "text-text-2 hover:text-text")}>
        <Tags className="h-[20px] w-[20px]" />
      </button>
      {open && (
        <Dialog open={open} onClose={close} title="Classify ticket" size="sm" dismissible={!busy} error={error}
          description={current ? `Current classification: ${current}` : undefined}
          footerStart={current && <Button variant="ghost" size="sm" onClick={() => void pick(null)} disabled={!!busy} loading={busy === "clear"}>Clear classification</Button>}>
          <div className="flex h-[min(52dvh,23rem)] min-h-0 flex-col gap-3">
            <label className="flex shrink-0 items-center gap-2 rounded-md border border-border px-2.5 focus-within:border-link focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-link">
              <Search aria-hidden="true" className="h-4 w-4 shrink-0 text-text-3" />
              <input aria-label="Search classifications" value={q} onChange={(e) => {
                setQ(e.target.value);
                if (listRef.current) listRef.current.scrollTop = 0;
              }} placeholder="Search classifications" className="h-9 min-w-0 flex-1 bg-transparent text-[13px] outline-none!" />
            </label>
            {loading ? (
              <p role="status" className="flex items-center gap-2 text-[13px] text-text-3"><Loader2 className="h-4 w-4 animate-spin" />Loading classifications…</p>
            ) : !nodes ? (
              <Button variant="secondary" size="sm" className="self-start" onClick={() => void load()}>Retry loading</Button>
            ) : !rows.length ? (
              <div className="space-y-2 overflow-y-auto py-1 text-[13px] text-text-2">
                <p>No classifications are set up for this brand yet.</p>
                {canSetUp ? (
                  <>
                    <Button size="sm" onClick={() => void seed()} disabled={!!busy} loading={busy === "seed"}>Add the university starter set</Button>
                    <p className="text-[12px] text-text-3">Edit the starter set in Settings → Fields.</p>
                  </>
                ) : <p className="text-text-3">Ask your Super Admin or an Admin to set them up.</p>}
              </div>
            ) : (
              <ul ref={listRef} aria-label="Classifications" aria-busy={!!busy} className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {matches.map((node) => (
                  <li key={node.id}>
                    <button type="button" aria-pressed={current === node.path} onClick={() => void pick(node.id)} disabled={!!busy}
                      className="flex min-h-8 w-full items-center gap-2 rounded px-2 py-1 text-left text-[13px] hover:bg-surface-3 focus-visible:bg-surface-3 disabled:opacity-60"
                      style={{ paddingLeft: `${8 + (term ? 0 : (node.level - 1) * 14)}px` }}>
                      {node.sentiment && <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT[node.sentiment])} />}
                      <span className={cn("min-w-0 flex-1 break-words", node.level === 1 && !term && "font-semibold")}>{term ? node.path : node.label}</span>
                      {busy === node.id ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : current === node.path && <Check className="h-4 w-4 shrink-0 text-link" />}
                    </button>
                  </li>
                ))}
                {!matches.length && <li role="status" className="px-2 py-2 text-[13px] text-text-3">No matching classifications.</li>}
              </ul>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
