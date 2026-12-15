import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { hasLittleMarkup, parseLittleText, type LinkedInSpan } from "./linkedin-text";

/**
 * The brand's LinkedIn people: members and organizations seen in LinkedIn content about the brand. Names come
 * from the content itself — every @mention in a post carries the person's name and URN — never from
 * LinkedIn's Profile API (approval-gated, and its data may not be stored). The team adds notes and tags
 * (e.g. "Won SIH 2025", "LeetCode 2400") so replies can tag the right people.
 */
export type LinkedInPerson = {
  urn: string; name: string; notes: string; tags: string[]; seen: number; last_seen_at: string; kind: "person" | "organization";
  /** Set by the team: LinkedIn gives apps no member photos or profile links (Profile API is partner-only). */
  photo_url: string; profile_url: string;
  /** Faculty, department or programme, e.g. "Faculty of Law", "Nursing", "B.Des". */
  department: string;
};
/** What the composer needs to show and tag a person (hover card: photo, notes, where they were seen). */
export type TagPerson = Pick<LinkedInPerson, "urn" | "name" | "notes" | "tags" | "photo_url" | "profile_url" | "department"> & { context: string[] };

const kindOf = (urn: string): LinkedInPerson["kind"] => (/^urn:li:(organization|company):/.test(urn) ? "organization" : "person");

/** Record people from mention spans (with names) and authors (URN only; name filled when a mention names them). */
export async function learnPeople(projectId: string, spans: LinkedInSpan[], authorUrns: string[] = []) {
  const named = new Map<string, string>();
  for (const s of spans) if (s.kind === "mention" && /^urn:li:/.test(s.urn) && s.name.trim()) named.set(s.urn, s.name.trim().slice(0, 120));
  for (const [urn, name] of named)
    await query(
      `INSERT INTO cx_linkedin_people(project_id, urn, name, seen) VALUES($1,$2,$3,1)
       ON CONFLICT(project_id, urn) DO UPDATE SET name=CASE WHEN cx_linkedin_people.name='' THEN excluded.name ELSE cx_linkedin_people.name END,
         seen=cx_linkedin_people.seen+1, last_seen_at=now()`,
      [projectId, urn, name],
    );
  for (const urn of new Set(authorUrns.filter((u) => /^urn:li:person:/.test(u) && !named.has(u))))
    await query(
      `INSERT INTO cx_linkedin_people(project_id, urn, seen) VALUES($1,$2,1)
       ON CONFLICT(project_id, urn) DO UPDATE SET seen=cx_linkedin_people.seen+1, last_seen_at=now()`,
      [projectId, urn],
    );
}

