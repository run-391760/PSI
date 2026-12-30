import { query } from "@/lib/db";
import { audit } from "./audit";
import { iso } from "./util";

/**
 * Tool activity: everything people do in a brand, with who and when, for its Super Admin and Admins, and — narrowed
 * to their own team — for anyone who leads a user group (a grievance admin over a grievance team).
 * One feed over what the platform already records plus what `track` adds:
 * - settings and admin changes (cx_admin_audit: users, roles, queue, automation, profiles and their access
 *   tokens, topics, Google connections, sign-ins, password changes…);
 * - ticket events (status, priority, assignment, close, merge… from cx_inbox_events), replies and notes;
 * - agent status changes (Available, Offline, Lunch…);
 * - publishing (posts created, published).
 */

/** Record an action by the signed-in user (or "System" in background jobs). Never throws. */
export async function track(projectId: string, action: string, target = "", detail = "") {
  try {
    let actor: { id: string; name: string } | null = null;
    try {
      const { currentUser } = await import("@/lib/auth");
      const u = await currentUser();
      if (u) actor = { id: u.id, name: u.name || u.email };
    } catch {
      /* outside a request (jobs): System */
    }
    await audit(projectId, actor, action, target, detail);
  } catch (e) {
    console.error("[cx] activity", e);
  }
}

/** Record a user's own action in every brand they work in (sign-in, password change). Never throws. */
export async function trackUser(userOrId: { id: string; name: string } | string, action: string, detail = "") {
  try {
    let user = typeof userOrId === "string" ? null : userOrId;
    if (!user) {
      const [u] = await query<{ id: string; name: string }>("SELECT id, COALESCE(NULLIF(name,''),email) AS name FROM users WHERE id=$1", [userOrId as string]);
      if (!u) return;
      user = u;
    }
    const brands = await query<{ id: string }>("SELECT id FROM projects WHERE owner_id=$1 UNION SELECT project_id FROM cx_members WHERE user_id=$1", [user.id]);
    for (const b of brands) await audit(b.id, user, action, "", detail);
  } catch (e) {
    console.error("[cx] activity", e);
  }
}

export const ACTIVITY_CATEGORIES = [
  { id: "ticket", label: "Tickets" },
  { id: "access", label: "Sign-ins & passwords" },
  { id: "profile", label: "Profiles & tokens" },
  { id: "listening", label: "Listening topics" },
  { id: "team", label: "Users & roles" },
  { id: "status", label: "Agent status" },
  { id: "publishing", label: "Publishing" },
  { id: "settings", label: "Other settings" },
] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number]["id"];

/** Which category an audit action belongs to (pure). */
export function categoryOf(action: string): ActivityCategory {
  const a = action.toLowerCase();
  if (a.startsWith("ticket.")) return "ticket";
  if (a.startsWith("auth.")) return "access";
  if (/^(channel|profile|google|gbp|social)\b/.test(a)) return "profile";
  if (a.startsWith("topic")) return "listening";
  if (/^(member|role|user|group|team|ip)\b/.test(a)) return "team";
  if (a.startsWith("agent.") || a.startsWith("queue.pause") || a.startsWith("queue.resume")) return "status";
  if (a.startsWith("post.")) return "publishing";
  return "settings";
}

