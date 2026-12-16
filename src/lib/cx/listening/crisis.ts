import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { notify } from "@/lib/jobs/queue";
import type { Project } from "@/lib/projects";
import { getSettings, listTopics, type Mention } from "./data";
import { riskScore, type Risk } from "./crisis-math";
import { bucketize, detectSpike, type Bucket, type SpikeResult } from "./spikes";

/**
 * Crisis management: spike detection over stored mentions and tickets from connected social channels,
 * crisis events, timeline and notes.
 */
/** Inbox channels whose tickets count as public signal for crisis detection (comments, mentions, messages). */
export const CRISIS_CHANNELS = ["facebook", "instagram", "linkedin", "x"];

export type CrisisEvent = {
  id: string;
  project_id: string;
  topic_id: string | null;
  topic_name: string | null;
  scope_key: string;
  title: string;
  kind: "volume" | "negative" | "both";
  severity: "warning" | "critical";
  status: "open" | "monitoring" | "resolved";
  owner: string;
  metrics: SpikeResult;
  window_start: string;
  window_end: string;
  peak_z: number;
  detected_at: string;
  updated_at: string;
  resolved_at: string | null;
  mentions: number;
  negative: number;
  /** Linked tickets from connected social channels. */
  tickets: number;
  risk: Risk | Record<string, never>;
};
export type CrisisNote = { id: string; author_name: string; kind: "note" | "status" | "system"; body: string; created_at: string };
export type ScopeResult = { key: string; name: string; topicId: string | null; result: SpikeResult; risk?: Risk };

type Row = { id: string; topic_id: string | null; published_at: string | null; sentiment: string | null; author_followers?: number | null; kind?: "mention" | "ticket"; topics?: string[] | null };
/** Whether a mention belongs to a topic: any topic that found it, not only the first. */
const inTopic = (r: Row, id: string) => r.topic_id === id || !!r.topics?.includes(id);

/** Social-channel tickets in a time range (tickets made from a listening mention are counted as the mention). */
async function ticketRows(projectId: string, from: string, to: string): Promise<Row[]> {
  const rows = await query<Row>(
    `SELECT t.id, NULL AS topic_id, t.created_at AS published_at, t.sentiment FROM cx_tickets t
      WHERE t.project_id=$1 AND t.channel_kind = ANY($2) AND t.created_at > $3 AND t.created_at <= $4
        AND NOT EXISTS (SELECT 1 FROM cx_mentions x WHERE x.ticket_id=t.id)`,
    [projectId, CRISIS_CHANNELS, from, to],
  );
  return rows.map((r) => ({ ...r, kind: "ticket" as const }));
}

/**
 * Coverage start per topic: sources return only their latest N results, so history before a source's
 * earliest stored mention is incomplete, and a first fetch must never look like a spike against an empty past.
 *
 * A scope's baseline starts when the sources holding most of its mentions (COVERED_SHARE) had started. It
 * used to wait for the LATEST source to start, so adding one small platform (or X, which only searches back
 * 7 days) put the whole topic, and "All topics", back into "learning baseline" for days, and real spikes
 * (a convocation, a controversy) went undetected meanwhile.
 */
export const COVERED_SHARE = 0.8;
/** The start date by which sources holding `share` of the mentions had begun (pure; fixture-tested). */
export function coveredSince(sources: { start: number; count: number }[], share = COVERED_SHARE): number | null {
  const list = sources.filter((x) => Number.isFinite(x.start) && x.count > 0).sort((a, b) => a.start - b.start);
  const total = list.reduce((n, x) => n + x.count, 0);
  if (!total) return null;
  let acc = 0;
  for (const x of list) {
    acc += x.count;
    if (acc >= total * share) return x.start;
  }
  return list[list.length - 1].start;
}
async function coverage(projectId: string) {
  const rows = await query<{ topic_id: string | null; t: string | Date; n: number }>("SELECT COALESCE(mt.topic_id, m.topic_id) AS topic_id, min(m.published_at) t, count(*)::int n FROM cx_mentions m LEFT JOIN cx_mention_topics mt ON mt.mention_id=m.id WHERE m.project_id=$1 AND m.published_at IS NOT NULL GROUP BY 1, m.source", [projectId]);
  const byTopic = new Map<string, { start: number; count: number }[]>();
  for (const r of rows) {
    const k = r.topic_id ?? "";
    byTopic.set(k, [...(byTopic.get(k) ?? []), { start: new Date(r.t).getTime(), count: r.n }]);
  }
  return (topicIds: string[]) => {
    const t = coveredSince(topicIds.flatMap((id) => byTopic.get(id) ?? []));
    return t == null ? null : new Date(t);
  };
}

