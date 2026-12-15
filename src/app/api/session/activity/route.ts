import { NextResponse, type NextRequest } from "next/server";
import { idleMinutes, touchSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** The browser's activity report for the idle sign-out: {idleMs} = time since the user last interacted. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { idleMs?: unknown };
  const ok = await touchSession(Number(body.idleMs) || 0);
  return NextResponse.json({ ok, idleMinutes: idleMinutes() }, { status: ok ? 200 : 401 });
}
