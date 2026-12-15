import { query } from "@/lib/db";

/**
 * Which ticket classifications and tags are rising suddenly (Crisis management): tickets created in the last
 * `hours` against the same window's average over the previous `baselineDays`. A classification counts every
 * level of a ticket's path (Admissions › Fees › Refund counts for all three), so a theme shows even when agents
 * classify at different depths.
 */
export type SpikeRow = { kind: "classification" | "tag"; key: string; label: string; now: number; expected: number; ratio: number; spike: boolean; negative: number };

/** Rows from window and baseline counts (pure). A spike: at least minCount now and ratio× the expected number. */
export function spikeRows(
  counts: { kind: SpikeRow["kind"]; key: string; label: string; now: number; base: number; negative: number }[],
  o: { hours: number; baselineDays: number; minCount?: number; ratio?: number },
): SpikeRow[] {
  const windows = Math.max(1, (o.baselineDays * 24) / o.hours);
  const min = o.minCount ?? 5, factor = o.ratio ?? 2.5;
  return counts
    .filter((c) => c.now > 0)
    .map((c) => {
      const expected = Math.round((c.base / windows) * 10) / 10;
      const ratio = Math.round((c.now / Math.max(expected, 0.5)) * 10) / 10;
      return { kind: c.kind, key: c.key, label: c.label, now: c.now, expected, ratio, negative: c.negative, spike: c.now >= min && ratio >= factor };
    })
    .sort((a, b) => Number(b.spike) - Number(a.spike) || b.ratio - a.ratio || b.now - a.now);
}

export async function classificationSpikes(projectId: string, o: { hours?: number; baselineDays?: number } = {}) {
  const hours = o.hours ?? 24, days = o.baselineDays ?? 7;
  const [cls, tags, nodes] = await Promise.all([
    query<{ key: string; now: number; base: number; negative: number }>(
      `SELECT c.id AS key,
              count(*) FILTER (WHERE t.created_at >= now() - ($2 * interval '1 hour'))::int AS now,
              count(*) FILTER (WHERE t.created_at < now() - ($2 * interval '1 hour'))::int AS base,
              count(*) FILTER (WHERE t.created_at >= now() - ($2 * interval '1 hour') AND t.sentiment='negative')::int AS negative
         FROM cx_tickets t JOIN cx_admin_ticket_fields tf ON tf.ticket_id=t.id
         JOIN cx_admin_classifications c ON c.project_id=t.project_id AND tf.classification_ids ? c.id
        WHERE t.project_id=$1 AND t.created_at >= now() - ($2 * interval '1 hour') - ($3 * interval '1 day')
        GROUP BY c.id`,
      [projectId, hours, days],
    ),
    query<{ key: string; now: number; base: number; negative: number }>(
      `SELECT tag AS key,
              count(*) FILTER (WHERE t.created_at >= now() - ($2 * interval '1 hour'))::int AS now,
              count(*) FILTER (WHERE t.created_at < now() - ($2 * interval '1 hour'))::int AS base,
              count(*) FILTER (WHERE t.created_at >= now() - ($2 * interval '1 hour') AND t.sentiment='negative')::int AS negative
         FROM cx_tickets t, jsonb_array_elements_text(CASE WHEN jsonb_typeof(t.tags)='array' THEN t.tags ELSE '[]'::jsonb END) AS tag
        WHERE t.project_id=$1 AND t.created_at >= now() - ($2 * interval '1 hour') - ($3 * interval '1 day')
        GROUP BY tag`,
      [projectId, hours, days],
    ),
    query<{ id: string; parent_id: string | null; label: string }>("SELECT id, parent_id, label FROM cx_admin_classifications WHERE project_id=$1", [projectId]),
  ]);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const path = (id: string) => {
    const parts: string[] = [];
    for (let n = byId.get(id), g = 0; n && g < 10; n = n.parent_id ? byId.get(n.parent_id) : undefined, g++) parts.unshift(n.label);
    return parts.join(" › ");
  };
  return spikeRows(
    [...cls.map((c) => ({ kind: "classification" as const, key: c.key, label: path(c.key) || "Classification", now: c.now, base: c.base, negative: c.negative })),
      ...tags.map((t) => ({ kind: "tag" as const, key: t.key, label: t.key, now: t.now, base: t.base, negative: t.negative }))],
    { hours, baselineDays: days },
  );
}

/**
 * Hourly (crisis detection job): a notification to the Super Admin and Admins for each classification or tag
 * that spikes, at most once every 12 hours per theme. Returns how many were sent.
 */
export async function alertClassificationSpikes(project: { id: string; owner_id: string }) {
  const spikes = (await classificationSpikes(project.id)).filter((s) => s.spike).slice(0, 5);
  if (!spikes.length) return 0;
  const { notify } = await import("@/lib/jobs/queue");
  const admins = await query<{ user_id: string }>("SELECT user_id FROM cx_members WHERE project_id=$1 AND role='admin'", [project.id]);
  const to = [...new Set([project.owner_id, ...admins.map((a) => a.user_id)])];
  let sent = 0;
  for (const s of spikes) {
    const title = `Rising ${s.kind}: ${s.label}`;
    const [recent] = await query("SELECT 1 FROM notifications WHERE project_id=$1 AND title=$2 AND created_at > now() - interval '12 hours' LIMIT 1", [project.id, title]);
    if (recent) continue;
    const link = `/cx/inbox?brand=${project.id}&view=all&from=all&${s.kind === "tag" ? "tag" : "cls"}=${encodeURIComponent(s.key)}`;
    for (const ownerId of to)
      await notify({ ownerId, projectId: project.id, tool: "CX Crisis", severity: s.negative >= Math.ceil(s.now / 2) ? "critical" : "warning", title, body: `${s.now} tickets in the last 24 hours, ${s.ratio}× the usual (${s.expected}); ${s.negative} negative.`, link });
    sent++;
  }
  return sent;
}
