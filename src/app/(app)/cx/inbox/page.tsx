import type { Metadata } from "next";
import { InboxView } from "@/components/cx/inbox/inbox-view";

export const metadata: Metadata = { title: "Conversations" };

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <InboxView sp={await searchParams} />;
}
