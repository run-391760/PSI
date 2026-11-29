"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { AppError } from "@/lib/domain";
import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { clearAppCredential, isConfigurable, setAppCredential } from "@/lib/integrations/app-credentials";

/**
 * Configure a server-wide API key from Settings → Integrated Apps. Write-only: the value is encrypted
 * and overlaid onto process.env immediately (no redeploy). This changes a key for the whole deployment,
 * so it requires a signed-in user. The stored value is never read back to the client.
 */
export async function setAppKeyAction(name: string, value: string): Promise<ActionResult<null>> {
  try {
    const user = await requireUser();
    if (!isConfigurable(name)) throw new AppError("That key can't be configured here.");
    await setAppCredential(name, value, user.id);
    revalidatePath("/settings");
    revalidatePath("/cx/settings/integrations");
    return { ok: true, data: null };
  } catch (e) {
    return actionError(e);
  }
}

/** Remove an in-app key (reverts to the server env value, if any, after the next restart). */
export async function clearAppKeyAction(name: string): Promise<ActionResult<null>> {
  try {
    await requireUser();
    if (!isConfigurable(name)) throw new AppError("That key can't be cleared here.");
    await clearAppCredential(name);
    revalidatePath("/settings");
    revalidatePath("/cx/settings/integrations");
    return { ok: true, data: null };
  } catch (e) {
    return actionError(e);
  }
}