/** A username from a LinkedIn profile link (…/in/riya-shah/ → riya-shah). Pure. */
export const usernameOf = (profileUrl: string) => /linkedin\.com\/(?:in|company|school)\/([^/?#]+)/i.exec(profileUrl)?.[1] ?? "";
/** A LinkedIn link for a username: members under /in/, pages under /company/. Pure. */
export const profileLink = (urn: string, username: string) => (username ? `https://www.linkedin.com/${/^urn:li:(organization|company):/.test(urn) ? "company" : "in"}/${username}/` : "");

/**
 * Record what LinkedIn says about members and pages (comment decoration, organizationsLookup). LinkedIn's own
 * name and username replace blanks; a team-entered profile link is kept; LinkedIn photos (expiring CDN links)
 * replace blanks and older LinkedIn photos, never a photo the team set from elsewhere.
 */
export async function learnIdentities(projectId: string, list: { urn: string; name: string; username: string; photo: string }[]) {
  for (const p of list) {
    if (!/^urn:li:(person|organization):/.test(p.urn)) continue;
    await query(
      `INSERT INTO cx_linkedin_people(project_id, urn, name, profile_url, photo_url) VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(project_id, urn) DO UPDATE SET
         name=CASE WHEN excluded.name<>'' THEN excluded.name ELSE cx_linkedin_people.name END,
         profile_url=CASE WHEN cx_linkedin_people.profile_url='' THEN excluded.profile_url ELSE cx_linkedin_people.profile_url END,
         photo_url=CASE WHEN excluded.photo_url<>'' AND (cx_linkedin_people.photo_url='' OR cx_linkedin_people.photo_url LIKE 'https://media.licdn.com/%') THEN excluded.photo_url ELSE cx_linkedin_people.photo_url END,
         last_seen_at=now()`,
      [projectId, p.urn, p.name.slice(0, 120), profileLink(p.urn, p.username), p.photo.slice(0, 2000)],
    );
  }
  if (list.length) await fixLinkedInBacklog(projectId, 0);
}

/** Known name and username for these URNs. */
export async function identitiesFor(projectId: string, urns: string[]) {
  const list = [...new Set(urns.filter(Boolean))];
  if (!list.length) return new Map<string, { name: string; username: string }>();
  const rows = await query<{ urn: string; name: string; profile_url: string }>("SELECT urn, name, profile_url FROM cx_linkedin_people WHERE project_id=$1 AND urn = ANY($2)", [projectId, list]);
  return new Map(rows.map((r) => [r.urn, { name: r.name, username: usernameOf(r.profile_url) }]));
}

/** Known names for these URNs (people the brand's content has named). */
export async function namesFor(projectId: string, urns: string[]) {
  const list = [...new Set(urns.filter(Boolean))];
  if (!list.length) return new Map<string, string>();
  const rows = await query<{ urn: string; name: string }>("SELECT urn, name FROM cx_linkedin_people WHERE project_id=$1 AND urn = ANY($2) AND name<>''", [projectId, list]);
  return new Map(rows.map((r) => [r.urn, r.name]));
}

/**
 * Bring stored LinkedIn messages up to date: raw little text (saved before it was parsed) becomes clean text
 * with spans, its people are learned, and "LinkedIn member" contacts and authors get a name once one is known.
 * Bounded per run; repeats until nothing is left.
 */
export async function fixLinkedInBacklog(projectId: string, limit = 200) {
  const raw = await query<{ id: string; ticket_id: string; body: string }>(
    `SELECT m.id, m.ticket_id, m.body FROM cx_messages m JOIN cx_tickets t ON t.id=m.ticket_id
      WHERE t.project_id=$1 AND t.channel_kind='linkedin' AND (m.body LIKE '%](urn:li:%' OR m.body LIKE '%{hashtag|%') LIMIT $2`,
    [projectId, limit],
  );
  for (const m of raw) {
    if (!hasLittleMarkup(m.body)) continue;
    const r = parseLittleText(m.body);
    await query("UPDATE cx_messages SET body=$2 WHERE id=$1", [m.id, r.text]);
    await query("INSERT INTO cx_inbox_message_meta(message_id, rich) VALUES($1,$2::jsonb) ON CONFLICT(message_id) DO UPDATE SET rich=$2::jsonb", [m.id, JSON.stringify(r.spans)]);
    await learnPeople(projectId, r.spans);
  }
  const subjects = await query<{ id: string; subject: string }>(
    "SELECT id, subject FROM cx_tickets WHERE project_id=$1 AND channel_kind='linkedin' AND (subject LIKE '%](urn:li:%' OR subject LIKE '%{hashtag|%') LIMIT $2",
    [projectId, limit],
  );
  for (const t of subjects) await query("UPDATE cx_tickets SET subject=$2 WHERE id=$1", [t.id, parseLittleText(t.subject).text.slice(0, 300)]);
  // Names and usernames learned since: contacts and message authors still shown as the placeholder.
  await query(
    `UPDATE cx_contacts c SET name=p.name FROM cx_linkedin_people p
      WHERE c.project_id=$1 AND p.project_id=$1 AND p.name<>'' AND c.handles->>'linkedin'=p.urn AND (c.name IS NULL OR c.name IN ('','LinkedIn member','LinkedIn page'))`,
    [projectId],
  );
  await query(
    `UPDATE cx_contacts c SET attributes=COALESCE(c.attributes,'{}'::jsonb) || jsonb_build_object('username', substring(p.profile_url from 'linkedin\\.com/(?:in|company|school)/([^/?#]+)'))
       FROM cx_linkedin_people p
      WHERE c.project_id=$1 AND p.project_id=$1 AND p.profile_url<>'' AND c.handles->>'linkedin'=p.urn
        AND COALESCE(c.attributes->>'username','') IS DISTINCT FROM COALESCE(substring(p.profile_url from 'linkedin\\.com/(?:in|company|school)/([^/?#]+)'),'')`,
    [projectId],
  );
  await query(
    `UPDATE cx_messages m SET author_name=p.name FROM cx_tickets t, cx_contacts c, cx_linkedin_people p
      WHERE m.ticket_id=t.id AND t.project_id=$1 AND t.channel_kind='linkedin' AND m.direction='in' AND m.author_name IN ('LinkedIn member','LinkedIn page')
        AND c.id=t.contact_id AND p.project_id=$1 AND p.urn=c.handles->>'linkedin' AND p.name<>''`,
    [projectId],
  );
  return raw.length + subjects.length;
}

/** The directory, most relevant first: search by name, notes or tags. */
export async function listPeople(projectId: string, q = "", limit = 200): Promise<LinkedInPerson[]> {
  const term = q.trim().toLowerCase();
  const rows = await query<Omit<LinkedInPerson, "kind">>(
    `SELECT urn, name, notes, tags, seen, last_seen_at, photo_url, profile_url, department FROM cx_linkedin_people
      WHERE project_id=$1 AND ($2='' OR lower(name) LIKE $3 OR lower(notes) LIKE $3 OR lower(tags::text) LIKE $3 OR lower(department) LIKE $3)
      ORDER BY (name='') , (notes='' AND tags='[]'::jsonb AND department=''), seen DESC, last_seen_at DESC LIMIT $4`,
    [projectId, term, `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`, limit],
  );
  return rows.map((r) => ({ ...r, tags: Array.isArray(r.tags) ? r.tags : [], last_seen_at: new Date(r.last_seen_at).toISOString(), kind: kindOf(r.urn) }));
}

/**
 * Each person's LinkedIn context from posts and comments already in the inbox: text they wrote, and posts that
 * tagged them (newest first, `perPerson` excerpts of up to 220 characters). This is the only LinkedIn content
 * the platform reads about members; profiles themselves are not fetched or scraped (LinkedIn's terms forbid it).
 */
export async function peopleContext(projectId: string, urns: string[], perPerson = 2): Promise<Map<string, string[]>> {
  const want = new Set(urns.filter(Boolean));
  const out = new Map<string, string[]>();
  if (!want.size) return out;
  const rows = await query<{ body: string; rich: LinkedInSpan[] | null; author: string | null }>(
    `SELECT m.body, mm.rich, c.handles->>'linkedin' AS author FROM cx_messages m
       JOIN cx_tickets t ON t.id=m.ticket_id LEFT JOIN cx_contacts c ON c.id=t.contact_id
       LEFT JOIN cx_inbox_message_meta mm ON mm.message_id=m.id
      WHERE t.project_id=$1 AND t.channel_kind='linkedin' AND m.direction='in' AND m.created_at > now() - interval '365 days'
      ORDER BY m.created_at DESC LIMIT 3000`,
    [projectId],
  );
  const add = (urn: string, body: string, how: string) => {
    if (!want.has(urn)) return;
    const list = out.get(urn) ?? [];
    if (list.length >= perPerson) return;
    const text = body.replace(/\s+/g, " ").trim();
    const ex = `${how}: “${text.length > 220 ? `${text.slice(0, 219)}…` : text}”`;
    if (!list.includes(ex)) out.set(urn, [...list, ex]);
  };
  for (const r of rows) {
    if (r.author) add(r.author, r.body, "Wrote");
    for (const s of Array.isArray(r.rich) ? r.rich : []) if (s.kind === "mention" && s.urn !== r.author) add(s.urn, r.body, "Tagged in");
  }
  return out;
}

/** People to tag, with their context, for the composer's "@" search. */
export async function tagPeople(projectId: string, q: string, limit = 8): Promise<TagPerson[]> {
  const list = (await listPeople(projectId, q, limit)).filter((p) => p.name);
  const ctx = await peopleContext(projectId, list.map((p) => p.urn), 1);
  return list.map((p) => toTagPerson(p, ctx.get(p.urn) ?? []));
}
export const toTagPerson = (p: LinkedInPerson, context: string[]): TagPerson => ({ urn: p.urn, name: p.name, notes: p.notes, tags: p.tags, photo_url: p.photo_url, profile_url: p.profile_url, department: p.department, context });

/** A team-entered link: an https LinkedIn profile, or an https image. Empty when blank; throws when not valid. Pure. */
export function cleanLink(v: unknown, kind: "profile" | "photo"): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (kind === "profile") {
    const m = /^(?:https?:\/\/)?(?:[\w-]+\.)?linkedin\.com\/(in|company|school)\/([^/?#\s]+)\/?/i.exec(s);
    if (!m) throw new AppError("Profile link must be a LinkedIn profile, like https://www.linkedin.com/in/name/");
    return `https://www.linkedin.com/${m[1].toLowerCase()}/${m[2]}/`;
  }
  if (!/^https:\/\/\S+$/.test(s) || s.length > 2000) throw new AppError("Photo must be an https image link.");
  return s;
}

/** Departments already used for this brand's people (suggestions in the editor). */
export async function departments(projectId: string) {
  const rows = await query<{ department: string }>("SELECT DISTINCT department FROM cx_linkedin_people WHERE project_id=$1 AND department<>'' ORDER BY department LIMIT 200", [projectId]);
  return rows.map((r) => r.department);
}

/** Clean tags: trimmed, de-duplicated, at most 12 of 40 characters. Pure; fixture-tested. */
export function cleanTags(tags: unknown): string[] {
  const list = Array.isArray(tags) ? tags : typeof tags === "string" ? tags.split(",") : [];
  const out: string[] = [];
  for (const t of list) {
    const v = String(t).trim().replace(/\s+/g, " ").slice(0, 40);
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out.slice(0, 12);
}

/** The team's own details on a person: a name (when LinkedIn content never gave one), notes and tags. */
export async function savePerson(projectId: string, urn: string, input: { name?: string; notes?: string; tags?: unknown; photo_url?: string; profile_url?: string; department?: string }) {
  if (!/^urn:li:(person|organization|company):[\w-]+$/.test(urn)) throw new AppError("Not a LinkedIn member or organization.");
  const photo = cleanLink(input.photo_url, "photo"), profile = cleanLink(input.profile_url, "profile");
  await query(
    `INSERT INTO cx_linkedin_people(project_id, urn, name, notes, tags, photo_url, profile_url, department) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8)
     ON CONFLICT(project_id, urn) DO UPDATE SET name=CASE WHEN $3<>'' THEN $3 ELSE cx_linkedin_people.name END, notes=$4, tags=$5::jsonb, photo_url=$6, profile_url=$7, department=$8`,
    [projectId, urn, (input.name ?? "").trim().slice(0, 120), (input.notes ?? "").trim().slice(0, 1000), JSON.stringify(cleanTags(input.tags)), photo, profile, (input.department ?? "").trim().replace(/\s+/g, " ").slice(0, 80)],
  );
  // A name given by the team also fixes that person's existing tickets and contact.
  await fixLinkedInBacklog(projectId, 0).catch(() => {});
}

/**
 * Give a LinkedIn member their name (and profile link) from a ticket, when LinkedIn did not send it: only those two
 * fields change (the team's notes and tags stay), and their contact and messages update at once.
 */
export async function nameLinkedInPerson(projectId: string, urn: string, name: string, profileUrl = "") {
  if (!/^urn:li:person:[\w-]+$/.test(urn)) throw new AppError("Not a LinkedIn member.");
  const n = name.trim().replace(/\s+/g, " ").slice(0, 120);
  if (n.length < 2) throw new AppError("Enter their name as it appears on LinkedIn.");
  const link = cleanLink(profileUrl, "profile");
  await query(
    `INSERT INTO cx_linkedin_people(project_id, urn, name, profile_url) VALUES($1,$2,$3,$4)
     ON CONFLICT(project_id, urn) DO UPDATE SET name=$3, profile_url=CASE WHEN $4<>'' THEN $4 ELSE cx_linkedin_people.profile_url END`,
    [projectId, urn, n, link],
  );
  // Replace the placeholder everywhere this member appears, including names set before.
  await query("UPDATE cx_contacts SET name=$3 WHERE project_id=$1 AND handles->>'linkedin'=$2", [projectId, urn, n]);
  await fixLinkedInBacklog(projectId, 0);
}
