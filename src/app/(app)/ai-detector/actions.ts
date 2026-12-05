"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { detectAi } from "@/lib/ai-studio/detect";
import { humanize } from "@/lib/ai-studio/humanize";
import { contentChecks } from "@/lib/ai-studio/quality";
import { deleteDoc, getDoc, saveAnalysis, saveHumanized, setApproval, type AiDoc } from "@/lib/ai-studio/store";
import { fail, type ActionResult } from "@/lib/content/action";
import { AppError } from "@/lib/domain";

const analyzeInput = z.object({
  id: z.string().optional(),
  title: z.string().trim().max(200).optional(),
  text: z.string().trim().min(1, "Paste some content first.").max(200_000),
});

/** Run the detector + content checks on the pasted text and save it as a draft. */
export async function analyzeAction(input: z.infer<typeof analyzeInput>): Promise<ActionResult<AiDoc>> {
  try {
    const user = await requireUser();
    const { id, title, text } = analyzeInput.parse(input);
    const detector = detectAi(text);
    const checks = contentChecks(text);
    const name = title || text.split(/\n/)[0]?.slice(0, 80).trim() || "Untitled";
    const doc = await saveAnalysis(user.id, { id: id ?? null, title: name, original: text, detector, checks });
    revalidatePath("/ai-detector");
    return { ok: true, data: doc };
  } catch (e) {
    return fail(e);
  }
}

const humanizeInput = z.object({ id: z.string(), instructions: z.string().trim().max(500).optional() });

/** Produce a fact-preserving rewrite of a saved draft (needs an AI key). */
export async function humanizeAction(input: z.infer<typeof humanizeInput>): Promise<ActionResult<AiDoc>> {
  try {
    const user = await requireUser();
    const { id, instructions } = humanizeInput.parse(input);
    const doc = await getDoc(user.id, id);
    if (!doc) throw new AppError("That document was not found.", 404);
    const result = await humanize(doc.original, { instructions });
    const saved = await saveHumanized(user.id, id, result.rewritten, result.changes, instructions ?? "");
    if (!saved) throw new AppError("That document was not found.", 404);
    revalidatePath("/ai-detector");
    return { ok: true, data: saved };
  } catch (e) {
    return fail(e);
  }
}

const approveInput = z.object({ id: z.string(), approve: z.boolean() });

export async function approveAction(input: z.infer<typeof approveInput>): Promise<ActionResult<AiDoc>> {
  try {
    const user = await requireUser();
    const { id, approve } = approveInput.parse(input);
    const doc = await setApproval(user.id, id, approve, user.name || user.email);
    if (!doc) throw new AppError("That document was not found.", 404);
    revalidatePath("/ai-detector");
    return { ok: true, data: doc };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteDocAction(id: string): Promise<ActionResult<null>> {
  try {
    const user = await requireUser();
    await deleteDoc(user.id, z.string().parse(id));
    revalidatePath("/ai-detector");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}
