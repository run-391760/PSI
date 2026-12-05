import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import type { ContentFlag } from "./quality";
import type { DetectResult } from "./detect";

export type DocStatus = "draft" | "approved";
export type HumanizeChange = { type: string; note: string };

export type AiDoc = {
  id: string;
  title: string;
  original: string;
  humanized: string | null;
  instructions: string;
  detector: DetectResult | null;
  checks: ContentFlag[];
  changes: HumanizeChange[];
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
  detector: DetectResult | null; checks: ContentFlag[] | null; changes: HumanizeChange[] | null;
  status: DocStatus; approved_by: string | null; approved_at: string | null; created_at: string; updated_at: string;
};
const toDoc = (r: Row): AiDoc => ({
  id: r.id, title: r.title, original: r.original, humanized: r.humanized, instructions: r.instructions,
  detector: r.detector, checks: r.checks ?? [], changes: r.changes ?? [], status: r.status,
  approvedBy: r.approved_by, approvedAt: r.approved_at, createdAt: r.created_at, updatedAt: r.updated_at,
});

export async function listDocs(ownerId: string): Promise<AiDocSummary[]> {
  const rows = await query<{ id: string; title: string; status: DocStatus; updated_at: string; detector: DetectResult | null; original: string }>(
    "SELECT id, title, status, updated_at, detector, original FROM ai_docs WHERE owner_id=$1 ORDER BY updated_at DESC LIMIT 100",
    [ownerId],
  );
  return rows.map((r) => ({ id: r.id, title: r.title, status: r.status, updatedAt: r.updated_at, label: r.detector?.label ?? null, words: r.detector?.metrics.words ?? 0 }));
}

export async function getDoc(ownerId: string, id: string): Promise<AiDoc | null> {
  const [row] = await query<Row>("SELECT * FROM ai_docs WHERE id=$1 AND owner_id=$2", [id, ownerId]);
  return row ? toDoc(row) : null;
}

/** Save a new or edited draft with its fresh analysis. Editing the text clears a prior approval. */
export async function saveAnalysis(
  ownerId: string,
  args: { id?: string | null; title: string; original: string; detector: DetectResult; checks: ContentFlag[] },
): Promise<AiDoc> {
  const hash = hashText(args.original);
  // Reuse an existing doc with identical text (re-checks and double-clicks shouldn't pile up copies).
  let id = args.id ?? null;
  if (!id) {
    const [existing] = await query<{ id: string }>("SELECT id FROM ai_docs WHERE owner_id=$1 AND original_hash=$2 ORDER BY updated_at DESC LIMIT 1", [ownerId, hash]);
    if (existing) id = existing.id;
  }
  if (id) {
    const [row] = await query<Row>(
      `UPDATE ai_docs SET title=$3, original=$4, original_hash=$5, detector=$6, checks=$7,
         status=CASE WHEN original_hash=$5 THEN status ELSE 'draft' END,
         approved_by=CASE WHEN original_hash=$5 THEN approved_by ELSE NULL END,
         approved_at=CASE WHEN original_hash=$5 THEN approved_at ELSE NULL END,
         updated_at=now()
       WHERE id=$1 AND owner_id=$2 RETURNING *`,
      [id, ownerId, args.title, args.original, hash, JSON.stringify(args.detector), JSON.stringify(args.checks)],
    );
    if (row) return toDoc(row);
  }
  const newId = randomUUID();
  const [row] = await query<Row>(
    `INSERT INTO ai_docs(id, owner_id, title, original, original_hash, detector, checks)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [newId, ownerId, args.title, args.original, hash, JSON.stringify(args.detector), JSON.stringify(args.checks)],
  );
  return toDoc(row);
}

export async function saveHumanized(ownerId: string, id: string, humanized: string, changes: HumanizeChange[], instructions: string): Promise<AiDoc | null> {
  const [row] = await query<Row>(
    "UPDATE ai_docs SET humanized=$3, changes=$4, instructions=$5, updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING *",
    [id, ownerId, humanized, JSON.stringify(changes), instructions],
  );
  return row ? toDoc(row) : null;
}

export async function setApproval(ownerId: string, id: string, approve: boolean, by: string): Promise<AiDoc | null> {
  const [row] = await query<Row>(
    `UPDATE ai_docs SET status=$3, approved_by=$4, approved_at=$5, updated_at=now() WHERE id=$1 AND owner_id=$2 RETURNING *`,
    [id, ownerId, approve ? "approved" : "draft", approve ? by : null, approve ? new Date().toISOString() : null],
  );
  return row ? toDoc(row) : null;
}

export async function deleteDoc(ownerId: string, id: string): Promise<void> {
  await query("DELETE FROM ai_docs WHERE id=$1 AND owner_id=$2", [id, ownerId]);
}
