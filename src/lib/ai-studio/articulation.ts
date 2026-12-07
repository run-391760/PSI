import { z } from "zod";
import { llmConfigured, structured } from "@/lib/providers/llm";

/**
 * Articulation guard for AI-generated rewrites (PRD EDIT-04). The rewrite is shown only if it is
 * EQUAL OR BETTER than the original on every dimension — a higher average may not hide a lower
 * dimension. Anchored 1–5 ratings; formality, translation and legitimate Indian English are not
 * defects. Pairs with the fact guard (EDIT-02): both must pass.
 */

export const DIMENSIONS = [
  { id: "mainPoint", label: "Clear main point" },
  { id: "flow", label: "Logical flow" },
  { id: "specificity", label: "Specific wording" },
  { id: "variety", label: "Sentence variety" },
  { id: "tone", label: "Audience-appropriate tone" },
  { id: "noFiller", label: "No filler / generic phrasing" },
  { id: "grammar", label: "Grammar & structure" },
] as const;
type DimId = (typeof DIMENSIONS)[number]["id"];

const rating = z.number().int().min(1).max(5);
const DimScores = z.object(Object.fromEntries(DIMENSIONS.map((d) => [d.id, rating])) as Record<DimId, typeof rating>);
const Schema = z.object({ original: DimScores, rewrite: DimScores, note: z.string().describe("One sentence on the biggest improvement or the dimension that regressed.") });

export type ArticulationDim = { id: DimId; label: string; before: number; after: number; regressed: boolean };
export type ArticulationResult = { available: boolean; pass: boolean; dims: ArticulationDim[]; note: string };

const SYSTEM = `You are an editor scoring writing quality on a 1–5 scale per dimension (5 best).
Score the ORIGINAL and the REWRITE independently on: clear main point, logical flow, specific wording, sentence variety, audience-appropriate tone, absence of filler/generic phrasing, and correct grammar/structure.
Formality, translation and legitimate Indian English are NOT defects. Judge quality, not style preference. Return JSON only.`;

export async function scoreArticulation(original: string, rewritten: string): Promise<ArticulationResult> {
  if (!llmConfigured()) return { available: false, pass: true, dims: [], note: "" };
  try {
    const { data } = await structured(Schema, SYSTEM, `<original>\n${original}\n</original>\n\n<rewrite>\n${rewritten}\n</rewrite>`, { effort: "medium", maxTokens: 2000, name: "articulation" });
    const dims: ArticulationDim[] = DIMENSIONS.map((d) => ({ id: d.id, label: d.label, before: data.original[d.id], after: data.rewrite[d.id], regressed: data.rewrite[d.id] < data.original[d.id] }));
    // EDIT-04: equal or better on EVERY dimension — no averaging away a regression.
    const pass = dims.every((d) => !d.regressed);
    return { available: true, pass, dims, note: data.note };
  } catch {
    return { available: false, pass: true, dims: [], note: "" };
  }
}
