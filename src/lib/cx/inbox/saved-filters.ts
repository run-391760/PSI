import { query } from "@/lib/db";

/**
 * The filters someone last used on All conversations or Queued tickets, kept for their current sign-in on the
 * current day (India time): leaving and coming back (a ticket, another page, a refresh of a bare link) brings them
 * back; signing in again, being signed out for inactivity, or the next day starts from the defaults.
 */
export type FilterPage = "all" | "queue";
const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

export async function rememberFilters(userId: string, projectId: string, page: FilterPage, session: string, qs: string) {
  await query(
    `INSERT INTO cx_inbox_saved_filters(user_id,project_id,page,session_key,day,query,updated_at) VALUES($1,$2,$3,$4,${TODAY},$5,now())
     ON CONFLICT(user_id,project_id,page) DO UPDATE SET session_key=$4, day=${TODAY}, query=$5, updated_at=now()`,
    [userId, projectId, page, session, qs],
  );
}

/** The saved filters, only for the same sign-in and the same day. */
export async function recallFilters(userId: string, projectId: string, page: FilterPage, session: string): Promise<string | null> {
  const [r] = await query<{ query: string }>(
    `SELECT query FROM cx_inbox_saved_filters WHERE user_id=$1 AND project_id=$2 AND page=$3 AND session_key=$4 AND day=${TODAY}`,
    [userId, projectId, page, session],
  );
  return r?.query || null;
}

export async function forgetFilters(userId: string, projectId: string, page: FilterPage) {
  await query("DELETE FROM cx_inbox_saved_filters WHERE user_id=$1 AND project_id=$2 AND page=$3", [userId, projectId, page]);
}
