"use server";

import { cookies } from "next/headers";
import { hash, requireUser, SESSION_COOKIE } from "@/lib/auth";
import { requestOtp, resetWithOtp } from "@/lib/auth-otp";
import { AppError } from "@/lib/domain";

export type OtpResult = { ok: true } | { ok: false; error: string };
const fail = (e: unknown): OtpResult => ({ ok: false, error: e instanceof AppError ? e.message : "Something went wrong. Try again." });

/** Email a code to the signed-in user's own address (change the password without the current one). */
export async function sendChangeCodeAction(): Promise<OtpResult> {
  try {
    const user = await requireUser();
    await requestOtp(user.email, "change");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Set the new password with the emailed code; this session stays signed in, every other one is signed out. */
export async function changeWithCodeAction(code: string, password: string): Promise<OtpResult> {
  try {
    const user = await requireUser();
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    await resetWithOtp(user.email, String(code ?? ""), String(password ?? ""), "change", token ? hash(token) : undefined);
    await import("@/lib/cx/admin/activity").then((a) => a.trackUser({ id: user.id, name: user.name || user.email }, "auth.password", "with an email code"));
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
