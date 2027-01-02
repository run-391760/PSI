import { NextResponse } from "next/server";
import { handleDeletionRequest, readSignedRequest } from "@/lib/cx/meta-deletion";

/**
 * Threads "Delete callback URL": https://<host>/api/threads/data-deletion
 * (Meta app → Threads use case → Settings). Threads posts the same `signed_request` as the Facebook and
 * Instagram deletion callback, signed with the same app secret, and expects the same answer: where the person
 * can check the request, and a code to quote. Recorded against source "threads" so the two are told apart.
 */
export async function POST(req: Request) {
  const secret = process.env.META_APP_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "Data deletion isn't configured (META_APP_SECRET)." }, { status: 503 });
  const payload = await readSignedRequest(req, secret);
  if (!payload) return NextResponse.json({ error: "Invalid signed_request." }, { status: 400 });
  const { code } = await handleDeletionRequest(payload.user_id, "threads");
  const origin = (process.env.APP_ORIGIN || process.env.APP_URL || new URL(req.url).origin).replace(/\/$/, "");
  return NextResponse.json({ url: `${origin}/data-deletion?code=${code}`, confirmation_code: code });
}
