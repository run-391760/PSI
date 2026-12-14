import { z } from "zod";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { structured } from "@/lib/providers/llm";
import { listPeople, type LinkedInPerson } from "./linkedin-people";

/**
 * "Suggest people to tag" for a LinkedIn post or comment: picks up to three of the brand's LinkedIn people
 * (from the team's notes and tags, e.g. "Won SIH 2025", "LeetCode 2400") whose experience relates to what the
 * author shared, and drafts a warm public comment that appreciates the effort and introduces them as people
 * who have been there — networking within the same college, never a sales pitch.
 */
const STOP = new Set("the a an and or of to in on for with my our your this that from at by is are was were be been it its as we i you they he she".split(" "));
const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#.-]*/gu) ?? []).filter((w) => w.length > 2 && !STOP.has(w));

/** People whose notes / tags share words with the post, best first (pure; fixture-tested). */
export function rankCandidates(post: string, people: Pick<LinkedInPerson, "urn" | "name" | "notes" | "tags">[], limit = 40) {
  const postWords = new Set(words(post));
  return people
    .filter((p) => p.name && (p.notes || p.tags.length))
    .map((p) => {
      const own = words(`${p.notes} ${p.tags.join(" ")}`);
      const score = own.reduce((n, w) => n + (postWords.has(w) ? 1 : 0), 0) + p.tags.reduce((n, t) => n + (post.toLowerCase().includes(t.toLowerCase()) ? 3 : 0), 0);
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

const SYSTEM = `You write public LinkedIn comments for Parul University's official page, replying to a post or comment by a student or alumnus.
Goal: warmly appreciate the author's effort, and — only when it genuinely fits — introduce up to three other Parul University people from the candidate list whose experience relates to what the author shared (for example someone who already won a hackathon, or has a strong LeetCode record), so students can learn from each other.
Rules:
- Appreciation first; specific to what the author did. Natural, human tone; no hashtags spam, at most two hashtags.
- Mention a chosen person by writing "@" followed by their exact name as given, and say in a few words how their experience could help (e.g. "@Riya Shah won SIH 2025 and could share how her team prepared").
- Never tell the author to network or contact anyone; frame it as celebrating both and noting the shared ground.
- Choose only from the candidates, and only when the notes clearly relate to the post. If none fit, mention nobody.
- 40 to 90 words. No promises, no admissions or fee claims, nothing the author did not say.`;

export async function suggestLinkedInTags(projectId: string, ticketId: string) {
  const [t] = await query<{ channel_kind: string; contact_urn: string | null; author: string | null; body: string | null }>(
    `SELECT t.channel_kind, c.handles->>'linkedin' AS contact_urn, COALESCE(NULLIF(c.name,''), 'the author') AS author,
            (SELECT m.body FROM cx_messages m WHERE m.ticket_id=t.id AND m.direction='in' ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS body
       FROM cx_tickets t LEFT JOIN cx_contacts c ON c.id=t.contact_id WHERE t.id=$1 AND t.project_id=$2`,
    [ticketId, projectId],
  );
  if (!t) throw new AppError("Ticket not found.", 404);
  if (t.channel_kind !== "linkedin") throw new AppError("Tagging people is for LinkedIn replies.");
  const post = (t.body ?? "").replace(/\n\n[^\n]{3,80}:\s+https?:\/\/\S+\s*$/, "").slice(0, 3000);
  const people = (await listPeople(projectId, "", 2000)).filter((p) => p.kind === "person" && p.urn !== t.contact_urn);
  const candidates = rankCandidates(post, people);
  if (!candidates.length)
    throw new AppError("No one to suggest yet. In Settings → LinkedIn People, add notes or tags to people (for example \"Won SIH 2025\" or \"LeetCode 2400\") so they can be suggested.");
  const list = candidates.map((p, i) => `${i + 1}. ${p.name} | ${p.urn} | ${[p.notes, p.tags.join(", ")].filter(Boolean).join(" | ")}`).join("\n");
  const { data } = await structured(SCHEMA, SYSTEM, `Author: ${t.author}\nTheir LinkedIn text:\n"""${post}"""\n\nCandidates (name | id | what they have done):\n${list}`, { effort: "low", maxTokens: 1200, timeoutMs: 60_000, name: "linkedin_tags" });
  const byUrn = new Map(candidates.map((p) => [p.urn, p]));
  const mentions = data.people
    .map((x) => byUrn.get(x.urn))
    .filter((p): p is LinkedInPerson => !!p && data.comment.includes(p.name))
    .map((p) => ({ name: p.name, urn: p.urn }));
  // Make sure every chosen person is written as "@Name" so the composer and LinkedIn tag them.
  let comment = data.comment.trim();
  for (const m of mentions) if (!comment.includes(`@${m.name}`)) comment = comment.replace(m.name, `@${m.name}`);
  return { comment, mentions, reasons: data.people.filter((x) => mentions.some((m) => m.urn === x.urn)).map((x) => ({ urn: x.urn, why: x.why })) };
}
