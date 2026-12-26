import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { parseSpec, specToParams, type DownloadSpec } from "./spec";

export type ColumnSet = {
  id: string;
  name: string;
  template: string;
  columns: { key: string; header?: string }[];
  shared: boolean;
  createdBy: string | null;
  createdByName: string | null;
  updatedAt: string;
};

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : "");

/** Saved column sets for a template — the "Create Template" column builder's output. */
export async function listColumnSets(projectId: string, template?: string): Promise<ColumnSet[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT s.id, s.name, s.template, s.columns, s.shared, s.created_by, s.updated_at,
            COALESCE(NULLIF(u.name,''), u.email) AS by_name
       FROM cx_ops_download_sets s LEFT JOIN users u ON u.id=s.created_by
      WHERE s.project_id=$1 AND ($2::text IS NULL OR s.template=$2)
      ORDER BY s.template, lower(s.name)`,
    [projectId, template ?? null],
  ).catch(() => []);
  return rows.map((r) => ({
    id: String(r.id), name: String(r.name ?? ""), template: String(r.template ?? "tickets"),
    columns: Array.isArray(r.columns) ? (r.columns as { key: string; header?: string }[]) : [],
    shared: r.shared !== false, createdBy: (r.created_by as string) ?? null, createdByName: (r.by_name as string) ?? null,
    updatedAt: iso(r.updated_at),
  }));
}

export async function saveColumnSet(
  projectId: string, userId: string,
  input: { id?: string | null; name: string; template: string; columns: { key: string; header?: string }[] },
): Promise<string> {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error("Give the column set a name.");
  const cols = JSON.stringify(input.columns.slice(0, 120));
  if (input.id) {
    await query("UPDATE cx_ops_download_sets SET name=$3, columns=$4::jsonb, updated_at=now() WHERE id=$1 AND project_id=$2",
      [input.id, projectId, name, cols]);
    return input.id;
  }
  const id = randomUUID();
  await query(
    `INSERT INTO cx_ops_download_sets(id,project_id,name,template,columns,created_by) VALUES($1,$2,$3,$4,$5::jsonb,$6)
     ON CONFLICT (project_id, template, lower(name)) DO UPDATE SET columns=EXCLUDED.columns, updated_at=now()`,
    [id, projectId, name, input.template, cols, userId],
  );
  return id;
}

export async function deleteColumnSet(projectId: string, id: string) {
  await query("DELETE FROM cx_ops_download_sets WHERE id=$1 AND project_id=$2", [id, projectId]);
}

export type DownloadRun = {
  id: string;
  at: string;
  by: string;
  template: string;
  filename: string;
  format: string;
  rows: number;
  total: number | null;
  truncated: boolean;
  everyone: boolean;
  error: string | null;
  /** The filters behind it, so the info button can show them. */
  spec: DownloadSpec;
};

/**
 * Record a download. This is written whether the file was built or the attempt failed, because "who took what, when"
 * is the point of a history: a download that errored still says somebody tried to take the brand's tickets out.
 */
export async function recordRun(projectId: string, userId: string, r: {
  spec: DownloadSpec; filename: string; rows: number; total: number | null; truncated: boolean; everyone: boolean; ms: number; error?: string | null;
}) {
  await query(
    `INSERT INTO cx_ops_download_runs(id,project_id,user_id,template,spec,filename,format,rows,total,truncated,everyone,ms,error)
     VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13)`,
    // Stored in the same shape the download link uses, so `parseSpec` reads it back exactly and "repeat this
    // download" is a straight hand-back of the parameters rather than a second, drifting mapping.
    [randomUUID(), projectId, userId, r.spec.template, JSON.stringify(Object.fromEntries(specToParams(r.spec, projectId))), r.filename, r.spec.format,
      r.rows, r.total, r.truncated, r.everyone, Math.round(r.ms), r.error ?? null],
  ).catch(() => undefined);
}

/** Recent downloads. Without `export_all` a person sees only their own. */
export async function listRuns(projectId: string, opts: { userId?: string | null; limit?: number } = {}): Promise<DownloadRun[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT r.id, r.created_at, r.template, r.filename, r.format, r.rows, r.total, r.truncated, r.everyone, r.error, r.spec,
            COALESCE(NULLIF(u.name,''), u.email) AS by_name
       FROM cx_ops_download_runs r LEFT JOIN users u ON u.id=r.user_id
      WHERE r.project_id=$1 AND ($2::text IS NULL OR r.user_id=$2)
      ORDER BY r.created_at DESC LIMIT ${Math.min(200, Math.max(1, opts.limit ?? 40))}`,
    [projectId, opts.userId ?? null],
  ).catch(() => []);
  return rows.map((r) => {
    const raw = (r.spec ?? {}) as Record<string, unknown>;
    return {
      id: String(r.id), at: iso(r.created_at), by: String(r.by_name ?? "—"), template: String(r.template ?? "tickets"),
      filename: String(r.filename ?? ""), format: String(r.format ?? "xlsx"), rows: Number(r.rows ?? 0),
      total: r.total === null || r.total === undefined ? null : Number(r.total),
      truncated: r.truncated === true, everyone: r.everyone === true, error: (r.error as string) ?? null,
      spec: parseSpec((k) => raw[k]),
    };
  });
}
