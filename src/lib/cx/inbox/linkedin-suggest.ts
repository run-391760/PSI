import { z } from "zod";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { structured } from "@/lib/providers/llm";
import { listPeople, peopleContext, toTagPerson, type LinkedInPerson, type TagPerson } from "./linkedin-people";

/**
 * "Suggest people to tag" for a LinkedIn post or comment: picks up to three of the brand's LinkedIn people whose
 * experience relates to what the author shared, and drafts a short public comment that appreciates the effort
 * and introduces them as people who have been there: networking within the same college, never a sales pitch.
 * It works for any faculty and niche (law moot courts, nursing clinicals, pharmacy research, design portfolios,
 * sports, startups, competitive exams, coding…): the post's field and related terms are read first, so people are
 * matched on meaning and department, not only on words the post happens to use.
 *
 * Grounding: the team's notes and tags on each person (e.g. "Won SIH 2025", "LeetCode 2400"), what each person
 * wrote or was tagged in on LinkedIn posts already in the inbox, and the brand's knowledge base (published
 * articles matching the post, e.g. the hackathon cell or placement-prep programme). LinkedIn profiles themselves
 * are not fetched: LinkedIn offers no API for that to apps and forbids scraping.
 */
const STOP = new Set("the a an and or of to in on for with my our your this that from at by is are was were be been it its as we i you they he she".split(" "));
const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#.-]*/gu) ?? []).filter((w) => w.length > 2 && !STOP.has(w));
export const MAX_WORDS = 35;
/** Words as a reader counts them ("@Riya Shah" is two). Pure. */
export const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

type Rankable = Pick<LinkedInPerson, "urn" | "name" | "notes" | "tags"> & { department?: string; context?: string[] };
/**
 * People whose notes, tags, department or LinkedIn context relate to the post, best first (pure; fixture-tested).
 * `topic` is what the post is about beyond its own words: its field / department and related terms.
 */
