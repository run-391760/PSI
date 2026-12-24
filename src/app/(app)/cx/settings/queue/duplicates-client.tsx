"use client";

import { GitMerge, Search } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { Callout, EmptyState } from "@/components/ui/feedback";
import { Select } from "@/components/ui/input";
import { MiniTable } from "@/components/ui/mini-table";
import { dateTimeLabel } from "@/lib/format";
import type { MergePlan, MergePreview } from "@/lib/cx/inbox/merge";
import { CheckRow, Field, useRun } from "../_admin/ui";
import { mergeDuplicatesAction, previewDuplicatesAction } from "./actions";

const n = (x: number) => x.toLocaleString("en-IN");
const DAYS: [string, string][] = [["30", "Last 30 days"], ["90", "Last 90 days"], ["180", "Last 6 months"], ["365", "Last year"], ["1825", "Everything"]];

function GroupRows({ plans, title, tone }: { plans: MergePlan[]; title: string; tone?: "warning" }) {
  if (!plans.length) return null;
  return (
    <Card>
      <CardHeader title={title} description={`${n(plans.length)} ${plans.length === 1 ? "conversation" : "conversations"}`} />
      <CardBody>
        <MiniTable
          columns={[{ header: "Conversation" }, { header: "Keeping" }, { header: "Folding in" }, { header: "Messages moving", align: "right" }]}
          rows={plans.slice(0, 200).map((p) => [
            <div key="c" className="min-w-40">
              <div className="font-medium text-text">{p.conversationKey.split("|")[0]}</div>
              <div className="text-[12px] text-text-3">on {p.audienceName}</div>
            </div>,
            <div key="k" className="min-w-36">
              <div className="font-medium text-text">#{p.keeper.number}</div>
              <div className="text-[12px] text-text-3">{p.keeper.status} · {dateTimeLabel(p.keeper.createdAt)}{p.keeper.assignee ? ` · ${p.keeper.assignee}` : " · unassigned"}</div>
            </div>,
            <div key="d" className="min-w-36 text-[12.5px]">
              {p.duplicates.map((d) => (
                <span key={d.id} className="mr-1.5 whitespace-nowrap">#{d.number}{d.replies > 0 && <Badge tone="warning" className="ml-1">{d.replies} replied</Badge>}</span>
              ))}
            </div>,
            <span key="m" className="text-text-2">{n(p.moving)}</span>,
          ])}
        />
        {plans.length > 200 && <p className="mt-2 text-[12px] text-text-3">Showing the first 200 of {n(plans.length)}.</p>}
        {tone === "warning" && <p className="mt-2 text-[12.5px] text-warning-ink">Somebody has already replied from one of these, so the clean-up leaves them alone. Merge them from the ticket itself once you have read the replies.</p>}
      </CardBody>
    </Card>
  );
}

/**
 * Find and fold together tickets that are the same person writing to the same page (BUG-003 / TQ-007). Nothing is
 * merged until the preview has been looked at: the preview reads only, and names every ticket it would touch.
 */
export function DuplicatesPanel({ brand, canMerge }: { brand: string; canMerge: boolean }) {
  const { run, busy, messages } = useRun();
  const { confirm, confirmDialog } = useConfirm();
  const [days, setDays] = useState("90");
  const [skipAnswered, setSkipAnswered] = useState(true);
  const [preview, setPreview] = useState<MergePreview | null>(null);

  const look = () => run("preview", () => previewDuplicatesAction(brand, { days: Number(days), skipAnswered }), (d) => {
    setPreview(d);
    return d.groups ? `${n(d.groups)} ${d.groups === 1 ? "conversation has" : "conversations have"} duplicate tickets: ${n(d.tickets)} would be folded in.` : "No duplicate tickets found in this period.";
  });

  const merge = async () => {
    if (!preview?.groups) return;
    const ok = await confirm({
      title: `Merge ${n(preview.tickets)} duplicate ${preview.tickets === 1 ? "ticket" : "tickets"}?`,
      description: `Each one's messages move into the ticket being kept for that conversation, then it is closed, tagged "merged" and taken out of the queue. Nothing is deleted and nothing is sent to customers.`,
      confirmLabel: "Merge duplicates", tone: "primary",
    });
    if (!ok) return;
    await run("merge", () => mergeDuplicatesAction(brand, { days: Number(days), skipAnswered }), (r) => {
      setPreview(null);
      const bits = [`${n(r.merged)} ${r.merged === 1 ? "ticket" : "tickets"} merged into ${n(r.groups)} ${r.groups === 1 ? "conversation" : "conversations"}`];
      if (r.messages) bits.push(`${n(r.messages)} messages moved`);
      if (r.skipped) bits.push(`${n(r.skipped)} skipped (changed meanwhile)`);
      if (r.waiting) bits.push(`${n(r.waiting)} left for you to check by hand`);
      if (r.failures.length) bits.push(`${r.failures.length} failed`);
      return `${bits.join(", ")}.`;
    });
  };

  return (
    <div className="space-y-4">
      {messages}
      <Card>
        <CardHeader
          title="Duplicate tickets"
          description="The same person writing to the same page twice used to open two tickets. New arrivals are grouped automatically; this finds and folds together the ones already in the inbox."
        />
        <CardBody className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Look back over"><Select value={days} onChange={(e) => { setDays(e.target.value); setPreview(null); }}>{DAYS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            <Field label="Tickets already replied to" hint="A duplicate someone has answered holds real work. Left on, the clean-up lists them separately instead of merging them.">
              <div className="pt-1.5"><CheckRow checked={skipAnswered} onChange={(v) => { setSkipAnswered(v); setPreview(null); }} label="Leave them for me to check" /></div>
            </Field>
          </div>
          <Callout tone="info" title="The preview changes nothing">
            It lists every ticket a merge would touch and which one it would keep: the open ticket with the most replies to the customer, or the oldest when none has been answered.
          </Callout>
          <div className="flex flex-wrap justify-end gap-2">
            <Button loading={busy === "preview"} onClick={look}><Search className="h-3.5 w-3.5" />Find duplicates</Button>
            <Button variant="primary" disabled={!canMerge || !preview?.groups} loading={busy === "merge"}
              title={!canMerge ? "You need the \"Merge tickets\" permission" : !preview?.groups ? "Run Find duplicates first" : "Fold the duplicates into the ticket kept for each conversation"}
              onClick={merge}><GitMerge className="h-3.5 w-3.5" />Merge {preview?.tickets ? n(preview.tickets) : ""} duplicates</Button>
          </div>
        </CardBody>
      </Card>
      {preview && !preview.groups && !preview.skipped.length && <EmptyState title="No duplicates" description="No two tickets in this period are the same person writing to the same page." />}
      {preview && <GroupRows plans={preview.plans} title="Will be merged" />}
      {preview && <GroupRows plans={preview.skipped} title="Left for a human" tone="warning" />}
      {confirmDialog}
    </div>
  );
}
