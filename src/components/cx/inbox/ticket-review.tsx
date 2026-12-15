"use client";

import { Star } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteTicketReviewAction, saveTicketReviewAction } from "@/app/(app)/cx/inbox/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Select, Textarea } from "@/components/ui/input";
import { REVIEW_VERDICTS, type TicketReview } from "@/lib/cx/inbox/reviews-model";
import { cn } from "@/lib/utils";
import { Ago } from "./time";

/**
 * The admin's review of a closed ticket: shown to everyone on the ticket (the agent sees what was said);
 * the Super Admin and admins can add or change it. Saving notifies the agent who handled the ticket.
 */
export function TicketReviewPanel({ brand, ticketId, review, canReview, closed }: { brand: string; ticketId: string; review: TicketReview | null; canReview: boolean; closed: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(review?.rating ?? 0);
  const [verdict, setVerdict] = useState<string>(review?.verdict ?? "good");
  const [comment, setComment] = useState(review?.comment ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!review && !(canReview && closed)) return null;
  const save = async () => {
    if (!rating) return setError("Choose a rating.");
    setBusy(true); setError(null);
    const r = await saveTicketReviewAction(brand, ticketId, { rating, verdict, comment });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOpen(false);
    router.refresh();
  };
  const remove = async () => {
    setBusy(true);
    const r = await deleteTicketReviewAction(brand, ticketId);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOpen(false);
    router.refresh();
  };
  const label = REVIEW_VERDICTS.find((v) => v.id === review?.verdict)?.label;
  return (
    <section className="rounded-md border border-border bg-surface p-3" aria-label="Admin review">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h3 className="text-[11.5px] font-bold tracking-[0.12em] text-text uppercase">Admin review</h3>
        {canReview && closed && <Button size="sm" variant={review ? "ghost" : "secondary"} onClick={() => { setError(null); setOpen(true); }}>{review ? "Edit" : "Review agent"}</Button>}
      </div>
      {review ? (
        <div className="space-y-1 text-[12.5px]">
          <div className="flex items-center gap-1.5">
            <Stars value={review.rating} size={14} />
            <span className="font-medium text-text">{label}</span>
          </div>
          {review.comment && <p className="leading-snug text-text-2">“{review.comment}”</p>}
          <p className="text-[11.5px] text-text-3">
            {review.reviewer_name} reviewed {review.agent_name ? <><b className="font-medium text-text-2">{review.agent_name}</b>’s handling</> : "this ticket"} · <Ago iso={review.updated_at} />
          </p>
        </div>
      ) : (
        <p className="text-[12px] text-text-3">Rate how this ticket was handled. The agent is notified.</p>
      )}
      {open && (
        <Dialog open onClose={() => setOpen(false)} title="Review the agent's handling" description="Rate the replies and actions on this ticket. The agent who handled it gets a notification with your review." error={error}
          onSubmit={save}
          footer={<>{review && <Button variant="ghost" className="mr-auto text-critical-ink" disabled={busy} onClick={remove}>Remove review</Button>}<Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" variant="primary" loading={busy}>Send review</Button></>}>
          <div className="space-y-3">
            <Field label="Rating" htmlFor="rv-stars">
              <div id="rv-stars" className="flex items-center gap-1" role="radiogroup" aria-label="Rating">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => setRating(n)} className="rounded p-0.5 hover:bg-surface-3">
                    <Star className={cn("h-6 w-6", n <= rating ? "fill-[var(--warning)] text-[var(--warning)]" : "text-text-3")} />
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Verdict" htmlFor="rv-verdict">
              <Select id="rv-verdict" value={verdict} onChange={(e) => setVerdict(e.target.value)}>
                {REVIEW_VERDICTS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </Select>
            </Field>
            <Field label="Comment for the agent" htmlFor="rv-comment" hint="What went well, and what to do differently next time.">
              <Textarea id="rv-comment" rows={4} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
            </Field>
          </div>
        </Dialog>
      )}
    </section>
  );
}

export function Stars({ value, size = 12 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex items-center" aria-label={`${value} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} style={{ width: size, height: size }} className={n <= value ? "fill-[var(--warning)] text-[var(--warning)]" : "text-text-3"} />)}
    </span>
  );
}
