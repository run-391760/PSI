"use server";

import { AppError } from "@/lib/domain";
import { requirePermission } from "@/lib/cx/admin/roles";
import { pauseAgent, pullNext, queueAgents, runQueue, setQueuePaused } from "@/lib/cx/admin/queue";
import { updateTickets } from "@/lib/cx/inbox/store";
import { runOps } from "@/lib/cx/ops/run";
import { createHandOffTasks } from "@/lib/cx/ops/tasks";
import { markQueueAssigned, queueAllUnassigned, removeFromQueue } from "@/lib/cx/ops/queued";

const PATHS = ["/cx/inbox/queued", "/cx/inbox"];

/** Agent picks queued tickets for themselves. */
export const pickQueuedAction = async (brand: string, ids: string[]) =>
  runOps(brand, async (u) => {
    // Only agents take queued tickets (the Super Admin, Admins and Supervisors are never in the rotation).
    if (!(await queueAgents(brand)).some((a) => a.id === u.id)) throw new AppError("Only agents take tickets from the queue.", 403);
    const n = await updateTickets(brand, ids.slice(0, 200), { assignee_id: u.id }, u.name, { actorId: u.id });
    await markQueueAssigned(brand, ids.slice(0, 200), u.id, { pulled: true });
    return n;
  }, { paths: PATHS });

/**
 * "Pick next": the agent takes the top ticket of the shared waiting pool. The server decides which one, so the
 * ordering, the segment routing and the agent's own limit are all honoured and two agents pressing at once cannot
 * land on the same ticket. Returns null when nothing is left for this agent to take.
 */
export const pullNextAction = async (brand: string) =>
  runOps(brand, async (u) => pullNext(brand, u.id, u.name), { paths: PATHS });

/** Assign queued tickets to another agent (or back to the waiting queue with null): needs "manage_queue". */
export const assignQueuedAction = async (brand: string, ids: string[], agentId: string | null) =>
  runOps(brand, async (u) => {
    await requirePermission(brand, u.id, "manage_queue", "assign queued tickets");
    const n = await updateTickets(brand, ids.slice(0, 200), { assignee_id: agentId }, u.name, { actorId: u.id });
    await markQueueAssigned(brand, ids.slice(0, 200), agentId);
    await createHandOffTasks(brand, ids.slice(0, 200), u, agentId);
    return n;
  }, { paths: PATHS });

export const runQueueAction = async (brand: string) =>
  runOps(brand, async (u) => { await requirePermission(brand, u.id, "manage_queue", "run the queue"); return runQueue(brand); }, { paths: PATHS });

/** Pause / resume the whole queue (needs "manage_queue"): nothing is handed out while paused. */
export const pauseQueueAction = async (brand: string, paused: boolean) =>
  runOps(brand, async (u) => { await requirePermission(brand, u.id, "manage_queue", "pause the queue"); return setQueuePaused(brand, paused, u); }, { paths: PATHS });

/** An agent pauses / resumes their own queue: no new tickets while paused; they keep the ones they have. */
export const pauseMyQueueAction = async (brand: string, paused: boolean) =>
  runOps(brand, async (u) => {
    if (!(await queueAgents(brand)).some((a) => a.id === u.id)) throw new AppError("Only agents in the queue rotation can pause their queue.", 403);
    await pauseAgent(brand, u.id, paused, u, { self: true });
    return paused;
  }, { paths: PATHS });

export const queueUnassignedAction = async (brand: string) =>
  runOps(brand, async (u) => { await requirePermission(brand, u.id, "manage_queue", "queue tickets"); return queueAllUnassigned(brand); }, { paths: PATHS });

/** The signed-in agent's own availability (available / offline / custom status id). */
export const setMyStatusAction = async (brand: string, status: string) =>
  runOps(brand, async (u) => { if (!status) throw new AppError("Pick a status."); const { pickStatus } = await import("@/lib/cx/admin/presence"); await pickStatus(brand, u.id, u.name, status); return null; }, { paths: PATHS });

/** "Remove From Queue" on a queued ticket card (agents may remove their own tickets; others need "manage_queue"). */
export const removeFromQueueAction = async (brand: string, ids: string[]) =>
  runOps(brand, async (u) => {
    const { query } = await import("@/lib/db");
    const own = await query<{ id: string }>("SELECT id FROM cx_tickets WHERE project_id=$1 AND id = ANY($2) AND assignee_id=$3", [brand, ids.slice(0, 200), u.id]);
    if (own.length < Math.min(ids.length, 200)) await requirePermission(brand, u.id, "manage_queue", "remove tickets from the queue");
    return removeFromQueue(brand, ids.slice(0, 200), u.name);
  }, { paths: PATHS });
