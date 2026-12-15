"use server";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { assertIpAllowed } from "@/lib/cx/admin/ip";
import { requirePermission } from "@/lib/cx/admin/roles";
import { disconnectBrandGoogle } from "@/lib/cx/google/connect";
import { addGbpLocations, listGbpLocations, pollGbpReviews } from "@/lib/cx/google/gbp";
import { isPurpose, type GbpLocation } from "@/lib/cx/google/model";
import { brandUser } from "@/lib/cx/inbox/guard";

/** Brand access + Settings: channels permission + the brand's IP allowlist. */
async function guard(brand: string) {
  const r = await brandUser(brand);
  await requirePermission(brand, r.user.id, "page:settings.channels", "change channels");
  await assertIpAllowed(brand, r.user.id);
  return r;
}
async function run<T>(brand: string, fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    await guard(brand);
    const data = await fn();
    revalidatePath("/cx/settings/channels");
    return { ok: true, data };
  } catch (e) {
    return actionError(e);
  }
}

export async function googleDisconnectAction(brand: string, purpose: string): Promise<ActionResult<boolean>> {
  return run(brand, async () => {
    if (!isPurpose(purpose)) throw new Error("Unknown Google connection.");
    await disconnectBrandGoogle(brand, purpose);
    return true;
  });
}

export async function gbpLocationsAction(brand: string): Promise<ActionResult<(GbpLocation & { account: string; added: boolean })[]>> {
  return run(brand, () => listGbpLocations(brand));
}

export async function gbpAddLocationsAction(brand: string, paths: string[]): Promise<ActionResult<number>> {
  return run(brand, () => addGbpLocations(brand, paths.slice(0, 200).map(String)));
}

export async function gbpSyncAction(brand: string): Promise<ActionResult<number>> {
  return run(brand, () => pollGbpReviews(brand, true));
}
