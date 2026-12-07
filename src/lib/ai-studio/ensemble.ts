/**
 * Abstaining detector ensemble (PRD AI-02 / AI-04). Combines licensed detector verdicts with the
 * local heuristic into a single user-facing LABEL — never a percentage. A directional label is only
 * offered when the detectors agree; genuine disagreement abstains ("Can't tell"). With no licensed
 * detector configured it degrades to the heuristic hint and says so.
 */

import { detectAi, type DetectLabel, type DetectResult } from "./detect";
import { runDetectors, type ProviderLabel, type ProviderVerdict } from "./detectors";

export type EnsembleResult = DetectResult & {
  engine: "licensed" | "heuristic";
  providers: { name: string; label: ProviderLabel }[];
  abstained: boolean;
  /** QA/calibration only — per-provider AI-likelihood. Never rendered to users (AI-02). */
  qa: { name: string; ai: number | null }[];
};

/** Pure combiner: fold provider verdicts + the heuristic into one labelled result. Unit-tested. */
export function combineVerdicts(verdicts: ProviderVerdict[], heuristic: DetectResult): EnsembleResult {
  const ok = verdicts.filter((v) => v.label === "ai" || v.label === "human" || v.label === "mixed");
  const providers = ok.map((v) => ({ name: v.name, label: v.label }));
  const qa = verdicts.map((v) => ({ name: v.name, ai: v.ai }));
  const errored = verdicts.filter((v) => v.label === "error" || v.label === "unsupported");

  // No licensed detector answered → fall back to the heuristic hint, clearly flagged.
  if (ok.length === 0) {
    const note = verdicts.length ? "No licensed detector could be reached — showing the style heuristic only." : "No licensed detector is configured — showing the style heuristic only. Add a detector key in Settings for calibrated results.";
    return { ...heuristic, engine: "heuristic", providers: [], abstained: heuristic.label === "unsure", qa, reasons: [note, ...heuristic.reasons] };
  }

  const nAi = ok.filter((v) => v.label === "ai").length;
  const nHuman = ok.filter((v) => v.label === "human").length;
  const nMixed = ok.filter((v) => v.label === "mixed").length;

  let label: DetectLabel;
  let band: EnsembleResult["band"];
  const reasons: string[] = [];
  const names = (ls: ProviderLabel[]) => ok.filter((v) => ls.includes(v.label)).map((v) => v.name).join(", ");

  if (nAi > 0 && nHuman > 0) {
    label = "unsure";
    band = "low";
    reasons.push(`Detectors disagree (${names(["ai"])} say AI; ${names(["human"])} say human) — abstaining rather than guess.`);
  } else if (nAi > 0) {
    label = nMixed > 0 ? "mixed" : "ai";
    band = nAi >= 2 ? "medium" : "low";
    reasons.push(`${names(["ai", "mixed"])} flagged ${label === "mixed" ? "partly AI-written" : "AI-written"} content.`);
  } else if (nHuman > 0) {
    label = nMixed > nHuman ? "mixed" : "human";
    band = nHuman >= 2 ? "medium" : "low";
    reasons.push(`${names(["human", "mixed"])} read this as ${label === "mixed" ? "mostly human with some AI patterns" : "human-written"}.`);
  } else {
    label = "mixed";
    band = "low";
    reasons.push(`${names(["mixed"])} read this as mixed human/AI writing.`);
  }

  // The local heuristic is a supporting signal, not a vote.
  if (heuristic.reasons[0] && !heuristic.reasons[0].startsWith("No strong")) reasons.push(`Style check: ${heuristic.reasons[0].toLowerCase()}`);
  if (errored.length) reasons.push(`${errored.map((v) => v.name).join(", ")} could not be reached; label is based on the rest.`);

  return { label, band, reasons, metrics: heuristic.metrics, engine: "licensed", providers, abstained: label === "unsure", qa };
}

/** Full detection: abstain early on short/non-English text, otherwise run every configured detector. */
export async function detectEnsemble(text: string): Promise<EnsembleResult> {
  const heuristic = detectAi(text);
  // Don't spend API calls on text the detectors can't use either.
  if (heuristic.label === "too_short" || heuristic.label === "not_checked") return { ...heuristic, engine: "heuristic", providers: [], abstained: false, qa: [] };
  const verdicts = await runDetectors(text);
  return combineVerdicts(verdicts, heuristic);
}
