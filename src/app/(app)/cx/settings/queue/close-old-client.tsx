"use client";

import { ArchiveX, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { Callout } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { Time12, time12 } from "@/components/ui/time-12";
import type { BulkClosePreview } from "@/lib/cx/inbox/bulk-close";
import { bulkCloseAction, previewBulkCloseAction } from "./actions";

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const dmy = (d: string) => d.split("-").reverse().join("/");

/** Super Admin: close every open ticket created before a date and time (IST), after checking how many. */
export function CloseOldTicketsPanel({ brand, brandName }: { brand: string; brandName: string }) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirm();
  const [date, setDate] = useState(istToday());
  const [time, setTime] = useState("10:00");
  const [preview, setPreview] = useState<BulkClosePreview | null>(null);
  const [busy, setBusy] = useState<"check" | "close" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const label = `${dmy(date)} ${time12(time)} IST`;
  const check = async () => {
    setBusy("check"); setError(null); setDone(null);
    const r = await previewBulkCloseAction(brand, date, time);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setPreview(r.data);
  };
  const run = async () => {
    if (!preview?.total) return;
    const ok = await confirm({
      title: `Close ${preview.total.toLocaleString("en-IN")} tickets?`,
      description: `Every open ticket in ${brandName} posted before ${label} becomes Closed: ${preview.assigned.toLocaleString("en-IN")} assigned to agents, ${preview.unassigned.toLocaleString("en-IN")} unassigned (${preview.queued.toLocaleString("en-IN")} in the queue). Nothing is sent to customers. A new message from a customer starts a new ticket. You can reopen a ticket one at a time later.`,
      confirmLabel: `Close ${preview.total.toLocaleString("en-IN")} tickets`,
      tone: "danger",
      requireText: "CLOSE",
    });
    if (!ok) return;
    setBusy("close"); setError(null);
    const r = await bulkCloseAction(brand, date, time, label);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setDone(`Closed ${r.data.toLocaleString("en-IN")} tickets from before ${label}.`);
    setPreview(null);
    router.refresh();
  };
  return (
    <Card>
      <CardHeader title="Close old tickets" description="Close every ticket that is still open and whose message was posted before a date and time (Indian time), e.g. news articles found today that were published two weeks ago. Use it to clear an old backlog so agents and the queue only see current work." />
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-[12px] text-text-3">Posted before (date)<Input type="date" value={date} max={istToday()} onChange={(e) => { setDate(e.target.value); setPreview(null); }} className="mt-0.5 h-8 w-[10.5rem] text-[13px]" /></label>
          <div className="text-[12px] text-text-3">Time (IST)<Time12 value={time} clearable={false} onChange={(v) => { setTime(v); setPreview(null); }} label="Time (IST)" className="mt-0.5" /></div>
          <Button variant="secondary" onClick={check} loading={busy === "check"} disabled={!!busy || !date}>Check how many</Button>
        </div>
        {preview && (
          preview.total ? (
            <Callout tone="warning" title={`${preview.total.toLocaleString("en-IN")} open tickets are from before ${label}`}>
              {preview.assigned.toLocaleString("en-IN")} assigned to agents · {preview.unassigned.toLocaleString("en-IN")} unassigned · {preview.queued.toLocaleString("en-IN")} in the queue
              {preview.oldest && <> · oldest from {new Date(preview.oldest).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</>}.
              <div className="mt-2"><Button variant="danger" onClick={run} disabled={!!busy}>{busy === "close" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArchiveX className="h-3.5 w-3.5" />}{busy === "close" ? "Closing…" : `Close ${preview.total.toLocaleString("en-IN")} tickets`}</Button></div>
            </Callout>
          ) : <Callout tone="good" title={`No open tickets are from before ${label}`}>Nothing to close.</Callout>
        )}
        {done && <Callout tone="good" title="Done">{done}</Callout>}
        {error && <p className="text-[12.5px] text-critical-ink" role="alert">{error}</p>}
      </CardBody>
      {confirmDialog}
    </Card>
  );
}
