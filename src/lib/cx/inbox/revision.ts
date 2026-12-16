import { query } from "@/lib/db";

export async function inboxRevision(brandId: string, listening: boolean) {
  const [row] = await query<{ revision: string }>(
    `SELECT json_build_array(
       (SELECT json_build_array(count(*), max(updated_at)) FROM cx_tickets WHERE project_id=$1),
       (SELECT max(updated_at) FROM cx_admin_ticket_state WHERE project_id=$1),
       CASE WHEN $2 THEN (SELECT json_build_array(count(*), max(fetched_at)) FROM cx_mentions WHERE project_id=$1) END
     )::text AS revision`,
    [brandId, listening],
  );
  return row.revision;
}
