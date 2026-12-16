import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { analyzeText } from "@/lib/cx/ai";
import { aiSentiments } from "@/lib/cx/sentiment-ai";
import type { Project } from "@/lib/projects";
import { PartialFetchError, fetchSource, type RawMention } from "./connectors";
import { dbIndicStore, endIndicRun, enrichIndic, runBudget, startIndicRun, type IndicBudget } from "./indic";
import { listTopics, markTopicFetched, sourceStatuses, topicSpec, type FetchReport, type Topic } from "./data";
import { LISTEN_SOURCES, STRICT_MATCH, isExcluded, type ListenSource } from "./sources";
import { isDue, matchesSpec, rejectReason } from "./topic-query";

type TopicLike = Pick<Topic, "keywords" | "excluded" | "languages"> & Partial<Pick<Topic, "and_contains" | "exclude_authors" | "exclude_sites" | "countries" | "min_followers" | "verified_only">>;

/**
 * Filter a source's raw results against a topic and analyze them: CONTAINS (strict sources only; other
 * engines matched the full article server-side), AND CONTAINS (strict sources), DOES NOT CONTAIN (always),
 * excluded authors/sites, languages, countries, minimum followers and verified-only (see topic-query.ts).
 */
/** The words in a link's path: "/r/paruluniversity/comments/a1/parul_university_mca/" → "r paruluniversity comments a1 parul university mca". Pure. */
export const linkWords = (url: string) => { try { return decodeURIComponent(new URL(url).pathname).replace(/[/_+-]+/g, " ").trim(); } catch { return ""; } };

export function prepareMentions(raw: RawMention[], topic: TopicLike, source: ListenSource, opts: { keepAll?: boolean } = {}) {
  const spec = topicSpec({ and_contains: [], exclude_authors: [], exclude_sites: [], countries: [], min_followers: 0, verified_only: false, ...topic });
  const seen = new Set<string>();
  return raw.flatMap((r) => {
    if (seen.has(r.externalId)) return [];
    seen.add(r.externalId);
    const text = `${r.title} ${r.body}`.trim();
    if (!text) return [];
    // Reddit comments rarely repeat the brand's name; their link carries the post's title and subreddit
    // (/r/paruluniversity/comments/x/parul_university_online_mca/…), so keywords are matched there too.
    const matchText = source === "reddit" && r.url ? `${text} ${linkWords(r.url)}` : text;
    if (!opts.keepAll && !r.trusted && (STRICT_MATCH[source] ? !matchesSpec(matchText, spec) : isExcluded(text, spec.excluded))) return [];
    const a = analyzeText(text);
    const language = r.language ?? a.language;
    if (rejectReason({ ...r, language, site: source === "news" ? r.authorHandle : null }, spec)) return [];
    // Star ratings are a stronger sentiment signal than the lexicon for reviews.
    const rating = r.engagement.rating;
    const sentiment = rating == null ? a.sentiment : rating <= 2 ? "negative" : rating >= 4 ? "positive" : "neutral";
    return [{ ...r, language, sentiment, sentimentScore: a.sentimentScore, intent: a.intent }];
  });
}

/**
 * Store analyzed mentions (deduped per source id); returns ids and how many were new. New Indian-language
 * mentions are first translated and re-scored by Sarvam (indic.ts) within `indic`, the run's shared
 * budget (when none is given: the project's open ingest run, else a small one for this call); that step never throws.
 */
