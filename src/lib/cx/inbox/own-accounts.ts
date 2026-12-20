import { query } from "@/lib/db";

/**
 * The brand's own connected accounts (pages, profiles, numbers), so what they post themselves (a reply the team
 * sent, a post by one of the brand's pages that tags another) never comes back in as a customer ticket.
 */
export type OwnAccounts = { ids: Set<string>; handles: Set<string> };

/** "@Parul_University", "Parul University" → "parul_university" / "paruluniversity" (pure). */
export const normHandle = (s: string | null | undefined) => (s ?? "").trim().replace(/^@/, "").replace(/\s+/g, "").toLowerCase();

/** Account ids and usernames of the brand's connected channels of one network (or all networks). */
export async function ownAccounts(projectId: string, kind?: string): Promise<OwnAccounts> {
  const rows = await query<{ name: string | null; account: string | null; label: string | null; username: string | null }>(
    `SELECT name, config->>'accountId' AS account, config->>'label' AS label, config->>'username' AS username
       FROM cx_channels WHERE project_id=$1 AND ($2::text IS NULL OR kind=$2)`,
    [projectId, kind ?? null],
  );
  const ids = new Set<string>();
  const handles = new Set<string>();
  for (const r of rows) {
    if (r.account) ids.add(r.account);
    for (const h of [r.name, r.label, r.username]) {
      const n = normHandle(h);
      if (n.length >= 3) handles.add(n);
    }
  }
  return { ids, handles };
}

/** Whether a sender (id and/or username) is one of the brand's own accounts (pure). */
export function isOwnSender(own: OwnAccounts, sender: { id?: string | null; username?: string | null }) {
  if (sender.id && own.ids.has(sender.id)) return true;
  const ids = [sender.username, sender.id?.startsWith("@") ? sender.id : null].map(normHandle).filter((h) => h.length >= 3);
  return ids.some((h) => own.handles.has(h));
}
