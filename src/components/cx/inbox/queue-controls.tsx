"use client";

import { toast } from "@/components/ui/toast";
import { Hand, ListOrdered, Pause, Play, Send } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { pauseMyQueueAction, pauseQueueAction, pullNextAction, queueUnassignedAction, runQueueAction, setMyStatusAction } from "@/app/(app)/cx/inbox/queued/actions";
import { queueRunMessage } from "@/lib/cx/admin/pure/queue";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Queue toolbar on Queued Tickets. Agents: availability, pause / resume my queue (no new tickets, keep mine), pick
 * the next waiting ticket. Supervisors: pause / resume the whole queue, hand out waiting tickets now, queue the
 * unqueued ones.
 */
export function QueueControls({ brand, me, statuses, waiting = 0, canManage, readOnly, enabled, queuePaused = false, unqueued, who = "mine" }: {
  brand: string; me: { status: string | null; inQueue: boolean; paused?: boolean; pausedByAdmin?: boolean }; statuses: { id: string; name: string }[];
  /** How many tickets are in the shared pool. The server picks which one "Pick next" takes; this only enables the button. */ waiting?: number;
  canManage: boolean; readOnly: boolean; enabled: boolean; queuePaused?: boolean; unqueued: number; who?: "mine" | "all";
}) {
  const router = useRouter();
  const search = useSearchParams();
  const pathname = usePathname();
  const whoHref = (v: "mine" | "all") => { const p = new URLSearchParams(search.toString()); if (v === "all") p.set("who", "all"); else { p.set("who", "mine"); p.delete("assignee"); } p.delete("t"); return `${pathname}?${p}`; };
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
      {canManage ? (
        <span className="inline-flex rounded-md border border-border-strong p-0.5 text-[12.5px]" role="group" aria-label="Whose queue">
          {(["mine", "all"] as const).map((v) => (
            <Link key={v} href={whoHref(v)} scroll={false} aria-current={who === v ? "true" : undefined}
              className={cn("rounded px-2.5 py-1", who === v ? "bg-brand-soft font-medium text-link" : "text-text-2 hover:bg-surface-3")}>{v === "mine" ? "My queue" : "Team queue"}</Link>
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
      {!readOnly && me.inQueue && enabled && (
        <Button size="sm" variant={me.paused ? "primary" : "secondary"} disabled={!!busy || (me.paused && me.pausedByAdmin)}
          title={me.paused ? (me.pausedByAdmin ? "An admin paused your queue. Ask them to resume it." : "Start getting new tickets again") : "Stop getting new tickets. You keep the ones you have."}
          onClick={() => run("me-pause", () => pauseMyQueueAction(brand, !me.paused), (d) => (d ? "Your queue is paused: no new tickets until you resume." : "Your queue is back on."))}>
          {me.paused ? <><Play className="h-4 w-4" />{me.pausedByAdmin ? "Paused by admin" : "Resume my queue"}</> : <><Pause className="h-4 w-4" />Pause my queue</>}
        </Button>
      )}
      {!readOnly && me.inQueue && (
        <Button size="sm" variant="primary" disabled={!waiting || !!busy}
          title={waiting ? `Take the next ticket in the queue (${waiting} waiting)` : "Nobody is waiting"}
          onClick={() => run("pick", () => pullNextAction(brand), (d) => {
            const r = d as { number: number; waiting: number } | null;
            return r ? `Ticket #${r.number} is yours.${r.waiting ? ` ${r.waiting} still waiting.` : ""}` : "Nothing left for you to pick up.";
          })}>
          <Hand className="h-4 w-4" />Pick next{waiting ? ` (${waiting})` : ""}
        </Button>
      )}
      {canManage && enabled && (
        <Button size="sm" variant={queuePaused ? "primary" : "secondary"} disabled={!!busy} title={queuePaused ? "Hand out tickets again" : "Stop handing out tickets to everyone. New tickets keep lining up."}
          onClick={() => run("pause", () => pauseQueueAction(brand, !queuePaused), (d) => { const r = d as { paused: boolean; assigned: number }; return r.paused ? "Queue paused for everyone." : `Queue resumed${r.assigned ? `: ${r.assigned} handed out` : ""}.`; })}>
          {queuePaused ? <><Play className="h-4 w-4" />Resume queue</> : <><Pause className="h-4 w-4" />Pause queue</>}
        </Button>
      )}
      {canManage && <Button size="sm" disabled={!enabled || queuePaused || !!busy} onClick={() => run("run", () => runQueueAction(brand), (d) => queueRunMessage(d as { assigned: number; paused?: boolean }))} title={!enabled ? "The queue is off" : queuePaused ? "The queue is paused" : "Hand out waiting tickets to available agents now"}><Send className="h-4 w-4" />Assign now</Button>}
      {canManage && unqueued > 0 && <Button size="sm" disabled={!enabled || !!busy} onClick={() => run("queue", () => queueUnassignedAction(brand), (d) => `${(d as { queued: number }).queued} tickets queued.`)}><ListOrdered className="h-4 w-4" />Queue {unqueued} unqueued</Button>}
      {msg && <span role="status" className={cn("w-full text-[12.5px]", msg.ok ? "text-good-ink" : "text-critical-ink")}>{msg.text}</span>}
    </>
  );
}
