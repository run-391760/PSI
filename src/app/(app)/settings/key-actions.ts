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
/** Server-wide keys change things for everyone: only the Super Admin / SEO admins and CX brand owners or admins. */
async function requireKeyAdmin() {
  const user = await requireUser();
  const { isSeoManager } = await import("@/lib/seo/access/members");
  const { listCxBrands } = await import("@/lib/cx/context");
  if (!(await isSeoManager(user.id)) && !(await listCxBrands(user.id)).some((b) => b.role === "owner" || b.role === "admin"))
    throw new AppError("Only the Super Admin or an Admin can change API keys.", 403);
  return user;
}

export async function setAppKeyAction(name: string, value: string): Promise<ActionResult<null>> {
  try {
    const user = await requireKeyAdmin();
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
    await requireKeyAdmin();
    if (!isConfigurable(name)) throw new AppError("That key can't be cleared here.");
    await clearAppCredential(name);
    revalidatePath("/settings");
    revalidatePath("/cx/settings/integrations");
    return { ok: true, data: null };
  } catch (e) {
    return actionError(e);
  }
}

/** Settings → AI providers → Test: one tiny request to the provider; the result says whether it works and why not. */
export async function testAiProviderAction(provider: string): Promise<ActionResult<{ ok: boolean; message: string }>> {
  try {
    await requireKeyAdmin();
    if (!["anthropic", "openai", "gemini", "sarvam"].includes(provider)) throw new AppError("Unknown AI provider.");
    const { testProvider } = await import("@/lib/providers/llm");
    const r = await testProvider(provider as "anthropic" | "openai" | "gemini" | "sarvam");
    return { ok: true, data: r.ok ? { ok: true, message: `Working: ${r.model} answered in ${(r.ms / 1000).toFixed(1)} s.` } : { ok: false, message: r.error } };
  } catch (e) {
    return actionError(e);
  }
}
