import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { query } from "@/lib/db";
import { frame, mailConfigured, sendTransactional } from "@/lib/mail/transactional";
import { SITE } from "@/lib/site";

/**
 * Meta's "Data deletion request callback" (Meta app → App settings → Basic → User data deletion):
 * Meta POSTs a form field `signed_request` when someone removes the app and asks for their data to be deleted.
 * We check its signature with META_APP_SECRET, record the request with a confirmation code, delete the matching
 * contact's conversations when Meta's user ID equals a stored Facebook / Instagram sender ID exactly, and otherwise
 * leave it for the ORM team (emailed, when email is set up), who complete it within 30 days. Meta shows the person
 * the status page /data-deletion?code=<code>.
 */

export type SignedPayload = { user_id: string; algorithm?: string; issued_at?: number };

const b64url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

/** Verify and decode a Meta signed_request (HMAC-SHA256 of the payload part with the app secret). Pure. */
export function parseSignedRequest(signed: string | null | undefined, appSecret: string): SignedPayload | null {
  if (!signed || !appSecret) return null;
  const [sig, payload, extra] = signed.split(".");
  if (!sig || !payload || extra !== undefined) return null;
  const expected = createHmac("sha256", appSecret).update(payload).digest();
  const given = b64url(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(b64url(payload).toString("utf8")) as SignedPayload;
    if (data.algorithm && String(data.algorithm).toUpperCase() !== "HMAC-SHA256") return null;
    if (!data.user_id || !/^[\w.-]{1,64}$/.test(String(data.user_id))) return null;
    return { ...data, user_id: String(data.user_id) };
  } catch {
    return null;
  }
}

/** A confirmation code people can read out: DEL- and 10 letters / digits without look-alikes. */
export function confirmationCode(): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return "DEL-" + Array.from(randomBytes(10), (b) => abc[b % abc.length]).join("");
}

export const isCode = (v: string | null | undefined) => !!v && /^DEL-[A-Z2-9]{10}$/.test(v);

export type DeletionStatus = { code: string; status: "received" | "completed"; received_at: string; completed_at: string | null; detail: string };

/** Record a request and delete what matches exactly. Returns the confirmation code. */
export async function handleDeletionRequest(userId: string, source = "meta"): Promise<{ code: string; status: DeletionStatus["status"]; deleted: number }> {
  const code = confirmationCode();
  const contacts = await query<{ id: string }>(
    "SELECT id FROM cx_contacts WHERE handles->>'facebook'=$1 OR handles->>'instagram'=$1 OR handles->>'messenger'=$1 OR handles->>'threads'=$1",
    [userId],
  );
  const ids = contacts.map((c) => c.id);
  let deleted = 0;
  if (ids.length) {
    const t = await query<{ id: string }>("DELETE FROM cx_tickets WHERE contact_id = ANY($1::text[]) RETURNING id", [ids]);
    await query("DELETE FROM cx_contacts WHERE id = ANY($1::text[])", [ids]);
    deleted = t.length;
  }
  const status = ids.length ? "completed" : "received";
  const detail = ids.length
    ? `Deleted ${ids.length} contact record${ids.length === 1 ? "" : "s"} and ${deleted} conversation${deleted === 1 ? "" : "s"}.`
    : "No stored conversation matched the ID Meta sent. The ORM team checks by hand and completes the request within 30 days.";
  await query(
    "INSERT INTO data_deletion_requests(code, source, external_user_id, status, detail, completed_at) VALUES ($1,$2,$3,$4,$5,$6)",
    [code, source, userId, status, detail, status === "completed" ? new Date() : null],
  );
  if (status === "received" && mailConfigured()) {
    const body = `<p>Meta sent a data deletion request for user ID <b>${userId}</b> (confirmation code <b>${code}</b>). No stored conversation matched that ID automatically.</p><p>Search the inbox for this person's messages and comments and delete them within 30 days of today. Meta shows the person the status page for this code.</p>`;
    await sendTransactional({ to: SITE.email, subject: `Data deletion request ${code}`, html: frame("Data deletion request", body) }).catch((e) => console.error("[data-deletion] email failed", e));
  }
  return { code, status, deleted };
}

export async function deletionStatus(code: string): Promise<DeletionStatus | null> {
  if (!isCode(code)) return null;
  const [r] = await query<DeletionStatus>(
    "SELECT code, status, received_at::text, completed_at::text, detail FROM data_deletion_requests WHERE code=$1",
    [code],
  );
  return r ?? null;
}


/**
 * Read Meta's `signed_request` off a request, whichever way it was sent, and verify it.
 *
 * Meta posts form-encoded from its own servers and JSON from some test tools, and every callback it asks an
 * app to expose — data deletion, and Threads' deletion and deauthorize — carries the same field signed with
 * the same app secret. Returns null when there is no secret, nothing to read, or the signature does not hold:
 * the caller decides which of those deserves which status.
 */
export async function readSignedRequest(req: Request, secret: string): Promise<SignedPayload | null> {
  let signed: string | null = null;
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) signed = String(((await req.json()) as { signed_request?: unknown }).signed_request ?? "");
    else signed = (await req.formData()).get("signed_request")?.toString() ?? null;
  } catch {
    return null;
  }
  return parseSignedRequest(signed, secret);
}
