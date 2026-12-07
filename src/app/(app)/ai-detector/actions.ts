"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { scoreArticulation } from "@/lib/ai-studio/articulation";
import { detectEnsemble } from "@/lib/ai-studio/ensemble";
import { factGuard } from "@/lib/ai-studio/fact-guard";
import { buildFindings } from "@/lib/ai-studio/findings";
import { humanize } from "@/lib/ai-studio/humanize";
import { externalOriginality } from "@/lib/ai-studio/originality";
import { contentChecks } from "@/lib/ai-studio/quality";
import { deleteDoc, getDoc, saveAnalysis, saveHumanized, setApproval, type AiDoc } from "@/lib/ai-studio/store";
import { fail, type ActionResult } from "@/lib/content/action";
import { AppError } from "@/lib/domain";

const analyzeInput = z.object({
  id: z.string().optional(),
  title: z.string().trim().max(200).optional(),
  text: z.string().trim().min(1, "Paste some content first.").max(200_000),
});

/** Detector ensemble + content checks + external originality, saved as a draft. */
export async function analyzeAction(input: z.infer<typeof analyzeInput>): Promise<ActionResult<AiDoc>> {
  try {
    const user = await requireUser();
    const { id, title, text } = analyzeInput.parse(input);
    const [detector, originality] = await Promise.all([detectEnsemble(text), externalOriginality(text)]);
    const checks = contentChecks(text);
    const findings = buildFindings({ detector, checks, originality });
    const name = title || text.split(/\n/)[0]?.slice(0, 80).trim() || "Untitled";
    const doc = await saveAnalysis(user.id, { id: id ?? null, title: name, original: text, detector, checks, originality, findings });
    revalidatePath("/ai-detector");
    return { ok: true, data: doc };
  } catch (e) {
    return fail(e);
  }
}

const humanizeInput = z.object({ id: z.string(), instructions: z.string().trim().max(500).optional() });

/** Rewrite, then run the fact guard (EDIT-02) + articulation guard (EDIT-04). A failing guard withholds the rewrite. */
export async function humanizeAction(input: z.infer<typeof humanizeInput>): Promise<ActionResult<AiDoc>> {
  try {
    const user = await requireUser();
    const { id, instructions } = humanizeInput.parse(input);
    const doc = await getDoc(user.id, id);
    if (!doc) throw new AppError("That document was not found.", 404);
    const result = await humanize(doc.original, { instructions });
    const [guard, articulation] = await Promise.all([factGuard(doc.original, result.rewritten), scoreArticulation(doc.original, result.rewritten)]);
    const status = guard.ok && articulation.pass ? "passed" : "blocked";
    const findings = buildFindings({ detector: doc.detector ?? undefined, checks: doc.checks, originality: doc.originality ?? undefined, factGuard: guard });
    const saved = await saveHumanized(user.id, id, { humanized: result.rewritten, changes: result.changes, instructions: instructions ?? "", factGuard: guard, articulation, status, findings });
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
    if (!doc) throw new AppError(approve ? "This rewrite was withheld by a fact/quality guard and can't be approved." : "That document was not found.", 409);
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
