import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import type { ContentFlag } from "./quality";
import type { EnsembleResult } from "./ensemble";
import type { OriginalityResult } from "./originality";
import type { FactGuardResult } from "./fact-guard";
import type { ArticulationResult } from "./articulation";
import type { Finding } from "./findings";

export type DocStatus = "draft" | "approved";
export type HumanizeStatus = "passed" | "blocked";
export type HumanizeChange = { type: string; note: string };

export type AiDoc = {
  id: string;
  title: string;
  original: string;
  humanized: string | null;
  instructions: string;
  detector: EnsembleResult | null;
  checks: ContentFlag[];
  originality: OriginalityResult | null;
  factGuard: FactGuardResult | null;
  articulation: ArticulationResult | null;
  findings: Finding[];
  changes: HumanizeChange[];
  humanizeStatus: HumanizeStatus | null;
  status: DocStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AiDocSummary = Pick<AiDoc, "id" | "title" | "status" | "updatedAt"> & { label: string | null; words: number };

const hashText = (t: string) => createHash("sha256").update(t).digest("hex");

type Row = {
  id: string; title: string; original: string; humanized: string | null; instructions: string;
  detector: EnsembleResult | null; checks: ContentFlag[] | null; originality: OriginalityResult | null;
  fact_guard: FactGuardResult | null; articulation: ArticulationResult | null; findings: Finding[] | null;
  changes: HumanizeChange[] | null; humanize_status: HumanizeStatus | null;
  status: DocStatus; approved_by: string | null; approved_at: string | null; created_at: string; updated_at: string;
};
const toDoc = (r: Row): AiDoc => ({
  id: r.id, title: r.title, original: r.original, humanized: r.humanized, instructions: r.instructions,
  detector: r.detector, checks: r.checks ?? [], originality: r.originality, factGuard: r.fact_guard,
  articulation: r.articulation, findings: r.findings ?? [], changes: r.changes ?? [], humanizeStatus: r.humanize_status,
  status: r.status, approvedBy: r.approved_by, approvedAt: r.approved_at, createdAt: r.created_at, updatedAt: r.updated_at,
});

export async function listDocs(ownerId: string): Promise<AiDocSummary[]> {
  const rows = await query<{ id: string; title: string; status: DocStatus; updated_at: string; detector: EnsembleResult | null }>(
    "SELECT id, title, status, updated_at, detector FROM ai_docs WHERE owner_id=$1 ORDER BY updated_at DESC LIMIT 100",
    [ownerId],
  );
  return rows.map((r) => ({ id: r.id, title: r.title, status: r.status, updatedAt: r.updated_at, label: r.detector?.label ?? null, words: r.detector?.metrics.words ?? 0 }));
}

export async function getDoc(ownerId: string, id: string): Promise<AiDoc | null> {
  const [row] = await query<Row>("SELECT * FROM ai_docs WHERE id=$1 AND owner_id=$2", [id, ownerId]);
  return row ? toDoc(row) : null;
}

/** Save a new or edited draft with its fresh analysis. Editing the text clears a prior approval + rewrite. */
export async function saveAnalysis(
  ownerId: string,
  args: { id?: string | null; title: string; original: string; detector: EnsembleResult; checks: ContentFlag[]; originality: OriginalityResult; findings: Finding[] },
): Promise<AiDoc> {
  const hash = hashText(args.original);
  let id = args.id ?? null;
  if (!id) {
    const [existing] = await query<{ id: string }>("SELECT id FROM ai_docs WHERE owner_id=$1 AND original_hash=$2 ORDER BY updated_at DESC LIMIT 1", [ownerId, hash]);
    if (existing) id = existing.id;
  }
  const vals = [args.title, args.original, hash, JSON.stringify(args.detector), JSON.stringify(args.checks), JSON.stringify(args.originality), JSON.stringify(args.findings)];
  if (id) {
    const [row] = await query<Row>(
      `UPDATE ai_docs SET title=$3, original=$4, original_hash=$5, detector=$6, checks=$7, originality=$8, findings=$9,
         humanized=CASE WHEN original_hash=$5 THEN humanized ELSE NULL END,
         fact_guard=CASE WHEN original_hash=$5 THEN fact_guard ELSE NULL END,
         articulation=CASE WHEN original_hash=$5 THEN articulation ELSE NULL END,
         humanize_status=CASE WHEN original_hash=$5 THEN humanize_status ELSE NULL END,
         status=CASE WHEN original_hash=$5 THEN status ELSE 'draft' END,
         approved_by=CASE WHEN original_hash=$5 THEN approved_by ELSE NULL END,
         approved_at=CASE WHEN original_hash=$5 THEN approved_at ELSE NULL END,
         updated_at=now()
       WHERE id=$1 AND owner_id=$2 RETURNING *`,
      [id, ownerId, ...vals],
    );
    if (row) return toDoc(row);
  }
  const newId = randomUUID();
  const [row] = await query<Row>(
    `INSERT INTO ai_docs(id, owner_id, title, original, original_hash, detector, checks, originality, findings)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [newId, ownerId, ...vals],
  );
  return toDoc(row);
}

/** Save a humanizer attempt with its guards. `status` is "blocked" when a guard withheld the rewrite (EDIT-02/04). */
export async function saveHumanized(
  ownerId: string,
  id: string,
  args: { humanized: string; changes: HumanizeChange[]; instructions: string; factGuard: FactGuardResult; articulation: ArticulationResult; status: HumanizeStatus; findings: Finding[] },
): Promise<AiDoc | null> {
  const [row] = await query<Row>(
    `UPDATE ai_docs SET humanized=$3, changes=$4, instructions=$5, fact_guard=$6, articulation=$7, humanize_status=$8, findings=$9, updated_at=now()
     WHERE id=$1 AND owner_id=$2 RETURNING *`,
    [id, ownerId, args.humanized, JSON.stringify(args.changes), args.instructions, JSON.stringify(args.factGuard), JSON.stringify(args.articulation), args.status, JSON.stringify(args.findings)],
  );
  return row ? toDoc(row) : null;
}

export async function setApproval(ownerId: string, id: string, approve: boolean, by: string): Promise<AiDoc | null> {
  // A rewrite withheld by a guard can never be approved.
  const [row] = await query<Row>(
    `UPDATE ai_docs SET status=$3, approved_by=$4, approved_at=$5, updated_at=now()
     WHERE id=$1 AND owner_id=$2 AND (NOT $6 OR humanize_status='passed') RETURNING *`,
    [id, ownerId, approve ? "approved" : "draft", approve ? by : null, approve ? new Date().toISOString() : null, approve],
  );
  return row ? toDoc(row) : null;
}

export async function deleteDoc(ownerId: string, id: string): Promise<void> {
  await query("DELETE FROM ai_docs WHERE id=$1 AND owner_id=$2", [id, ownerId]);
}
