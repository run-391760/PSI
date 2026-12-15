"use server";

import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { requireUser } from "@/lib/auth";
import { saveFromBrowser } from "@/lib/cx/inbox/linkedin-naming";

/** Called by the save window the "Send name to Nerve Signal" bookmark opens. */
export async function saveLinkedInNameAction(input: { ns?: string | null; url?: string | null; name: string; link?: string | null }): Promise<ActionResult<{ name: string; profile: string; brands: number }>> {
  try {
    const user = await requireUser();
    return { ok: true, data: await saveFromBrowser(user.id, input) };
  } catch (e) {
    return actionError(e);
  }
}
