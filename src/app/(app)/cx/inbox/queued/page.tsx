import type { Metadata } from "next";
import { InboxView } from "@/components/cx/inbox/inbox-view";

export const metadata: Metadata = { title: "Queued tickets" };

/** Waiting queue: the Conversations inbox (same list, filters, select all, bulk close) fixed to the queued tickets. */
export default async function QueuedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <InboxView sp={await searchParams} queue />;
}