const LABELS: Record<string, string> = {
  "auth.signin": "Signed in", "auth.signout": "Signed out", "auth.password": "Changed their password", "auth.password_reset": "Reset their password with an email code",
  "channel.create": "Connected a profile", "channel.update": "Updated a profile", "channel.token": "Changed a profile's access token", "channel.delete": "Deleted a profile",
  "channel.pause": "Paused a profile", "channel.resume": "Resumed a profile", "google.connect": "Connected with Google", "google.disconnect": "Disconnected Google", "x.connect": "Connected with X", "x.disconnect": "Disconnected X", "gbp.locations": "Added Google Business locations",
  "social.collect": "Refreshed social analytics", "linkedin.name": "Named a LinkedIn member", "topic.save": "Saved a listening topic", "topic.create": "Created a listening topic", "topic.delete": "Deleted a listening topic", "topic.duplicate": "Duplicated a listening topic",
  "topic.pause": "Paused a listening topic", "topic.resume": "Resumed a listening topic",
  "member.invite": "Invited a user", "member.add": "Added a user", "member.create": "Created a user", "member.remove": "Removed a user", "member.role": "Changed a user's role",
  "ticket.reply": "Replied", "ticket.note": "Added an internal note", "agent.status": "Changed status", "post.create": "Created a post", "post.publish": "Published a post",
};
/** A readable sentence for an action (pure). */
export function actionLabel(action: string, detail = ""): string {
  if (LABELS[action]) return LABELS[action];
  if (action.startsWith("ticket.")) {
    const kind = action.slice(7);
    if (kind === "update" || kind === "status") return detail ? `Updated: ${detail}` : "Updated the ticket";
    return `${kind.charAt(0).toUpperCase()}${kind.slice(1).replace(/[._]/g, " ")}`;
  }
  const s = action.replace(/[._]/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "Activity";
}

export type ActivityRow = { id: string; at: string; userId: string | null; who: string; category: ActivityCategory; action: string; label: string; target: string; detail: string; ticketId: string | null; ticketNumber: number | null };
export type ActivityFilter = {
  from: string; to: string; category?: string | null; user?: string | null; userName?: string | null; q?: string | null; limit?: number; offset?: number;
  /**
   * Whose activity may be seen. `null`/undefined is the whole brand (the Super Admin and Admins); a list restricts
   * the feed to those people, for a group lead who monitors their own team and nothing else in the brand.
   */
  people?: string[] | null;
  /** Their names, for the rows the platform records by actor name without a user id (ticket events). */
  peopleNames?: string[] | null;
};

/** The feed for a period (days inclusive, IST calendar days), newest first. */
export async function listActivity(projectId: string, f: ActivityFilter): Promise<{ rows: ActivityRow[]; more: boolean }> {
  const limit = Math.min(500, Math.max(1, f.limit ?? 200));
  const rows = await query<{ id: string; at: string; user_id: string | null; who: string; action: string; target: string; detail: string; ticket_id: string | null; ticket_number: number | null }>(
    `SELECT * FROM (
       SELECT 'a:'||a.id AS id, a.created_at AS at, a.actor_id AS user_id, a.actor_name AS who, a.action, a.target, a.detail, NULL::text AS ticket_id, NULL::int AS ticket_number
         FROM cx_admin_audit a WHERE a.project_id=$1 AND a.created_at >= $2::timestamptz AND a.created_at < $3::timestamptz
       UNION ALL
       SELECT 'e:'||e.id, e.created_at, NULL, e.actor, 'ticket.'||e.kind, '#'||t.number, e.detail, t.id, t.number
         FROM cx_inbox_events e JOIN cx_tickets t ON t.id=e.ticket_id WHERE t.project_id=$1 AND e.created_at >= $2::timestamptz AND e.created_at < $3::timestamptz
       UNION ALL
       SELECT 'm:'||m.id, m.created_at, m.author_user_id, m.author_name, CASE WHEN m.direction='note' THEN 'ticket.note' ELSE 'ticket.reply' END, '#'||t.number, left(regexp_replace(m.body,'\\s+',' ','g'),240), t.id, t.number
         FROM cx_messages m JOIN cx_tickets t ON t.id=m.ticket_id
        WHERE t.project_id=$1 AND m.direction IN ('out','note') AND m.author_user_id IS NOT NULL AND m.created_at >= $2::timestamptz AND m.created_at < $3::timestamptz
       UNION ALL
       SELECT 's:'||s.id, s.started_at, s.user_id, COALESCE(NULLIF(u.name,''),u.email), 'agent.status', s.status, '', NULL, NULL
         FROM cx_admin_status_log s JOIN users u ON u.id=s.user_id WHERE s.project_id=$1 AND s.started_at >= $2::timestamptz AND s.started_at < $3::timestamptz
       UNION ALL
       SELECT 'p:'||p.id, p.created_at, p.author_id, COALESCE(NULLIF(u.name,''),u.email,'Someone'), 'post.create', COALESCE(NULLIF(p.title,''),left(p.body,80)), p.status, NULL, NULL
         FROM cx_pub_posts p LEFT JOIN users u ON u.id=p.author_id WHERE p.project_id=$1 AND p.created_at >= $2::timestamptz AND p.created_at < $3::timestamptz
       UNION ALL
       SELECT 'pp:'||p.id, p.published_at, p.author_id, COALESCE(NULLIF(u.name,''),u.email,'Someone'), 'post.publish', COALESCE(NULLIF(p.title,''),left(p.body,80)), '', NULL, NULL
         FROM cx_pub_posts p LEFT JOIN users u ON u.id=p.author_id WHERE p.project_id=$1 AND p.published_at IS NOT NULL AND p.published_at >= $2::timestamptz AND p.published_at < $3::timestamptz
     ) x
     WHERE ($4::text IS NULL OR x.user_id=$4 OR x.who=$8)
       AND ($5::text IS NULL OR (x.who||' '||x.action||' '||x.target||' '||x.detail) ILIKE '%'||$5||'%')
       AND ($9::text[] IS NULL OR x.user_id = ANY($9) OR (x.user_id IS NULL AND x.who = ANY($10::text[])))
     ORDER BY x.at DESC
     LIMIT $6 OFFSET $7`,
    [
      projectId, `${f.from}T00:00:00+05:30`, `${f.to}T23:59:59.999+05:30`, f.user || null, f.q?.trim() || null,
      f.category ? 5000 : limit + 1, f.category ? 0 : f.offset ?? 0, f.userName ?? null,
      f.people?.length ? f.people : null, f.peopleNames?.length ? f.peopleNames : [],
    ],
  );
  let out: ActivityRow[] = rows.map((r) => ({
    id: r.id, at: iso(r.at)!, userId: r.user_id, who: r.who || "System", category: categoryOf(r.action), action: r.action, label: actionLabel(r.action, r.detail),
    target: r.target, detail: r.action.startsWith("ticket.") && r.action !== "ticket.reply" && r.action !== "ticket.note" ? "" : r.detail, ticketId: r.ticket_id, ticketNumber: r.ticket_number,
  }));
  // A category filter applies to the mapped category (computed here), then the page is cut.
  if (f.category) out = out.filter((r) => r.category === f.category).slice(f.offset ?? 0);
  return { rows: out.slice(0, limit), more: out.length > limit };
}

/**
 * People who appear in the brand's activity (owner and members), for the user filter.
 * `only` narrows the list to what the viewer may see, so a group lead's filter offers their team and no one else.
 */
export async function activityUsers(projectId: string, only?: string[] | null) {
  return query<{ id: string; name: string }>(
    `SELECT * FROM (
       SELECT u.id, COALESCE(NULLIF(u.name,''),u.email) AS name FROM projects p JOIN users u ON u.id=p.owner_id WHERE p.id=$1
       UNION SELECT u.id, COALESCE(NULLIF(u.name,''),u.email) FROM cx_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=$1
     ) x WHERE ($2::text[] IS NULL OR x.id = ANY($2)) ORDER BY 2`,
    [projectId, only?.length ? only : null],
  );
}
