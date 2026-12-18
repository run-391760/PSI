"use client";

import { toast } from "@/components/ui/toast";
import { Hand, ListOrdered, Play } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { pickQueuedAction, queueUnassignedAction, runQueueAction, setMyStatusAction } from "@/app/(app)/cx/inbox/queued/actions";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Queue toolbar on Queued Tickets: my availability, pick the next waiting ticket, run / fill the queue (supervisors). */
export function QueueControls({ brand, me, statuses, nextId, canManage, readOnly, enabled, unqueued, who = "mine" }: {
  brand: string; me: { status: string | null; inQueue: boolean }; statuses: { id: string; name: string }[]; nextId: string | null;
  canManage: boolean; readOnly: boolean; enabled: boolean; unqueued: number; who?: "mine" | "all";
}) {
  const router = useRouter();
  const search = useSearchParams();
  const pathname = usePathname();
  const whoHref = (v: "mine" | "all") => { const p = new URLSearchParams(search.toString()); if (v === "all") p.set("who", "all"); else { p.delete("who"); p.delete("assignee"); } p.delete("t"); return `${pathname}?${p}`; };
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (key: string, fn: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>, ok: (d: unknown) => string) => {
    setBusy(key); setMsg(null);
    const r = await fn();
    setBusy(null);
    setMsg(r.ok ? { ok: true, text: ok(r.data) } : { ok: false, text: r.error });
    toast(r.ok ? ok(r.data) : r.error, r.ok ? "good" : "critical");
    router.refresh();
  };
  return (
    <>
      {canManage && me.inQueue ? (
        <span className="inline-flex rounded-md border border-border-strong p-0.5 text-[12.5px]" role="group" aria-label="Whose queue">
          {(["mine", "all"] as const).map((v) => (
            <Link key={v} href={whoHref(v)} scroll={false} aria-current={who === v ? "true" : undefined}
              className={cn("rounded px-2.5 py-1", who === v ? "bg-brand-soft font-medium text-link" : "text-text-2 hover:bg-surface-3")}>{v === "mine" ? "My queue" : "Everyone"}</Link>
          ))}
        </span>
      ) : <span className="text-[12px] text-text-3">{me.inQueue ? "Your tickets and the ones waiting" : "Team queue: only agents take queued tickets"}</span>}
      {me.inQueue && (
        <Select value={me.status ?? "offline"} disabled={readOnly || busy === "status"} onChange={(e) => run("status", () => setMyStatusAction(brand, e.target.value), () => "Status updated.")} className="h-9 w-auto max-w-full bg-surface text-[13px]" aria-label="My status">
          <option value="available">● Available</option>
          {statuses.map((s) => <option key={s.id} value={s.id}>❙❙ {s.name}</option>)}
          <option value="offline">○ Offline</option>
        </Select>
      )}
      {!readOnly && me.inQueue && <Button size="sm" variant="primary" disabled={!nextId || !!busy} onClick={() => nextId && run("pick", () => pickQueuedAction(brand, [nextId]), () => "Picked the next ticket.")} title={nextId ? "Assign the next waiting ticket to me" : "Nobody is waiting"}><Hand className="h-4 w-4" />Pick next</Button>}
      {canManage && <Button size="sm" disabled={!enabled || !!busy} onClick={() => run("run", () => runQueueAction(brand), (d) => `Queue ran: ${(d as { assigned: number }).assigned} assigned.`)} title={enabled ? "Assign waiting tickets now" : "The queue is off"}><Play className="h-4 w-4" />Run queue</Button>}
      {canManage && unqueued > 0 && <Button size="sm" disabled={!enabled || !!busy} onClick={() => run("queue", () => queueUnassignedAction(brand), (d) => `${(d as { queued: number }).queued} tickets queued.`)}><ListOrdered className="h-4 w-4" />Queue {unqueued} unqueued</Button>}
      {msg && <span role="status" className={cn("w-full text-[12.5px]", msg.ok ? "text-good-ink" : "text-critical-ink")}>{msg.text}</span>}
    </>
  );
}
