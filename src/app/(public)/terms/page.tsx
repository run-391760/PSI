import type { Metadata } from "next";
import Link from "next/link";
import { PageIntro, Prose } from "@/components/site/prose";
import { SITE } from "@/lib/site";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: `The terms for using ${SITE.product}, ${SITE.operator}'s platform for social listening, customer messages, publishing and analytics.`,
};

const SECTIONS = [
  ["about", "About these terms"],
  ["who", "Who may use the platform"],
  ["accounts", "Accounts and security"],
  ["use", "Acceptable use"],
  ["connected", "Connected accounts and third-party services"],
  ["ai", "AI features"],
  ["content", "Content and ownership"],
  ["privacy", "Privacy and data deletion"],
  ["availability", "Availability and changes"],
  ["ending", "Suspension and ending access"],
  ["liability", "Disclaimers and liability"],
  ["law", "Governing law"],
  ["contact", "Contact"],
] as const;

export default function TermsPage() {
  return (
    <>
      <PageIntro
        eyebrow="Legal"
        title="Terms of Service"
        lead={<>The terms for using {SITE.product}, operated by {SITE.operator}. Last updated {SITE.policyUpdated}.</>}
      />
      <nav aria-label="On this page" className="mb-2 rounded-lg border border-border bg-surface p-4 shadow-card">
        <div className="mb-2 text-[12px] font-semibold tracking-wider text-text-3 uppercase">On this page</div>
        <ol className="grid list-decimal gap-x-6 gap-y-1 pl-5 text-[13.5px] sm:grid-cols-2">
          {SECTIONS.map(([id, label]) => (
            <li key={id}><a href={`#${id}`} className="text-link hover:underline">{label}</a></li>
          ))}
        </ol>
      </nav>
      <Prose>
        <h2 id="about">1. About these terms</h2>
        <p>
          {SITE.product} (&ldquo;the platform&rdquo;) is operated by {SITE.operator}, {SITE.address.slice(1).join(", ")} (&ldquo;we&rdquo;, &ldquo;us&rdquo;).
          It brings together social listening, replies to messages, comments and reviews sent to the university&apos;s own accounts, publishing, and analytics.
          By signing in or using the platform you agree to these terms and to the <Link href="/privacy">Privacy Policy</Link>.
        </p>

        <h2 id="who">2. Who may use the platform</h2>
        <p>
          The platform is for staff and authorised partners of {SITE.operator}, invited by an administrator. You must use it only for the university&apos;s work and only within the
          brands, tabs and features your administrator has given you. Sign-ups are by invitation only.
        </p>

        <h2 id="accounts">3. Accounts and security</h2>
        <ul>
          <li>Keep your password private and don&apos;t share your account. You are responsible for what is done with it.</li>
          <li>Tell the {SITE.team} at once at <a href={`mailto:${SITE.email}`}>{SITE.email}</a> if you think your account has been misused.</li>
          <li>Administrators can change your role and feature access, and can see an activity log of actions taken in the platform.</li>
        </ul>

        <h2 id="use">4. Acceptable use</h2>
        <p>You must not use the platform to:</p>
        <ul>
          <li>send spam, bulk promotional messages or messages people did not ask for;</li>
          <li>harass, mislead or impersonate anyone, or post unlawful, hateful or defamatory content;</li>
          <li>collect or export personal data for any purpose other than answering people and the university&apos;s reporting;</li>
          <li>get around access controls, rate limits or the rules of a connected network, or test the platform&apos;s security without written permission;</li>
          <li>copy, resell or reverse-engineer the platform.</li>
        </ul>
        <p>Replies sent through the platform are sent in the name of the university&apos;s accounts and must follow the university&apos;s communication policies.</p>

        <h2 id="connected">5. Connected accounts and third-party services</h2>
        <p>
          The platform works with accounts the university connects, through the official APIs of those services. Using a connected service through the platform also means
          following that service&apos;s own terms:
        </p>
        <ul>
          <li><strong>YouTube:</strong> the platform uses YouTube API Services. By using its YouTube features you agree to the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>, and Google&apos;s use of data is described in the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>.</li>
          <li><strong>Google</strong> (Business Profile, Search Console, Analytics): <a href="https://policies.google.com/terms">Google Terms of Service</a>.</li>
          <li><strong>Meta</strong> (Facebook, Instagram, Threads, WhatsApp): <a href="https://www.facebook.com/terms.php">Meta Terms</a> and <a href="https://developers.facebook.com/terms/">Meta Platform Terms</a>.</li>
          <li><strong>LinkedIn:</strong> <a href="https://www.linkedin.com/legal/user-agreement">LinkedIn User Agreement</a>. <strong>X:</strong> <a href="https://x.com/en/tos">X Terms of Service</a>.</li>
        </ul>
        <p>
          You can disconnect an account at any time in the platform&apos;s settings. Google account access can also be removed at{" "}
          <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>, and Facebook or Instagram access in that service&apos;s Apps and websites settings.
          We are not responsible for changes, outages or limits of third-party services.
        </p>

        <h2 id="ai">6. AI features</h2>
        <p>
          Some features suggest replies, translate, summarise or score sentiment with AI models. AI output can be wrong. A person must check every suggested reply before it is
          sent, and you remain responsible for what you send.
        </p>

        <h2 id="content">7. Content and ownership</h2>
        <ul>
          <li>The platform&apos;s software and design belong to {SITE.operator} or its licensors.</li>
          <li>Content created by staff for the university, such as replies, posts, notes and reports, belongs to the university.</li>
          <li>Messages, comments and posts from other people remain theirs. They are processed only to answer them and for the university&apos;s reporting, as the Privacy Policy describes.</li>
        </ul>

        <h2 id="privacy">8. Privacy and data deletion</h2>
        <p>
          How personal data is handled is described in the <Link href="/privacy">Privacy Policy</Link>. Anyone can ask for their data to be deleted, as described on the{" "}
          <Link href="/data-deletion">User data deletion</Link> page.
        </p>

        <h2 id="availability">9. Availability and changes</h2>
        <p>
          We work to keep the platform available and secure, but it may be interrupted for maintenance, updates or reasons outside our control. Features may change as the platform
          develops or as connected services change their APIs.
        </p>

        <h2 id="ending">10. Suspension and ending access</h2>
        <p>
          Administrators may suspend or remove access at any time, for example when someone leaves the university or breaks these terms. Access to the platform ends when your role
          at the university no longer needs it.
        </p>

        <h2 id="liability">11. Disclaimers and liability</h2>
        <p>
          The platform is provided for the university&apos;s internal use &ldquo;as is&rdquo;. Analytics, sentiment scores and estimates are indicators, not guarantees. To the extent the
          law allows, {SITE.operator} is not liable for indirect or consequential loss arising from use of the platform or of connected third-party services.
        </p>

        <h2 id="law">12. Governing law</h2>
        <p>These terms are governed by the laws of India. The courts at Vadodara, Gujarat have jurisdiction.</p>

        <h2 id="contact">13. Contact</h2>
        <p>
          Questions about these terms: the {SITE.team}, <a href={`mailto:${SITE.email}`}>{SITE.email}</a>, {SITE.address.join(", ")}. See also{" "}
          <Link href="/contact">Contact Us</Link>.
        </p>
        <p>We may update these terms; the date at the top shows the latest version, and significant changes are announced to users.</p>
      </Prose>
    </>
  );
}