/** Run spike detection for a brand; opens/updates crisis events and sends alerts. */
export async function runDetection(project: Project) {
  const s = await getSettings(project.id);
  const topics = (await listTopics(project.id)).filter((t) => t.active);
  const baselineWindows = Math.round((s.baselineDays * 24) / s.windowHours);
  const now = new Date();
  const since = new Date(now.getTime() - (baselineWindows + 1) * s.windowHours * 3600_000);
  const tickets = await ticketRows(project.id, since.toISOString(), now.toISOString());
  const [ticketStart] = await query<{ t: string | null }>("SELECT min(created_at) t FROM cx_tickets WHERE project_id=$1 AND channel_kind = ANY($2)", [project.id, CRISIS_CHANNELS]);
  const rows = await query<Row>("SELECT m.id, m.topic_id, m.published_at, m.sentiment, m.author_followers, ARRAY(SELECT mt.topic_id FROM cx_mention_topics mt WHERE mt.mention_id=m.id) AS topics FROM cx_mentions m WHERE m.project_id=$1 AND m.published_at > $2 AND m.published_at <= now() AND m.status <> 'ignored'", [project.id, since.toISOString()]);
  const since_ = await coverage(project.id);
  type Scope = { key: string; name: string; topicId: string | null; rows: Row[]; coverage: Date | null };
  const mentionStart = (ids: string[]) => since_(ids);
  const later = (...ds: (Date | null)[]) => { const ts = ds.filter((d): d is Date => !!d).map((d) => d.getTime()); return ts.length ? new Date(Math.max(...ts)) : null; };
  const scopes: Scope[] = topics.map((t) => ({ key: `topic:${t.id}`, name: t.name, topicId: t.id, rows: rows.filter((r) => inTopic(r, t.id)), coverage: mentionStart([t.id]) }));
  const tStart = ticketStart?.t ? new Date(ticketStart.t) : null;
  // Everything (all topics + social-channel tickets) is always a scope; social tickets also get their own.
  if (topics.length || tickets.length) scopes.unshift({ key: "all", name: topics.length ? "All topics and social channels" : "Social channels", topicId: null, rows: [...rows, ...tickets], coverage: topics.length ? later(mentionStart(topics.map((t) => t.id)), tickets.length ? tStart : null) : tStart });
  if (topics.length && tickets.length) scopes.push({ key: "social", name: "Social channels (comments and messages)", topicId: null, rows: tickets, coverage: tStart });

  const results: ScopeResult[] = [];
  const opened: string[] = [];
  const touched: { id: string; severity: "warning" | "critical"; opened: boolean }[] = [];
  for (const sc of scopes) {
    const buckets = bucketize(sc.rows, now, s.windowHours, baselineWindows, sc.coverage);
    const result = detectSpike(buckets, s);
    const winStart = new Date(result.window.start).getTime();
    const inWindow = sc.rows.filter((r) => r.published_at && new Date(r.published_at).getTime() > winStart);
    const withReach = inWindow.filter((r) => r.author_followers != null);
    const risk = riskScore({ volumeZ: result.ready ? result.volume.z : 0, negative: result.negative.value, mentions: result.volume.value, reach: withReach.length ? withReach.reduce((a, r) => a + (r.author_followers ?? 0), 0) : null });
    results.push({ key: sc.key, name: sc.name, topicId: sc.topicId, result, risk });
    if (!result.triggered || !result.kind || !result.severity) continue;
    const link = inWindow.filter((r) => result.kind !== "negative" || r.sentiment === "negative");
    const z = Math.max(result.volume.triggered ? result.volume.z : 0, result.negative.triggered ? result.negative.z : 0);
    const [existing] = await query<{ id: string; severity: string; peak_z: number }>("SELECT id, severity, peak_z FROM cx_crisis_events WHERE project_id=$1 AND scope_key=$2 AND status<>'resolved' ORDER BY detected_at DESC LIMIT 1", [project.id, sc.key]);
    let id = existing?.id;
    const what = result.kind === "negative" ? "negative mentions" : result.kind === "both" ? "mentions and negative sentiment" : "mention volume";
    const title = `Spike in ${what}: ${sc.name}`;
    const detail = `${result.volume.value} mentions (baseline ${result.volume.mean.toFixed(1)}, z ${result.volume.z.toFixed(1)}), ${result.negative.value} negative (baseline ${result.negative.mean.toFixed(1)}, z ${result.negative.z.toFixed(1)}) in the last ${s.windowHours}h.`;
    if (existing) {
      const escalate = existing.severity === "warning" && result.severity === "critical";
      await query(
        "UPDATE cx_crisis_events SET metrics=$2::jsonb, window_end=now(), peak_z=GREATEST(peak_z,$3), severity=CASE WHEN $4 THEN 'critical' ELSE severity END, kind=CASE WHEN kind<>$5 THEN 'both' ELSE kind END, risk=CASE WHEN COALESCE((risk->>'score')::int,0) <= $6 THEN $7::jsonb ELSE risk END, updated_at=now() WHERE id=$1",
        [existing.id, JSON.stringify(result), z, escalate, result.kind, risk.score, JSON.stringify(risk)],
      );
      if (escalate) {
        await addNote(existing.id, null, "System", `Escalated to critical. ${detail}`, "system");
        if (s.notify) await notify({ ownerId: project.owner_id, projectId: project.id, tool: "cx-crisis", severity: "critical", title: `Crisis escalated: ${sc.name}`, body: detail, link: `/cx/crisis?brand=${project.id}&event=${existing.id}` });
      }
    } else {
      id = randomUUID();
      await query(
        `INSERT INTO cx_crisis_events(id,project_id,topic_id,scope_key,title,kind,severity,owner,metrics,window_start,window_end,peak_z,risk) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,now(),$11,$12::jsonb)`,
        [id, project.id, sc.topicId, sc.key, title, result.kind, result.severity, s.escalationOwner, JSON.stringify(result), result.window.start, z, JSON.stringify(risk)],
      );
      await addNote(id, null, "System", `Spike detected. ${detail}${s.escalationOwner ? ` Escalation owner: ${s.escalationOwner}.` : ""}`, "system");
      opened.push(id);
      if (s.notify)
        await notify({ ownerId: project.owner_id, projectId: project.id, tool: "cx-crisis", severity: result.severity === "critical" ? "critical" : "warning", title, body: detail, link: `/cx/crisis?brand=${project.id}&event=${id}` });
    }
    for (const r of link.slice(0, 1000))
      await query(r.kind === "ticket" ? "INSERT INTO cx_crisis_tickets(event_id,ticket_id) VALUES($1,$2) ON CONFLICT DO NOTHING" : "INSERT INTO cx_crisis_mentions(event_id,mention_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [id, r.id]);
    touched.push({ id: id!, severity: existing && existing.severity === "critical" ? "critical" : result.severity, opened: !existing });
  }
  const summary = { at: now.toISOString(), scopes: results, opened: opened.length };
  await query(
    `INSERT INTO cx_listening_settings(project_id,last_detect_at,last_detect) VALUES($1,now(),$2::jsonb)
     ON CONFLICT(project_id) DO UPDATE SET last_detect_at=now(), last_detect=$2::jsonb`,
    [project.id, JSON.stringify(summary)],
  );
  return { ...summary, touched };
}

export async function listEvents(projectId: string, status?: string) {
  return query<CrisisEvent>(
    `SELECT e.*, t.name topic_name,
       (SELECT count(*)::int FROM cx_crisis_mentions cm WHERE cm.event_id=e.id) mentions,
       (SELECT count(*)::int FROM cx_crisis_mentions cm JOIN cx_mentions m ON m.id=cm.mention_id WHERE cm.event_id=e.id AND m.sentiment='negative')
       + (SELECT count(*)::int FROM cx_crisis_tickets ct JOIN cx_tickets k ON k.id=ct.ticket_id WHERE ct.event_id=e.id AND k.sentiment='negative') negative,
       (SELECT count(*)::int FROM cx_crisis_tickets ct WHERE ct.event_id=e.id) tickets
     FROM cx_crisis_events e LEFT JOIN cx_topics t ON t.id=e.topic_id
     WHERE e.project_id=$1 AND ($2::text IS NULL OR e.status=$2) ORDER BY (e.status='resolved'), e.detected_at DESC LIMIT 200`,
    [projectId, status ?? null],
  );
}

export async function getEvent(projectId: string, id: string) {
  const [e] = (await listEvents(projectId)).filter((x) => x.id === id);
  if (!e) throw new AppError("Crisis event not found.", 404);
  const notes = await query<CrisisNote>("SELECT id, author_name, kind, body, created_at FROM cx_crisis_notes WHERE event_id=$1 ORDER BY created_at DESC", [id]);
  const mentions = await query<Mention>(
    `SELECT m.*, t.name topic_name, t.kind topic_kind, k.number ticket_number FROM cx_crisis_mentions cm JOIN cx_mentions m ON m.id=cm.mention_id
     LEFT JOIN cx_topics t ON t.id=m.topic_id LEFT JOIN cx_tickets k ON k.id=m.ticket_id WHERE cm.event_id=$1 ORDER BY m.published_at DESC NULLS LAST LIMIT 300`,
    [id],
  );
  const tickets = await query<CrisisTicket>(
    `SELECT k.id, k.number, k.subject, k.channel_kind, k.sentiment, k.created_at, k.external_thread_id,
            (SELECT m.body FROM cx_messages m WHERE m.ticket_id=k.id AND m.direction='in' ORDER BY m.created_at, m.id LIMIT 1) AS first_body,
            COALESCE(NULLIF(c.name,''), c.email) AS contact
       FROM cx_crisis_tickets ct JOIN cx_tickets k ON k.id=ct.ticket_id LEFT JOIN cx_contacts c ON c.id=k.contact_id
      WHERE ct.event_id=$1 ORDER BY k.created_at DESC LIMIT 300`,
    [id],
  );
  return { event: e, notes, mentions, tickets };
}
export type CrisisTicket = { id: string; number: number; subject: string; channel_kind: string; sentiment: string | null; created_at: string; external_thread_id: string | null; first_body: string | null; contact: string | null };

/**
 * Keep listening and detection running: an hourly mention fetch once the brand has topics, an hourly detection
 * run (which also covers social-channel tickets) and the hourly AI sentiment re-score. Paused schedules stay paused.
 */
export async function ensureCrisisSchedules(projectId: string) {
  const { getSchedule, setSchedule } = await import("@/lib/jobs/queue");
  const [fetch, detect, rescore, topics] = await Promise.all([getSchedule(projectId, "cx.listening.fetch"), getSchedule(projectId, "cx.listening.detect"), getSchedule(projectId, "cx.listening.rescore"), listTopics(projectId)]);
  if (!fetch && topics.some((t) => t.active)) await setSchedule(projectId, "cx.listening.fetch", { cadence: "hourly" });
  if (!detect) await setSchedule(projectId, "cx.listening.detect", { cadence: "hourly", startNow: true });
  // Existing word-list sentiment is re-scored with Gemini in hourly batches until none is left.
  if (!rescore) await setSchedule(projectId, "cx.listening.rescore", { cadence: "hourly", startNow: true });
}

/** The rows an event's scope counts: its topic's mentions, social-channel tickets ("social"), or both ("all"). */
export async function eventScopeRows(projectId: string, e: Pick<CrisisEvent, "topic_id" | "scope_key">, from: string, to: string): Promise<Row[]> {
  const mentions = e.scope_key === "social" ? [] : await query<Row>(
    "SELECT m.id, m.topic_id, m.published_at, m.sentiment FROM cx_mentions m WHERE m.project_id=$1 AND ($2::text IS NULL OR m.topic_id=$2 OR EXISTS (SELECT 1 FROM cx_mention_topics mt WHERE mt.mention_id=m.id AND mt.topic_id=$2)) AND m.published_at > $3 AND m.published_at <= $4 AND m.status<>'ignored'",
    [projectId, e.topic_id, from, to],
  );
  const tickets = e.scope_key === "social" || e.scope_key === "all" ? await ticketRows(projectId, from, to) : [];
  return [...mentions, ...tickets];
}

/** Volume/negative windows around an event (baseline before it through now) for the timeline chart. */
export async function eventTimeline(project: Project, e: CrisisEvent): Promise<Bucket[]> {
  const s = await getSettings(project.id);
  const w = s.windowHours;
  const start = new Date(e.window_start).getTime() - Math.min(s.baselineDays * 24, 14 * 24) * 3600_000;
  const end = e.status === "resolved" && e.resolved_at ? new Date(e.resolved_at).getTime() + w * 3600_000 : Date.now();
  const windows = Math.min(400, Math.max(2, Math.ceil((end - start) / (w * 3600_000))));
  const rows = await eventScopeRows(project.id, e, new Date(end - windows * w * 3600_000).toISOString(), new Date(end).toISOString());
  return bucketize(rows, new Date(end), w, windows - 1);
}

export async function addNote(eventId: string, userId: string | null, author: string, body: string, kind: CrisisNote["kind"] = "note") {
  await query("INSERT INTO cx_crisis_notes(id,event_id,author_user_id,author_name,kind,body) VALUES($1,$2,$3,$4,$5,$6)", [randomUUID(), eventId, userId, author, kind, body.slice(0, 4000)]);
  await query("UPDATE cx_crisis_events SET updated_at=now() WHERE id=$1", [eventId]);
}

export async function updateEvent(projectId: string, id: string, patch: { status?: CrisisEvent["status"]; owner?: string; severity?: CrisisEvent["severity"] }, by: { id: string; name: string }) {
  const [e] = await query<{ status: string; owner: string; severity: string }>("SELECT status, owner, severity FROM cx_crisis_events WHERE id=$1 AND project_id=$2", [id, projectId]);
  if (!e) throw new AppError("Crisis event not found.", 404);
  if (patch.status && patch.status !== e.status) {
    await query("UPDATE cx_crisis_events SET status=$2, resolved_at=CASE WHEN $2='resolved' THEN now() ELSE NULL END, updated_at=now() WHERE id=$1", [id, patch.status]);
    await addNote(id, by.id, by.name, `Status changed from ${e.status} to ${patch.status}.`, "status");
  }
  if (patch.owner != null && patch.owner !== e.owner) {
    await query("UPDATE cx_crisis_events SET owner=$2, updated_at=now() WHERE id=$1", [id, patch.owner.slice(0, 120)]);
    await addNote(id, by.id, by.name, patch.owner ? `Escalation owner set to ${patch.owner}.` : "Escalation owner cleared.", "status");
  }
  if (patch.severity && patch.severity !== e.severity) {
    await query("UPDATE cx_crisis_events SET severity=$2, updated_at=now() WHERE id=$1", [id, patch.severity]);
    await addNote(id, by.id, by.name, `Severity changed to ${patch.severity}.`, "status");
  }
}
