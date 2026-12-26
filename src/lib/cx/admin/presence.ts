import { query } from "@/lib/db";
import { listStatuses, setAgentStatus } from "./queue";

/**
 * Agent presence. Each agent's status per brand is "automatic" (default) or one they picked:
 * - automatic: while the agent is active in the app (a browser tab sends a heartbeat each minute with whether
 *   they moved, typed or scrolled in the last IDLE_MIN minutes) they are Available, so the queue assigns them
 *   tickets; idle or gone (no heartbeat for GONE_MIN minutes, swept by the admin tick) they turn Offline and
 *   their unworked queued tickets follow the queue's reset rules;
 * - picked (Available, Offline or a custom status such as Lunch): stays until they change it or go back to automatic.
 */
export const IDLE_MIN = 10;
export const GONE_MIN = 5;
/**
 * A status somebody chose by hand is believed for longer than one the heartbeat worked out — they said they were
 * there — but not forever: without a browser reporting in, "Available" is a claim, not a fact.
 */
export const MANUAL_STALE_MIN = 30;

/** What automatic presence should do now (pure). */
export function autoTarget(current: string, active: boolean): "available" | "offline" | null {
  if (active && current !== "available") return "available";
  if (!active && current === "available") return "offline";
  return null;
}

/** "unknown" is nobody has ever been seen in this brand — not the same as having gone offline. */
export type PresenceKind = "available" | "break" | "offline" | "unknown";

/**
 * What to show for one person's presence (pure). The stored status is not trusted on its own:
 *  - nothing stored at all means unknown. Showing that as "Offline" told people a colleague had logged out when
 *    in truth the app had never heard of them in this brand.
 *  - "Available" with no browser reporting in is stale: the sweep flips automatic statuses after GONE_MIN, but a
 *    status someone picked by hand used to stay green for ever, so anyone who closed their laptop still looked
 *    online. Here it reads as offline, and `stale` lets the UI say when they were really last seen.
 */
export function displayPresence(
  p: { status?: string | null; presence?: string | null; lastSeenAt?: string | null; known?: boolean },
  now: number = Date.now(),
): { kind: PresenceKind; stale: boolean } {
  if (p.known === false || !p.status) return { kind: "unknown", stale: false };
  const kind = p.status === "available" ? "available" : p.status === "break" ? "break" : "offline";
  if (kind !== "available") return { kind, stale: false };
  const limit = (p.presence === "manual" ? MANUAL_STALE_MIN : GONE_MIN) * 60_000;
  const seen = p.lastSeenAt ? Date.parse(p.lastSeenAt) : NaN;
  if (!Number.isFinite(seen) || now - seen > limit) return { kind: "offline", stale: true };
  return { kind: "available", stale: false };
}

/** Brands the user works in (owner or member). */
async function brandsOf(userId: string) {
  return (await query<{ id: string }>("SELECT id FROM projects WHERE owner_id=$1 UNION SELECT project_id FROM cx_members WHERE user_id=$1", [userId])).map((r) => r.id);
}

/** A browser heartbeat: remember when the agent was last seen and apply automatic presence in every brand. */
export async function heartbeat(userId: string, name: string, active: boolean) {
  for (const projectId of await brandsOf(userId)) {
    await query(
      `INSERT INTO cx_admin_agents(project_id,user_id,last_seen_at) VALUES($1,$2,now())
       ON CONFLICT(project_id,user_id) DO UPDATE SET last_seen_at=now()`,
      [projectId, userId],
    );
    const [a] = await query<{ status: string; presence: string }>("SELECT status, presence FROM cx_admin_agents WHERE project_id=$1 AND user_id=$2", [projectId, userId]);
    if (a?.presence !== "auto") continue;
    const target = autoTarget(a.status, active);
    if (target) await setAgentStatus(projectId, userId, target, `${name} (automatic)`, { automatic: true }).catch((e) => console.error("[cx] presence", e));
  }
}

/** Admin tick: automatic agents whose browser stopped reporting go Offline. */
export async function sweepPresence(projectId: string) {
  const gone = await query<{ user_id: string }>(
    `SELECT user_id FROM cx_admin_agents WHERE project_id=$1 AND presence='auto' AND status='available'
       AND (last_seen_at IS NULL OR last_seen_at < now() - ($2 * interval '1 minute'))`,
    [projectId, GONE_MIN],
  );
  for (const g of gone) await setAgentStatus(projectId, g.user_id, "offline", "Automatic (left the app)", { automatic: true }).catch(() => {});
  return gone.length;
}

