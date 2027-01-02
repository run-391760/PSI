import { NextResponse } from "next/server";
import { readSignedRequest } from "@/lib/cx/meta-deletion";

/**
 * Threads "Uninstall callback URL": https://<host>/api/threads/deauthorize
 * (Meta app → Threads use case → Settings). Threads calls this when someone removes the app.
 *
 * Removing an app is not by itself a request to delete anything — that is the delete callback, next door,
 * and it is the one that erases conversations. So this verifies the signature, answers, and keeps nothing:
 * writing a record here would store a person's Threads id in response to them withdrawing access, which is
 * the opposite of what the call means. Meta requires the endpoint to exist and to answer 200.
 */
export async function POST(req: Request) {
  const secret = process.env.META_APP_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "Not configured (META_APP_SECRET)." }, { status: 503 });
  const payload = await readSignedRequest(req, secret);
  if (!payload) return NextResponse.json({ error: "Invalid signed_request." }, { status: 400 });
  return NextResponse.json({ ok: true });
}
