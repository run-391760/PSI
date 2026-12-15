import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { passwordHash, rateLimit } from "@/lib/auth";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { otpEmail, sendTransactional, type OtpPurpose } from "@/lib/mail/transactional";

/**
 * One-time email codes for passwords: "Forgot password" (signed out) and "Change password with an email code"
 * (signed in, without the current password). Six digits, stored as an HMAC, valid 10 minutes, five attempts,
 * one use; a new request replaces the previous code. Requesting a code for an unknown email looks the same as
 * for a known one, so the form can't be used to find out who has an account.
 */
const TTL_MIN = 10;
const MAX_ATTEMPTS = 5;
const secret = () => process.env.APP_SECRET?.trim() || "nerve-signal-otp-dev";
export const codeHash = (userId: string, code: string) => createHmac("sha256", secret()).update(`${userId}:${code}`).digest("hex");
export const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");
const normEmail = (e: string) => e.trim().toLowerCase();

export async function requestOtp(emailRaw: string, purpose: OtpPurpose) {
  const email = normEmail(emailRaw);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError("Enter a valid email address.");
  await rateLimit(`otp:${purpose}:${email}`, 3, 900);
  await rateLimit("otp:global", 200, 3600);
  const [u] = await query<{ id: string; name: string }>("SELECT id, name FROM users WHERE lower(email)=$1", [email]);
  if (!u) return; // same answer as for a real account
  const code = newCode();
  await query("UPDATE auth_otps SET used_at=now() WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL", [u.id, purpose]);
  await query("INSERT INTO auth_otps(id,user_id,purpose,code_hash,expires_at) VALUES($1,$2,$3,$4,now() + ($5 * interval '1 minute'))", [randomUUID(), u.id, purpose, codeHash(u.id, code), TTL_MIN]);
  await sendTransactional({ to: email, ...otpEmail(u.name, code, purpose) });
}

/** Check the code and set the new password; every other session of the account is signed out. */
export async function resetWithOtp(emailRaw: string, code: string, password: string, purpose: OtpPurpose, keepSession?: string) {
  const email = normEmail(emailRaw);
  if (!/^\d{6}$/.test(code.trim())) throw new AppError("Enter the 6-digit code from the email.");
  if (password.length < 10 || password.length > 128) throw new AppError("Use 10 to 128 characters for the new password.");
  await rateLimit(`otp-verify:${email}`, 10, 900);
  const [u] = await query<{ id: string }>("SELECT id FROM users WHERE lower(email)=$1", [email]);
  const [otp] = u
    ? await query<{ id: string; code_hash: string; attempts: number }>(
        "SELECT id, code_hash, attempts FROM auth_otps WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1", [u.id, purpose])
    : [];
  if (!u || !otp) throw new AppError("That code has expired or was already used. Ask for a new one.", 400);
  if (otp.attempts >= MAX_ATTEMPTS) throw new AppError("Too many wrong codes. Ask for a new one.", 429);
  const a = Buffer.from(otp.code_hash, "hex"), b = Buffer.from(codeHash(u.id, code.trim()), "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await query("UPDATE auth_otps SET attempts=attempts+1 WHERE id=$1", [otp.id]);
    throw new AppError(`That code isn't right. ${Math.max(0, MAX_ATTEMPTS - otp.attempts - 1)} tries left.`, 400);
  }
  await query("UPDATE auth_otps SET used_at=now() WHERE id=$1", [otp.id]);
  await query("UPDATE users SET password_hash=$2 WHERE id=$1", [u.id, await passwordHash(password)]);
  await query("DELETE FROM sessions WHERE user_id=$1 AND ($2::text IS NULL OR token_hash<>$2)", [u.id, keepSession ?? null]);
  return u.id;
}
