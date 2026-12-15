import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { SaveName } from "./save-name";

export const metadata: Metadata = { title: "Save LinkedIn name" };

/** The small window the "Send name to Nerve Signal" bookmark opens: saves the name, then closes itself. */
export default async function SavePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  // Signed out: sign in first, then come back here with the same name.
  if (!(await currentUser())) redirect(`/login?next=${encodeURIComponent(`/linkedin-name?${new URLSearchParams(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])))}`)}`);
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  return <SaveName input={{ name: s("name"), link: s("link"), url: s("url"), ns: s("ns") }} />;
}
