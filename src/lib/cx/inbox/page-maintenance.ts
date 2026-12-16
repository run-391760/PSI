import { after } from "next/server";
import { ensureCrisisSchedules } from "@/lib/cx/listening/crisis";
import { ensureOpsJobs } from "@/lib/cx/ops/jobs";
import { syncPostKeys } from "@/lib/cx/ops/media";
import { fireDueTasks } from "@/lib/cx/ops/tasks";
import { ensureInboxJobs } from "./jobs";
import { fixLinkedInBacklog } from "./linkedin-people";
import { fireDueReminders } from "./workspace";

const nextCheck = new Map<string, number>();

export function maintainInboxAfterRender(brand: { id: string; role: string }, userId: string, hasEmail: boolean) {
  after(async () => {
    const now = Date.now();
    if ((nextCheck.get(brand.id) ?? 0) > now) return;
    nextCheck.delete(brand.id);
    if (nextCheck.size >= 256) {
      const oldest = nextCheck.keys().next().value;
      if (oldest) nextCheck.delete(oldest);
    }
    nextCheck.set(brand.id, now + 30_000);
    await Promise.allSettled([
      brand.role === "viewer" ? undefined : ensureCrisisSchedules(brand.id),
      ensureInboxJobs(brand.id, userId, hasEmail),
      ensureOpsJobs(brand.id),
      fireDueReminders(brand.id),
      fireDueTasks(brand.id),
      syncPostKeys(brand.id),
      fixLinkedInBacklog(brand.id, 100),
    ]);
  });
}
