import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";

/**
 * Naming LinkedIn members in one click. LinkedIn's API sends only an ID for members who mention the page, and
 * its pages need a sign-in, so the server can't read the name. Instead:
 * - unnamedMembers: every "LinkedIn member" still waiting for a name, with the mention post to open (new mentions
 *   show up here as they are pulled);
 * - the "Send name to Nerve Signal" bookmark, clicked on that post in the user's own signed-in browser, reads the
 *   author's name and profile link from the page they're looking at and calls saveFromBrowser, which names the
 *   member on every ticket.
 */
export type UnnamedMember = { urn: string; post: string; ticketId: string; ticketNumber: number; tickets: number; lastSeen: string; preview: string };

export async function unnamedMembers(projectId: string, limit = 200): Promise<UnnamedMember[]> {
  const rows = await query<{ urn: string; post: string; ticket_id: string; number: number; tickets: number; last_seen: string; preview: string }>(
    `SELECT DISTINCT ON (c.handles->>'linkedin') c.handles->>'linkedin' AS urn, substring(t.external_thread_id from 5) AS post, t.id AS ticket_id, t.number,
            (SELECT count(*)::int FROM cx_tickets x WHERE x.contact_id=c.id) AS tickets, c.last_seen,
            left(regexp_replace(COALESCE((SELECT m.body FROM cx_messages m WHERE m.ticket_id=t.id AND m.direction='in' ORDER BY m.created_at LIMIT 1), t.subject), '\\s+', ' ', 'g'), 160) AS preview
       FROM cx_contacts c JOIN cx_tickets t ON t.contact_id=c.id
      WHERE c.project_id=$1 AND c.name IN ('','LinkedIn member') AND c.handles->>'linkedin' LIKE 'urn:li:person:%'
        AND t.external_thread_id LIKE 'lip|urn:li:%'
      ORDER BY c.handles->>'linkedin', t.created_at DESC`,
    [projectId],
  );
  return rows
    .map((r) => ({ urn: r.urn, post: r.post, ticketId: r.ticket_id, ticketNumber: r.number, tickets: r.tickets, lastSeen: new Date(r.last_seen).toISOString(), preview: r.preview ?? "" }))
    .sort((a, b) => b.lastSeen.localeCompare(a.lastSeen))
    .slice(0, limit);
}

/** The post URN in a LinkedIn post address (…/feed/update/urn:li:share:123/), else null (pure). */
export function postUrnOf(url: string): string | null {
  return /(urn:li:(?:share|ugcPost|activity):\d+)/.exec(decodeURIComponent(url))?.[1] ?? null;
}
/** A clean profile link (https://www.linkedin.com/in/slug/) from what the page linked, else "" (pure). */
export function profileOf(url: string): string {
  const m = /linkedin\.com\/in\/([\w%-]+)/i.exec(url);
  return m ? `https://www.linkedin.com/in/${decodeURIComponent(m[1]!)}/` : "";
}
/** The author's name as LinkedIn shows it, without the extras on the same line ("• 2nd", "Verified") (pure). */
export function cleanName(raw: string): string {
  return raw.split(/\n|•|·/)[0]!.replace(/\b(Verified|Premium|Author)\b/gi, "").replace(/\s+/g, " ").trim().slice(0, 120);
}

/**
 * Save a name sent from the user's browser: the member is found by their ID (passed from the queue) or by the
 * post (its number, whatever kind of post address LinkedIn showed), in brands the user can work in.
 */
export async function saveFromBrowser(userId: string, input: { ns?: string | null; url?: string | null; name: string; link?: string | null }) {
  const name = cleanName(input.name ?? "");
  if (name.length < 2) throw new AppError("The bookmark couldn't read the author's name on that page.");
  const { listCxBrands } = await import("@/lib/cx/context");
  const brands = (await listCxBrands(userId)).filter((b) => b.role !== "viewer").map((b) => b.id);
  if (!brands.length) throw new AppError("You can't edit any brand.", 403);
  let targets: { project_id: string; urn: string }[] = [];
  if (input.ns && /^urn:li:person:[\w-]+$/.test(input.ns))
    targets = await query("SELECT DISTINCT project_id, handles->>'linkedin' AS urn FROM cx_contacts WHERE project_id = ANY($1) AND handles->>'linkedin'=$2", [brands, input.ns]);
  if (!targets.length && input.url) {
    const post = postUrnOf(input.url);
    const num = post?.split(":").pop();
    if (num)
      targets = await query(
        `SELECT DISTINCT t.project_id, c.handles->>'linkedin' AS urn FROM cx_tickets t JOIN cx_contacts c ON c.id=t.contact_id
          WHERE t.project_id = ANY($1) AND t.external_thread_id LIKE 'lip|urn:li:%' AND t.external_thread_id LIKE '%:' || $2 AND c.handles->>'linkedin' LIKE 'urn:li:person:%'`,
        [brands, num],
      );
  }
  if (!targets.length) throw new AppError("This post isn't a mention in Nerve Signal yet (or its author already has a name). Open it from Unnamed LinkedIn members.");
  const { nameLinkedInPerson } = await import("./linkedin-people");
  for (const t of targets) await nameLinkedInPerson(t.project_id, t.urn, name, profileOf(input.link ?? ""));
  const { track } = await import("@/lib/cx/admin/activity");
  for (const t of targets) await track(t.project_id, "linkedin.name", name, "from the browser bookmark");
  return { name, profile: profileOf(input.link ?? ""), brands: new Set(targets.map((t) => t.project_id)).size };
}
