"use server";

import { AppError } from "@/lib/domain";
import type { BulkCloseFilter } from "@/lib/cx/inbox/bulk-close";
import { adminAction } from "@/lib/cx/admin/guard";
import { deleteStatus, pauseAgent, resetQueue, runQueue, saveQueueSettings, saveStatus, saveTeamZone, setAgentSettings, setAgentStatus, type QueueSettings, setQueuePaused } from "@/lib/cx/admin/queue";
import { requirePermission } from "@/lib/cx/admin/roles";
import { saveAdminSettings } from "@/lib/cx/admin/settings";

const P = "/cx/settings/queue";
const act = <T,>(brand: string, fn: (u: { id: string; name: string }) => Promise<T>) => adminAction(brand, "page:settings.queue", P, fn);
/** Queue operations on people also need the "manage_queue" action permission. */
const manage = <T,>(brand: string, fn: (u: { id: string; name: string }) => Promise<T>) =>
  act(brand, async (u) => { await requirePermission(brand, u.id, "manage_queue", "manage agents' queues"); return fn(u); });

export const saveQueueSettingsAction = async (brand: string, s: Omit<QueueSettings, "rrCursor">, timer: { showQueueTimer: boolean; queueTimerMinutes: number }) =>
  act(brand, async (u) => { await saveQueueSettings(brand, s, u); await saveAdminSettings(brand, timer, u); });
export const saveStatusAction = async (brand: string, s: { id?: string; name: string; available: boolean; limit_minutes: number | null }) => act(brand, () => saveStatus(brand, s));
export const deleteStatusAction = async (brand: string, id: string) => act(brand, () => deleteStatus(brand, id));
export const saveTeamZoneAction = async (brand: string, teamId: string, z: { timezone: string; start: string; end: string }) => act(brand, () => saveTeamZone(brand, teamId, z));

export const pauseQueueAllAction = async (brand: string, paused: boolean) => manage(brand, (u) => setQueuePaused(brand, paused, u));
export const pauseAgentAction = async (brand: string, userId: string, paused: boolean) => manage(brand, (u) => pauseAgent(brand, userId, paused, u));
export const resetAgentQueueAction = async (brand: string, userId: string) => manage(brand, (u) => resetQueue(brand, userId, `${u.name} (reset queue)`));
export const setAgentStatusAction = async (brand: string, userId: string, status: string) => manage(brand, async (u) => {
  // An admin setting someone's status pins it (automatic presence would undo it at their next heartbeat).
  await setAgentStatus(brand, userId, status, u.name);
  const { query } = await import("@/lib/db");
  await query("UPDATE cx_admin_agents SET presence='manual' WHERE project_id=$1 AND user_id=$2", [brand, userId]);
});
export const setAgentSettingsAction = async (brand: string, userId: string, p: { capacity?: number | null; officeStart?: string | null; officeEnd?: string | null; timezone?: string | null }) =>
  manage(brand, (u) => setAgentSettings(brand, userId, p, u));
export const runQueueNowAction = async (brand: string) => manage(brand, () => runQueue(brand));

// ---------------------------------------------------------------- close old tickets (Super Admin)

/** A date and time in Indian time ("2026-12-18", "10:00") → the moment. */
function istMoment(date: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new AppError("Pick a date and time.");
  return new Date(`${date}T${time}:00+05:30`);
}
const superAdmin = <T,>(brand: string, fn: (u: { id: string; name: string }) => Promise<T>) =>
  act(brand, async (u) => {
    const { baseRole } = await import("@/lib/cx/admin/roles");
    if ((await baseRole(brand, u.id)) !== "owner") throw new AppError("Only the Super Admin can close old tickets in bulk.", 403);
    return fn(u);
  });
export const previewBulkCloseAction = async (brand: string, date: string, time: string, filter: BulkCloseFilter = {}) =>
  superAdmin(brand, async () => { const { previewBulkClose } = await import("@/lib/cx/inbox/bulk-close"); return previewBulkClose(brand, istMoment(date, time), filter); });
export const bulkCloseAction = async (brand: string, date: string, time: string, label: string, filter: BulkCloseFilter = {}) =>
  superAdmin(brand, async (u) => { const { bulkCloseBefore } = await import("@/lib/cx/inbox/bulk-close"); return bulkCloseBefore(brand, istMoment(date, time), u, label.slice(0, 160), filter); });

// ---------------------------------------------------------------- merge duplicate tickets

/**
 * Folding duplicate tickets together needs the same permission as merging two by hand ("Merge tickets, child and
 * parent tickets"), because that is exactly what it does, in bulk.
 */
const merger = <T,>(brand: string, fn: (u: { id: string; name: string }) => Promise<T>) =>
  act(brand, async (u) => { await requirePermission(brand, u.id, "link_merge", "merge duplicate tickets"); return fn(u); });

export const previewDuplicatesAction = async (brand: string, opts: { days?: number; skipAnswered?: boolean } = {}) =>
  merger(brand, async () => {
    const { previewMerge } = await import("@/lib/cx/inbox/merge");
    return previewMerge(brand, { days: opts.days, skipAnswered: opts.skipAnswered });
  });

export const mergeDuplicatesAction = async (brand: string, opts: { days?: number; skipAnswered?: boolean; keys?: string[] } = {}) =>
  merger(brand, async (u) => {
    const { mergeDuplicates } = await import("@/lib/cx/inbox/merge");
    return mergeDuplicates(brand, u, { days: opts.days, skipAnswered: opts.skipAnswered, keys: opts.keys?.slice(0, 500) });
  });