export function rankCandidates<P extends Rankable>(post: string, people: P[], limit = 40, topic: { field?: string; terms?: string[] } = {}): P[] {
  const extra = [topic.field ?? "", ...(topic.terms ?? [])].join(" ");
  const postWords = new Set(words(`${post} ${extra}`));
  const lower = `${post} ${extra}`.toLowerCase();
  const fieldWords = new Set(words(topic.field ?? ""));
  return people
    .filter((p) => p.name && (p.notes || p.tags.length || p.department || p.context?.length))
    .map((p) => {
      const own = new Set(words(`${p.notes} ${p.tags.join(" ")}`));
      const seen = new Set(words((p.context ?? []).join(" ")));
      let score = 0;
      for (const w of own) if (postWords.has(w)) score += 2; // the team's own notes weigh most
      for (const w of seen) if (postWords.has(w) && !own.has(w)) score += 0.5;
      for (const t of p.tags) if (lower.includes(t.toLowerCase())) score += 3;
      const dept = words(p.department ?? "");
      if (dept.some((w) => fieldWords.has(w))) score += 3; // same faculty / department as the post
      else if (dept.some((w) => postWords.has(w))) score += 1.5;
      return { p, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.p);
}

const SCHEMA = z.object({
  people: z.array(z.object({ urn: z.string(), why: z.string() })).max(3),
  comment: z.string(),
});

const TOPIC = z.object({ field: z.string(), terms: z.array(z.string()).max(15) });
const TOPIC_SYSTEM = `Read a LinkedIn post by a university student or alumnus. Return:
- field: the academic field, faculty or department it belongs to (e.g. "Law", "Nursing", "Pharmacy", "Computer Science", "Design", "Management", "Mechanical Engineering", "Agriculture", "Performing Arts", "Sports"), or "General".
- terms: up to 15 short related keywords a mentor's profile might contain, including synonyms and the niche (e.g. for a moot court win: moot court, litigation, advocacy, mooting, legal research, law).`;

const SYSTEM = `You write public LinkedIn comments for Parul University's official page, replying to a post or comment by a student or alumnus.
Goal: warmly appreciate the author's effort, and, only when it genuinely fits, introduce up to three other Parul University people from the candidate list whose experience relates to what the author shared, so students can learn from each other. This works for every faculty and niche: a hackathon winner for a hackathon post, a national moot court finalist for a law student's moot, a nurse who topped clinicals for a nursing student, a pharmacy researcher with a published paper, a designer whose portfolio got them placed, a state-level athlete, a founder from the incubation centre, someone who cleared GATE, UPSC or CA.
Rules:
- LENGTH: 25 to ${MAX_WORDS} words in total, never more. One or two short sentences. No hashtags.
- Appreciation first, specific to what the author did. Natural, human tone, like a proud mentor, not a brand.
- Mention a chosen person by writing "@" followed by their exact name as given, with a few words on how their experience could help (e.g. "@Riya Shah, who argued at the national moot finals, would enjoy hearing about it").
- Never tell the author to network or contact anyone; celebrate both and note the shared ground.
- Choose only from the candidates, and only when their notes, department or LinkedIn activity clearly relate to the post; prefer people from the same field. If none fit, mention nobody.
- Use university facts only from the knowledge base excerpts, and only when relevant. No promises, no admissions or fee claims, nothing the author did not say.`;

export async function suggestLinkedInTags(projectId: string, ticketId: string, how: { allowNoCandidates?: boolean } = {}): Promise<{ comment: string; mentions: TagPerson[]; reasons: { urn: string; why: string }[] }> {
  const [t] = await query<{ channel_kind: string; contact_urn: string | null; author: string | null; body: string | null }>(
    `SELECT t.channel_kind, c.handles->>'linkedin' AS contact_urn, COALESCE(NULLIF(c.name,''), 'the author') AS author,
            (SELECT m.body FROM cx_messages m WHERE m.ticket_id=t.id AND m.direction='in' ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS body
       FROM cx_tickets t LEFT JOIN cx_contacts c ON c.id=t.contact_id WHERE t.id=$1 AND t.project_id=$2`,
    [ticketId, projectId],
  );
  if (!t) throw new AppError("Ticket not found.", 404);
  if (t.channel_kind !== "linkedin") throw new AppError("Tagging people is for LinkedIn replies.");
  const post = (t.body ?? "").replace(/\n\n[^\n]{3,80}:\s+https?:\/\/\S+\s*$/, "").slice(0, 3000);
  const people = (await listPeople(projectId, "", 2000)).filter((p) => p.kind === "person" && p.name && p.urn !== t.contact_urn);
  const context = await peopleContext(projectId, people.map((p) => p.urn), 2);
  const route = (await import("@/lib/cx/ai-routing")).aiRoute("replies");
  const opts = { effort: "low" as const, maxTokens: 800, timeoutMs: 60_000, name: "linkedin_tags", ...(route ? { providers: route, ignorePin: true } : {}) };
  // The post's field and related terms, so people match on meaning across every department and niche.
  const topic = await structured(TOPIC, TOPIC_SYSTEM, post.slice(0, 2000), { ...opts, maxTokens: 300, name: "linkedin_topic" }).then((r) => r.data).catch(() => ({ field: "", terms: [] as string[] }));
  const candidates = rankCandidates(post, people.map((p) => toTagPerson(p, context.get(p.urn) ?? [])), 30, topic);
  const authorName = t.author && !/^(the author|LinkedIn member|LinkedIn page)$/i.test(t.author) ? t.author.replace(/^@/, "").trim() : null;
  if (!candidates.length && !how.allowNoCandidates)
    throw new AppError("No one to suggest yet. In Settings → LinkedIn People, add a department, notes or tags to people (for example \"Faculty of Law · National moot finalist\" or \"Won SIH 2025\") so they can be suggested.");
  const { searchKb, articleTexts } = await import("@/lib/cx/insights/kb");
  const hits = await searchKb(projectId, `${topic.field} ${topic.terms.join(" ")} ${post.slice(0, 400)}`, 3).catch(() => []);
  const kb = (await articleTexts(projectId, hits.map((h) => h.id), 700).catch(() => [])).map((a) => `- ${a.title}: ${a.body.replace(/\s+/g, " ")}`).join("\n");
  const list = candidates
    .map((p, i) => `${i + 1}. ${p.name} | ${p.urn} | ${p.department || "department not set"} | ${[p.notes, p.tags.join(", ")].filter(Boolean).join(" | ") || "no notes"}${p.context.length ? ` | On LinkedIn: ${p.context.join(" / ")}` : ""}`)
    .join("\n");
  const prompt = `Author: ${authorName ? `${authorName} (begin by addressing them as "@${authorName}")` : "unknown name (do not invent one)"}\nTheir LinkedIn text:\n"""${post}"""\n\nPost field: ${topic.field || "unknown"}\n\nCandidates (name | id | department | team notes | LinkedIn activity):\n${list}${kb ? `\n\nKnowledge base excerpts (Parul University facts):\n${kb}` : ""}`;
  let { data } = await structured(SCHEMA, SYSTEM, prompt, opts);
  // Hold the length: one rewrite when the model ran long.
  if (wordCount(data.comment) > MAX_WORDS)
    data = (await structured(SCHEMA, SYSTEM, `${prompt}\n\nYour draft was ${wordCount(data.comment)} words; rewrite it in at most ${MAX_WORDS} words, keeping the same people:\n"""${data.comment}"""`, opts)).data;
  const byUrn = new Map(candidates.map((p) => [p.urn, p]));
  const mentions = data.people
    .map((x) => byUrn.get(x.urn))
    .filter((p): p is TagPerson => !!p && data.comment.includes(p.name))
    .filter((p, i, a) => a.indexOf(p) === i);
  // Make sure every chosen person is written as "@Name" so the composer and LinkedIn tag them.
  let comment = data.comment.trim();
  for (const m of mentions) if (!comment.includes(`@${m.name}`)) comment = comment.replace(m.name, `@${m.name}`);
  // The author themself, tagged when LinkedIn has given us their name (congratulating someone by tag notifies them).
  if (authorName && t.contact_urn && comment.includes(`@${authorName}`) && !mentions.some((m) => m.urn === t.contact_urn))
    mentions.unshift({ urn: t.contact_urn, name: authorName, notes: "", tags: [], photo_url: "", profile_url: "", department: "", context: ["Author of this post"] });
  return { comment, mentions, reasons: data.people.filter((x) => mentions.some((m) => m.urn === x.urn)).map((x) => ({ urn: x.urn, why: x.why })) };
}
