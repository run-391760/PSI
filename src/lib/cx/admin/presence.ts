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

/** What automatic presence should do now (pure). */
export function autoTarget(current: string, active: boolean): "available" | "offline" | null {
  if (active && current !== "available") return "available";
  if (!active && current === "available") return "offline";
  return null;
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
