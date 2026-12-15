"use server";

import { resetWithOtp, requestOtp } from "@/lib/auth-otp";
import { AppError } from "@/lib/domain";

export type OtpResult = { ok: true } | { ok: false; error: string };
const fail = (e: unknown): OtpResult => ({ ok: false, error: e instanceof AppError ? e.message : "Something went wrong. Try again." });

/** Step 1: email a code (the same answer whether or not the email has an account). */
export async function sendResetCodeAction(email: string): Promise<OtpResult> {
  try {
    await requestOtp(String(email ?? ""), "reset");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Step 2: the code and the new password; signs out every session of the account. */
export async function resetPasswordAction(email: string, code: string, password: string): Promise<OtpResult> {
  try {
    const uid = await resetWithOtp(String(email ?? ""), String(code ?? ""), String(password ?? ""), "reset");
    await import("@/lib/cx/admin/activity").then((a) => a.trackUser(uid, "auth.password_reset"));
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
