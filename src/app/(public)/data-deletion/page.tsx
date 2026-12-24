import type { Metadata } from "next";
import Link from "next/link";
import { PageIntro, Prose } from "@/components/site/prose";
import { buttonClass } from "@/components/ui/button";
import { deletionStatus, isCode } from "@/lib/cx/meta-deletion";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "User data deletion",
  description: `How to ask ${SITE.operator} to delete data ${SITE.product} holds about you, including data received from Facebook, Instagram, YouTube, Google and LinkedIn.`,
};

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) : "";

export default async function DataDeletionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const raw = typeof sp.code === "string" ? sp.code.trim().toUpperCase() : "";
  const status = raw ? await deletionStatus(raw) : null;
  const mail = `mailto:${SITE.email}?subject=${encodeURIComponent("Data deletion request")}`;
  return (
    <>
      <PageIntro
        eyebrow="Legal"
        title="User data deletion"
        lead={<>How to have the data {SITE.product} holds about you deleted, and how to check a request you have already made.</>}
      />

      {raw && (
        <section aria-live="polite" className="mb-6 rounded-lg border border-border bg-surface p-4 shadow-card">
          <h2 className="mb-1 text-[15px] font-semibold text-text">Request {raw}</h2>
          {!isCode(raw) || !status ? (
            <p className="text-[14px] text-text-2">We couldn&apos;t find a request with this code. Check the code, or email <a className="text-link hover:underline" href={mail}>{SITE.email}</a>.</p>
          ) : status.status === "completed" ? (
            <p className="text-[14px] text-text-2"><strong className="text-text">Completed</strong> on {fmt(status.completed_at)}. {status.detail}</p>
          ) : (
            <p className="text-[14px] text-text-2">
              <strong className="text-text">Received</strong> on {fmt(status.received_at)}. Our team is finding and deleting your data, and completes requests within 30 days of the date received.
            </p>
          )}
        </section>
      )}

      <Prose>
        <h2 id="what">What can be deleted</h2>
        <p>
          {SITE.product} is {SITE.operator}&apos;s tool for answering people who contact the university online. It may hold messages, comments and reviews you sent to the
          university&apos;s own accounts on Facebook, Instagram, YouTube, Google Business Profile, LinkedIn, X and other channels, the public name or profile ID that came with
          them, the university&apos;s replies, and public posts that mention the university. See the <Link href="/privacy">Privacy Policy</Link> for the full list.
        </p>

        <h2 id="how">How to request deletion</h2>
        <h3>Option 1: email us</h3>
        <ol>
          <li>Email <a href={mail}>{SITE.email}</a> with the subject <strong>&ldquo;Data deletion request&rdquo;</strong>.</li>
          <li>Say which platform you used and give your public name, handle or profile link (for example your Instagram username). Links to the messages or comments help us find everything.</li>
          <li>We confirm receipt, delete the matching messages, comments, contact details and mentions, and tell you when it is done, within 30 days.</li>
        </ol>
        <h3>Option 2: through Facebook or Instagram</h3>
        <ol>
          <li>On Facebook, open <strong>Settings &amp; privacy → Settings → Apps and websites</strong> (on Instagram: <strong>Settings → Website permissions → Apps and websites</strong>).</li>
          <li>Find <strong>{SITE.product}</strong>, choose <strong>Remove</strong>, and ask for your data to be deleted.</li>
          <li>Meta sends us the request and gives you a confirmation code. Enter it below to see the status.</li>
        </ol>

        <h2 id="status">Check a request</h2>
      </Prose>
      <form method="get" action="/data-deletion" className="mt-2 mb-6 flex max-w-md gap-2">
        <label htmlFor="code" className="sr-only">Confirmation code</label>
        <input
          id="code"
          name="code"
          defaultValue={raw}
          placeholder="DEL-XXXXXXXXXX"
          autoComplete="off"
          className="h-9 flex-1 rounded-md border border-border-strong bg-surface px-3 text-[14px] text-text placeholder:text-text-3 focus:outline-none focus:ring-2 focus:ring-link"
        />
        <button type="submit" className={buttonClass("primary", "md")}>Check</button>
      </form>
      <Prose>
        <h2 id="notes">Good to know</h2>
        <ul>
          <li>Deleting data from {SITE.product} doesn&apos;t delete what you published on a social network. Delete those posts or comments on the network itself.</li>
          <li>We may keep a minimal record where the law requires it, for example of a legal complaint. We tell you if that applies.</li>
          <li>Questions or complaints: <a href={`mailto:${SITE.email}`}>{SITE.email}</a>, {SITE.address.join(", ")}.</li>
        </ul>
      </Prose>
    </>
  );
}
