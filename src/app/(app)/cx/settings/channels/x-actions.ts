"use server";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { assertIpAllowed } from "@/lib/cx/admin/ip";
import { requirePermission } from "@/lib/cx/admin/roles";
import { brandUser } from "@/lib/cx/inbox/guard";
import { checkXConnection, disconnectBrandX } from "@/lib/cx/x/connect";

/** Brand access + Settings: channels permission + the brand's IP allowlist (same gate as the other channels). */
async function guard(brand: string) {
  const r = await brandUser(brand);
  await requirePermission(brand, r.user.id, "page:settings.channels", "change channels");
  await assertIpAllowed(brand, r.user.id);
  return r;
}

const done = () => {
  revalidatePath("/cx/settings/channels");
  revalidatePath("/cx/inbox");
};

export async function xDisconnectAction(brand: string): Promise<ActionResult<boolean>> {
  try {
    await guard(brand);
    await disconnectBrandX(brand);
    done();
    // `true`, not null: the dialog closes on a non-null result, and null would read as a failure.
    return { ok: true, data: true };
  } catch (e) {
    return actionError(e);
  }
}

/**
 * Ask X, right now, who this connection acts as. Read-only (`/2/users/me`): it posts nothing, and it is the
 * difference between "we stored a token" and "X still accepts it".
 */
export async function xCheckAction(brand: string): Promise<ActionResult<{ username: string; name: string; id: string }>> {
  try {
    await guard(brand);
    const who = await checkXConnection(brand);
    done();
    return { ok: true, data: who };
  } catch (e) {
    done();
    return actionError(e);
  }
}
