import { query } from "@/lib/db";
import type { LinkedInIdentity } from "./linkedin";

/**
 * LinkedIn member names by their ID (urn:li:person:…), for tickets that show "LinkedIn member".
 * LinkedIn gives member profiles only to apps it approved for its Profile API, so this asks once and, when
 * LinkedIn refuses, stops asking for a day (remembered per brand) instead of on every 5-minute check. If LinkedIn
 * approves the app later, names start filling in by themselves.
 */
type Obj = Record<string, any>;
const local = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" ? String(Object.values((v as Obj).localized ?? {})[0] ?? "") : "");

/** A member profile (versioned or v2 People API) → identity (pure). */
export function personIdentity(urn: string, p: Obj | null | undefined): LinkedInIdentity | null {
  if (!p || typeof p !== "object") return null;
  const name = [p.localizedFirstName ?? local(p.firstName), p.localizedLastName ?? local(p.lastName)].filter(Boolean).join(" ").trim();
  let photo = "";
  for (const el of (p.profilePicture?.["displayImage~"]?.elements ?? []) as Obj[])
    for (const ident of (el.identifiers ?? []) as Obj[]) if (/^https:\/\//.test(String(ident.identifier ?? ""))) photo = String(ident.identifier);
  const username = String(p.vanityName ?? "").trim();
  return name || username ? { urn, name, username, photo } : null;
}

async function fetchPerson(id: string, token: string): Promise<{ status: number; json: Obj }> {
  const { linkedInVersion } = await import("@/lib/cx/linkedin-version");
  const fields = "projection=(id,localizedFirstName,localizedLastName,firstName,lastName,vanityName,profilePicture(displayImage~:playableStreams))";
  for (const url of [`https://api.linkedin.com/rest/people/(id:${encodeURIComponent(id)})?${fields}`, `https://api.linkedin.com/v2/people/(id:${encodeURIComponent(id)})?${fields}`]) {
    const r = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, "X-Restli-Protocol-Version": "2.0.0", ...(url.includes("/rest/") ? { "LinkedIn-Version": linkedInVersion() } : {}) },
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!r) continue;
    const json = (await r.json().catch(() => ({}))) as Obj;
    if (r.ok) return { status: 200, json };
    if (url.includes("/v2/")) return { status: r.status, json };
  }
  return { status: 0, json: {} };
}

/** Names for these member URNs (skipped for a day after LinkedIn refuses this brand's token). */
export async function memberIdentities(projectId: string, urns: string[], token: string, limit = 25): Promise<LinkedInIdentity[]> {
  const people = [...new Set(urns.filter((u) => /^urn:li:person:[\w-]+$/.test(u)))].slice(0, limit);
  if (!people.length) return [];
  const [state] = await query<{ refused: boolean }>(
    "SELECT EXISTS (SELECT 1 FROM cx_admin_audit WHERE project_id=$1 AND action='linkedin.people_refused' AND created_at > now() - interval '1 day') AS refused",
    [projectId],
  );
  if (state?.refused) return [];
  const out: LinkedInIdentity[] = [];
  for (const urn of people) {
    const r = await fetchPerson(urn.slice("urn:li:person:".length), token);
    if (r.status === 401 || r.status === 403) {
      const { audit } = await import("@/lib/cx/admin/audit");
      await audit(projectId, null, "linkedin.people_refused", "LinkedIn member names", String(r.json?.message ?? `HTTP ${r.status}`).slice(0, 300));
      break;
    }
    const who = personIdentity(urn, r.json);
    if (who) out.push(who);
  }
  return out;
}

/** Existing "LinkedIn member" contacts: try their names (a few per check), then name their tickets. */
export async function backfillMemberNames(projectId: string, token: string, limit = 25) {
  const rows = await query<{ urn: string }>(
    `SELECT DISTINCT c.handles->>'linkedin' AS urn FROM cx_contacts c
      WHERE c.project_id=$1 AND c.name IN ('','LinkedIn member') AND c.handles->>'linkedin' LIKE 'urn:li:person:%'
        AND NOT COALESCE((c.attributes->>'li_member_asked')::boolean, false)
      LIMIT $2`,
    [projectId, limit],
  );
  if (!rows.length) return [];
  const found = await memberIdentities(projectId, rows.map((r) => r.urn), token, limit);
  const got = new Set(found.map((f) => f.urn));
  // Asked once per member (LinkedIn answered): not asked again on every check.
  await query(
    `UPDATE cx_contacts SET attributes=COALESCE(attributes,'{}'::jsonb) || '{"li_member_asked":true}'::jsonb
      WHERE project_id=$1 AND handles->>'linkedin' = ANY($2)`,
    [projectId, rows.map((r) => r.urn).filter((u) => got.has(u) || found.length > 0)],
  );
  for (const p of found.filter((x) => x.photo))
    await query("UPDATE cx_contacts SET avatar_url=$3, avatar_at=now() WHERE project_id=$1 AND handles->>'linkedin'=$2", [projectId, p.urn, p.photo]);
  return found;
}
