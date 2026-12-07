/**
 * Finding contract (PRD REP-03): one typed, evidence-labelled list unifying the detector, content
 * checks, external originality and the fact guard, so a report/export has a single shape. Evidence
 * labels: VERIFIED (deterministic/measured), DATA (from a provider), INFERRED (heuristic/model hint),
 * CONFIRM (needs a human decision).
 */

import type { EnsembleResult } from "./ensemble";
import type { ContentFlag } from "./quality";
import type { OriginalityResult } from "./originality";
import type { FactGuardResult } from "./fact-guard";

export type Evidence = "VERIFIED" | "DATA" | "INFERRED" | "CONFIRM";
export type Severity = "critical" | "warn" | "info" | "good";
export type Finding = { id: string; module: "detector" | "content" | "originality" | "facts"; severity: Severity; evidence: Evidence; title: string; detail: string };

const flagSeverity: Record<ContentFlag["severity"], Severity> = { critical: "critical", warn: "warn", info: "info", good: "good" };

export function buildFindings(parts: { detector?: EnsembleResult; checks?: ContentFlag[]; originality?: OriginalityResult; factGuard?: FactGuardResult }): Finding[] {
  const out: Finding[] = [];
  const d = parts.detector;
  if (d && d.label !== "too_short" && d.label !== "not_checked") {
    out.push({
      id: "detector",
      module: "detector",
      severity: d.label === "ai" ? "warn" : "info",
      evidence: "INFERRED",
      title: `AI-writing hint: ${d.label}`,
      detail: `${d.engine === "licensed" ? `Licensed detectors (${d.providers.map((p) => p.name).join(", ") || "none responded"})` : "Style heuristic only"}. A hint, not proof.`,
    });
  }
  for (const f of parts.checks ?? []) out.push({ id: `content:${f.id}`, module: "content", severity: flagSeverity[f.severity], evidence: f.id === "repetition" ? "VERIFIED" : "INFERRED", title: f.title, detail: f.detail });
  const o = parts.originality;
  if (o?.available && o.matches.length) out.push({ id: "originality", module: "originality", severity: (o.matchedPercent ?? 0) > 20 ? "warn" : "info", evidence: "DATA", title: `External matches: ${o.matches.length} source${o.matches.length === 1 ? "" : "s"}`, detail: `${o.matchedPercent != null ? `${Math.round(o.matchedPercent)}% matched. ` : ""}${o.note}` });
  else if (o && !o.available) out.push({ id: "originality", module: "originality", severity: "info", evidence: "CONFIRM", title: "External originality not checked", detail: o.note });
  for (const [i, v] of (parts.factGuard?.violations ?? []).entries()) out.push({ id: `facts:${i}`, module: "facts", severity: v.severity, evidence: v.kind === "claim" || v.kind === "new-fact" || v.kind === "qualifier" ? "CONFIRM" : "VERIFIED", title: `Fact changed (${v.kind})`, detail: v.detail });
  return out;
}
