import { AppError } from "@/lib/domain";

/**
 * Account emails (one-time codes, new-user welcome) through the university's transactional email API (Tradai).
 * Server settings: TRADAI_API_KEY (required), TRADAI_API_URL, MAIL_FROM (default no-reply@paruluniversity.ac.in),
 * MAIL_SENDER_NAME (default Parul University). The key is never sent to the browser.
 */
const DEFAULT_URL = "https://eapi01.tradai.co/api/v1/email/send";
export const mailConfigured = () => !!process.env.TRADAI_API_KEY?.trim();

export async function sendTransactional(m: { to: string; subject: string; html: string }) {
  const key = process.env.TRADAI_API_KEY?.trim();
  if (!key) throw new AppError("Email isn't set up on the server (TRADAI_API_KEY). Ask your administrator.", 503);
  const res = await fetch(process.env.TRADAI_API_URL?.trim() || DEFAULT_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-apikey": key },
    body: JSON.stringify({
      from: process.env.MAIL_FROM?.trim() || "no-reply@paruluniversity.ac.in",
      senderName: process.env.MAIL_SENDER_NAME?.trim() || "Parul University",
      to: [{ email: m.to }],
      subject: m.subject,
      trackOpens: false,
      trackLinks: false,
      htmlBody: m.html,
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 200);
    console.error("[mail] send failed", res.status, text);
    throw new AppError("The email couldn't be sent right now. Try again in a minute.", 502);
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The platform's email frame: Nerve Signal header, content, Parul University footer. Pure. */
export function frame(title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;background:#f6f5fb;font-family:Arial,Helvetica,sans-serif;color:#1f1d2b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f5fb;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #e7e4f0;border-radius:12px">
<tr><td style="padding:22px 28px;border-bottom:1px solid #eeeaf5"><span style="font-size:18px;font-weight:700;color:#1f1d2b">Nerve Signal</span>
<span style="font-size:12px;color:#7a7590;margin-left:6px">Parul University ORM</span></td></tr>
<tr><td style="padding:26px 28px"><h1 style="margin:0 0 14px;font-size:20px;color:#1f1d2b">${esc(title)}</h1>${body}</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #eeeaf5;font-size:12px;color:#7a7590">Sent by Parul University's Nerve Signal platform. If you didn't expect this email, you can ignore it; nothing changes on your account.</td></tr>
</table></td></tr></table></body></html>`;
}

export type OtpPurpose = "reset" | "change";
/** One-time code email for a password reset or change. Pure. */
export function otpEmail(name: string, code: string, purpose: OtpPurpose) {
  const what = purpose === "reset" ? "reset your password" : "change your password";
  return {
    subject: `${code} is your Nerve Signal verification code`,
    html: frame("Your verification code", `
<p style="margin:0 0 12px;font-size:14px;line-height:1.6">Hi ${esc(name || "there")},</p>
<p style="margin:0 0 16px;font-size:14px;line-height:1.6">Use this code to ${what} on Nerve Signal:</p>
<p style="margin:0 0 16px;font-size:30px;font-weight:700;letter-spacing:8px;color:#5b21b6">${esc(code)}</p>
<p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#4b475c">The code expires in 10 minutes and works once. Never share it: the Nerve Signal team will never ask you for it.</p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#4b475c">If you didn't ask to ${what}, ignore this email; your password stays the same.</p>`),
  };
}

/** Welcome email for a user an administrator created (the administrator shares the first password). Pure. */
export function welcomeEmail(p: { name: string; email: string; brand: string; role: string; by: string; loginUrl: string; resetUrl: string }) {
  return {
    subject: `Your Nerve Signal account for ${p.brand}`,
    html: frame("Your account is ready", `
<p style="margin:0 0 12px;font-size:14px;line-height:1.6">Hi ${esc(p.name || "there")},</p>
<p style="margin:0 0 12px;font-size:14px;line-height:1.6">${esc(p.by)} created your Nerve Signal account to work on <b>${esc(p.brand)}</b> as <b>${esc(p.role)}</b>.</p>
<p style="margin:0 0 12px;font-size:14px;line-height:1.6">Sign in with <b>${esc(p.email)}</b> and the password ${esc(p.by)} gave you, then set your own password:
Account settings → Password, verified with a code sent to this email.</p>
<p style="margin:18px 0"><a href="${esc(p.loginUrl)}" style="display:inline-block;background:#5b21b6;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px;font-weight:600">Sign in to Nerve Signal</a></p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#4b475c">Don't have the password? <a href="${esc(p.resetUrl)}" style="color:#5b21b6">Set one with an email code</a>.</p>`),
  };
}
