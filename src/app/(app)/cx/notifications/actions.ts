"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { deleteNotifications, markNotifications, type NotificationFilter } from "@/lib/position-tracking/notifications";
import { failure, type ActionResult } from "@/lib/position-tracking/result";

const idsSchema = z.array(z.string().min(1).max(64)).max(500);
const filterSchema = z.object({ tool: z.string().max(64).optional(), severity: z.enum(["info", "success", "warning", "critical"]).optional(), project: z.string().max(64).optional(), unread: z.boolean().optional() });
async function run(action: (id: string) => Promise<number>): Promise<ActionResult<{ count: number }>> {
  try {
    const user = await requireUser();
    const count = await action(user.id);
    revalidatePath("/", "layout");
    return { ok: true, data: { count } };
  } catch (error) { return failure(error); }
}
export async function markCxReadAction(ids: string[], read = true) {
  return run(user => markNotifications(user, { ids: idsSchema.parse(ids), filter: { workspace: "cx" } }, Boolean(read)));
}
export async function markAllCxReadAction(filter: NotificationFilter) {
  return run(user => markNotifications(user, { filter: { ...filterSchema.parse(filter), workspace: "cx" } }, true));
}
export async function deleteCxNotificationsAction(ids: string[]) {
  return run(user => deleteNotifications(user, { ids: idsSchema.parse(ids), filter: { workspace: "cx" } }));
}
export async function deleteCxReadAction(filter: NotificationFilter) {
  return run(user => deleteNotifications(user, { filter: { ...filterSchema.parse(filter), workspace: "cx" }, readOnly: true }));
}
