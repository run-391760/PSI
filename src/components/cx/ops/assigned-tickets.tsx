"use client";

import { StreamCard } from "@/components/cx/inbox/stream-card";
import { StreamProvider, type StreamCtx } from "@/components/cx/inbox/stream-ui";
import type { CardItem } from "@/lib/cx/inbox/stream";

/**
 * Tickets handed to someone, on the Tasks page, as the same cards as All conversations: comment or reply in
 * place, the toolbar shortcuts, the One Ticket View link and the thread, plus "Respond to …" for the assignee.
 */
export function AssignedTickets({ ctx, cards, title }: { ctx: StreamCtx; cards: CardItem[]; title: string }) {
  if (!cards.length) return null;
  return (
    <section className="mb-5" aria-label={title}>
      <h2 className="mb-2 text-[13px] font-semibold tracking-wide text-text-2 uppercase">{title} <span className="font-normal text-text-3">({cards.length})</span></h2>
      <StreamProvider value={ctx}>
        <ul className="space-y-3">
          {cards.map((c) => <StreamCard key={c.key} c={c} variant="ticket" />)}
        </ul>
      </StreamProvider>
    </section>
  );
}
