import { NextResponse } from "next/server";
import { handleDeletionRequest, parseSignedRequest } from "@/lib/cx/meta-deletion";

/**
 * Meta "Data deletion request callback URL": https://<host>/api/meta/data-deletion
 * (Meta app → App settings → Basic → User data deletion). Meta POSTs a form with `signed_request`; we answer with
 * the status page URL and a confirmation code, as Meta requires. Needs META_APP_SECRET.
 */
export async function POST(req: Request) {
  const secret = process.env.META_APP_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "Data deletion isn't configured (META_APP_SECRET)." }, { status: 503 });
  let signed: string | null = null;
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) signed = String(((await req.json()) as { signed_request?: unknown }).signed_request ?? "");
    else signed = (await req.formData()).get("signed_request")?.toString() ?? null;
  } catch {
    return NextResponse.json({ error: "Missing signed_request." }, { status: 400 });
  }
  const payload = parseSignedRequest(signed, secret);
  if (!payload) return NextResponse.json({ error: "Invalid signed_request." }, { status: 400 });
  const { code } = await handleDeletionRequest(payload.user_id, "meta");
  const origin = (process.env.APP_ORIGIN || process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
  return NextResponse.json({ url: `${origin}/data-deletion?code=${code}`, confirmation_code: code });
}