export async function storeMentions(projectId: string, topicId: string | null, source: string, prepared: ReturnType<typeof prepareMentions>, opts: { indic?: IndicBudget } = {}) {
  const rows = await enrichIndic(prepared, opts.indic ?? runBudget(projectId), dbIndicStore(projectId, source));
  await scoreNewWithAi(projectId, source, rows);
  let inserted = 0;
  const ids: string[] = [];
  for (const r of rows) {
    const tone = r as { emotion?: string; sarcasm?: boolean; humor?: boolean };
    const res = await query(
      `INSERT INTO cx_mentions(id,project_id,topic_id,source,external_id,url,author,author_handle,author_followers,title,body,language,country,published_at,sentiment,sentiment_score,intent,engagement,translation,sentiment_source,emotion,sarcasm,humor)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20,$21,$22,$23)
       ON CONFLICT(project_id,source,external_id) DO UPDATE SET engagement=excluded.engagement, author_followers=COALESCE(excluded.author_followers, cx_mentions.author_followers), topic_id=COALESCE(cx_mentions.topic_id, excluded.topic_id)
       RETURNING id, (xmax = 0) inserted`,
      [
        randomUUID(), projectId, topicId, source, r.externalId.slice(0, 500), r.url, r.author.slice(0, 200), r.authorHandle, r.authorFollowers,
        r.title.slice(0, 500), r.body.slice(0, 8000), r.language, r.country, r.publishedAt, r.sentiment, r.sentimentScore, r.intent, JSON.stringify(r.engagement),
        ((r as { translation?: string }).translation ?? "").slice(0, 8000) || null,
        (r as { sentimentSource?: string }).sentimentSource ?? (r.engagement.rating != null ? "rating" : null),
        tone.emotion ?? null, tone.sarcasm ?? null, tone.humor ?? null,
      ],
    );
    const row = res[0] as { id?: string; inserted?: boolean } | undefined;
    // Every topic that finds the mention (another topic may have found it first).
    if (row?.id && topicId) await query("INSERT INTO cx_mention_topics(mention_id,topic_id,project_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [row.id, topicId, projectId]).catch(() => {});
    if (row?.inserted) inserted++;
    if (row?.id && row?.inserted) ids.push(row.id); // new mentions only (used for auto-ticketing)
    if (row?.id && r.media?.length)
      await query("INSERT INTO cx_listening_media(mention_id,project_id,media) VALUES($1,$2,$3::jsonb) ON CONFLICT(mention_id) DO UPDATE SET media=excluded.media", [row.id, projectId, JSON.stringify(r.media.slice(0, 8))]);
  }
  return { inserted, ids };
}

/**
 * Gemini sentiment (Sarvam fallback) for mentions not stored yet: stored ones keep their score and any manual
 * correction. Star-rated reviews keep the rating-based label. Changes rows in place; never throws.
 */
async function scoreNewWithAi(projectId: string, source: string, rows: ReturnType<typeof prepareMentions>) {
  try {
    const ids = rows.map((r) => r.externalId.slice(0, 500));
    if (!ids.length) return;
    const known = new Set((await query<{ external_id: string }>("SELECT external_id FROM cx_mentions WHERE project_id=$1 AND source=$2 AND external_id = ANY($3)", [projectId, source, ids])).map((r) => r.external_id));
    const todo = rows.filter((r, i) => !known.has(ids[i]) && r.engagement.rating == null);
    if (!todo.length) return;
    const scores = await aiSentiments(todo.map((r) => (r as { translation?: string }).translation || `${r.title} ${r.body}`.trim()));
    todo.forEach((r, i) => {
      const s = scores[i];
      if (s) { r.sentiment = s.sentiment; r.sentimentScore = s.score; Object.assign(r, { sentimentSource: "ai", emotion: s.emotion, sarcasm: s.sarcasm, humor: s.humor }); }
    });
  } catch (e) {
    console.warn(`[listening] AI sentiment skipped: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Fetch every active, due topic from its preferred sources and store new mentions, then the brand's tracked
 * public profiles (More Social Profiles). Paused topics are skipped (no data accumulates); topics whose fetch
 * frequency hasn't elapsed are skipped unless the run is manual.
 */
export async function ingestBrand(project: Project, progress: (done: number, total: number, message: string) => Promise<void>, cancelled: () => Promise<boolean> = async () => false, opts: { manual?: boolean } = {}) {
  // One Sarvam budget for the whole run: topic sources get it explicitly, tracked profiles through runBudget().
  const indic = startIndicRun(project.id);
  try {
    return await ingestRun(project, progress, cancelled, opts, indic);
  } finally {
    endIndicRun(project.id, indic);
  }
}

async function ingestRun(project: Project, progress: (done: number, total: number, message: string) => Promise<void>, cancelled: () => Promise<boolean>, opts: { manual?: boolean }, indic: IndicBudget) {
  const now = new Date();
  const topics = (await listTopics(project.id)).filter((t) => t.active && isDue(t.fetch_frequency, t.last_fetched_at, now, opts.manual));
  const available = new Set(sourceStatuses().filter((s) => s.available).map((s) => s.source));
  const plan = topics.flatMap((t) => (t.sources.length ? t.sources : [...LISTEN_SOURCES]).map((s) => ({ topic: t, source: s })));
  const report: FetchReport = { at: new Date().toISOString(), sources: {}, inserted: 0 };
  // When auto-ticket-every is on, every new listening mention (hashtag/tag posts included) becomes an
  // inbox ticket in All Messages — collected across the run and ticketed once at the end (capped).
  const { getExtraSettings, ticketNewMentions } = await import("./crisis2");
  const autoTicketEvery = (await getExtraSettings(project.id)).autoTicketEvery;
  const newMentionIds: string[] = [];
  const bump = (s: string, patch: { returned?: number; fetched?: number; inserted?: number; error?: string; partial?: string; skipped?: string }) => {
    const r = (report.sources[s] ??= { returned: 0, fetched: 0, inserted: 0 });
    r.returned = (r.returned ?? 0) + (patch.returned ?? 0);
    r.fetched += patch.fetched ?? 0;
    r.inserted += patch.inserted ?? 0;
    if (patch.error) r.error = r.error ? `${r.error}; ${patch.error}` : patch.error;
    if (patch.partial) r.partial = r.partial ? `${r.partial}; ${patch.partial}` : patch.partial;
    if (patch.skipped && !r.error) r.skipped = patch.skipped;
  };
  let done = 0;
  for (const { topic, source } of plan) {
    if (await cancelled()) break;
    await progress(done, plan.length, `${topic.name}: ${source}`);
    done++;
    if (!available.has(source)) {
      bump(source, { skipped: "not configured" });
      continue;
    }
    if (source === "google-reviews" && topic.kind !== "brand") {
      bump(source, { skipped: "brand topics only" });
      continue;
    }
    if (source === "appstore" && !topic.app_ids.length) {
      bump(source, { skipped: "no App Store ids" });
      continue;
    }
    try {
      const raw = await fetchSource(source, { keywords: topic.keywords, excluded: topic.excluded, appIds: topic.app_ids, country: project.country || "US", language: project.language || "en", spec: topicSpec(topic), brand: { projectId: project.id, ownerId: project.owner_id, country: project.country || "US" }, topicKind: topic.kind, cancelled });
      const rows = prepareMentions(raw, topic, source);
      const { inserted, ids } = await storeMentions(project.id, topic.id, source, rows, { indic });
      bump(source, { returned: raw.length, fetched: rows.length, inserted });
      report.inserted += inserted;
      if (autoTicketEvery) newMentionIds.push(...ids);
    } catch (e) {
      // A source that failed part-way still hands back what it fetched (paid sources bill per result,
      // so discarding the batch means buying it again). Store those, then report the failure.
      if (e instanceof PartialFetchError && e.mentions.length) {
        try {
          const rows = prepareMentions(e.mentions, topic, source);
          const { inserted, ids } = await storeMentions(project.id, topic.id, source, rows, { indic });
          bump(source, { returned: e.mentions.length, fetched: rows.length, inserted });
          report.inserted += inserted;
          if (autoTicketEvery) newMentionIds.push(...ids);
        } catch (store) {
          console.warn(`[listening] ${source}: partial results could not be stored: ${store instanceof Error ? store.message : String(store)}`);
        }
      }
      const note = `${topic.name}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300);
      // Work that stops on purpose and continues next run is progress, not a failure.
      bump(source, e instanceof PartialFetchError && e.resumable ? { partial: note } : { error: note });
    }
  }
  for (const t of topics) await markTopicFetched(t.id);
  if (autoTicketEvery && newMentionIds.length) await ticketNewMentions(project.id, newMentionIds).catch(() => 0);
  if (!(await cancelled())) {
    const { ingestSocialProfiles } = await import("@/lib/cx/admin/social-profiles");
    const p = await ingestSocialProfiles(project.id).catch((e) => ({ inserted: 0, profiles: 0, error: e instanceof Error ? e.message : String(e) }));
    if (p.profiles || "error" in p) bump("profiles", { fetched: p.profiles, inserted: p.inserted, error: "error" in p ? String(p.error).slice(0, 200) : undefined });
    report.inserted += p.inserted;
  }
  await progress(plan.length, plan.length, `Stored ${report.inserted} new mentions`);
  await query(
    `INSERT INTO cx_listening_settings(project_id, first_fetch_at, last_fetch_at, last_fetch) VALUES($1, now(), now(), $2::jsonb)
     ON CONFLICT(project_id) DO UPDATE SET first_fetch_at=COALESCE(cx_listening_settings.first_fetch_at, now()), last_fetch_at=now(), last_fetch=$2::jsonb`,
    [project.id, JSON.stringify(report)],
  );
  return { ...report, topics: topics.length };
}