export type MyStatus = { brand: string; status: string; statusId: string | null; name: string; presence: "auto" | "manual"; options: { id: string; name: string; available: boolean }[] };

export async function myStatus(projectId: string, userId: string): Promise<MyStatus> {
  const [a] = await query<{ status: string; status_id: string | null; presence: string }>("SELECT status, status_id, presence FROM cx_admin_agents WHERE project_id=$1 AND user_id=$2", [projectId, userId]);
  const statuses = await listStatuses(projectId);
  const custom = statuses.find((s) => s.id === a?.status_id);
  const status = a?.status ?? "offline";
  return {
    brand: projectId, status, statusId: a?.status_id ?? null, presence: a?.presence === "manual" ? "manual" : "auto",
    name: custom?.name ?? (status === "available" ? "Available" : status === "break" ? "Away" : "Offline"),
    options: [{ id: "available", name: "Available", available: true }, ...statuses.map((s) => ({ id: s.id, name: s.name, available: s.available })), { id: "offline", name: "Offline", available: false }],
  };
}

/** The agent picks a status ("auto" goes back to automatic presence and applies it now). */
export async function pickStatus(projectId: string, userId: string, name: string, choice: string) {
  if (choice === "auto") {
    await query(
      "INSERT INTO cx_admin_agents(project_id,user_id,presence,last_seen_at) VALUES($1,$2,'auto',now()) ON CONFLICT(project_id,user_id) DO UPDATE SET presence='auto', last_seen_at=now()",
      [projectId, userId],
    );
    const [a] = await query<{ status: string }>("SELECT status FROM cx_admin_agents WHERE project_id=$1 AND user_id=$2", [projectId, userId]);
    if (a?.status !== "available") await setAgentStatus(projectId, userId, "available", `${name} (automatic)`, { automatic: true });
    return;
  }
  await setAgentStatus(projectId, userId, choice, name);
  await query("UPDATE cx_admin_agents SET presence='manual' WHERE project_id=$1 AND user_id=$2", [projectId, userId]);
}

export type PersonPresence = {
  id: string; name: string; role: string;
  /** What to show: available / break / offline / unknown (never seen in this brand). */
  status: PresenceKind;
  statusName: string;
  paused: boolean;
  lastSeenAt: string | null;
  /** The stored status says Available but nothing has reported in since: shown as offline, flagged here. */
  stale: boolean;
  /** In the assignment queue's rotation. Supervisors and admins hold tickets but are never queued. */
  inQueue: boolean;
};

/**
 * Presence for everyone in the brand who can hold a ticket — not only the queue's agents.
 *
 * The inbox used to read presence from queueAgents(), which returns agents in the rotation alone. A supervisor, an
 * admin or anyone else holding tickets therefore had no status at all, and the panel drew them with the same hollow
 * circle it uses for "offline": the app said a colleague had logged off when it had simply never asked.
 */
export async function peoplePresence(projectId: string): Promise<PersonPresence[]> {
  const { agentsOf } = await import("@/lib/cx/insights/team");
  const { queueExemptIds } = await import("./rotation");
  const [people, rows, statuses, exempt] = await Promise.all([
    agentsOf(projectId),
    query<{ user_id: string; status: string | null; status_id: string | null; paused: boolean | null; presence: string | null; last_seen_at: string | null }>(
      "SELECT user_id,status,status_id,paused,presence,last_seen_at FROM cx_admin_agents WHERE project_id=$1", [projectId]),
    listStatuses(projectId).catch(() => [] as { id: string; name: string }[]),
    queueExemptIds(projectId).catch(() => new Set<string>()),
  ]);
  const now = Date.now();
  return people.map((p) => {
    const r = rows.find((x) => x.user_id === p.id);
    const seen = r?.last_seen_at ? new Date(r.last_seen_at).toISOString() : null;
    const { kind, stale } = displayPresence({ status: r?.status, presence: r?.presence, lastSeenAt: seen, known: !!r }, now);
    const custom = statuses.find((s) => s.id === r?.status_id);
    return {
      id: p.id, name: p.name, role: p.owner ? "owner" : p.role,
      status: kind,
      statusName: kind === "unknown" ? "Never seen here" : kind === "break" ? custom?.name ?? "Away" : kind === "available" ? custom?.name ?? "Available" : stale ? "Offline (not reporting)" : "Offline",
      paused: !!r?.paused, lastSeenAt: seen, stale,
      // A grievance team or war room works tickets without being handed any, so they are present but not in the
      // rotation (see admin/rotation).
      inQueue: p.role === "agent" && !p.owner && !exempt.has(p.id),
    };
  });
}
