import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { autoTarget } from "../src/lib/cx/admin/presence";
import { pickPhoto } from "../src/lib/cx/inbox/contact-photos";
import { otpEmail, welcomeEmail } from "../src/lib/mail/transactional";

test("automatic presence: active → Available, idle → Offline, otherwise unchanged", () => {
  assert.equal(autoTarget("offline", true), "available");
  assert.equal(autoTarget("break", true), "available");
  assert.equal(autoTarget("available", true), null);
  assert.equal(autoTarget("available", false), "offline");
  assert.equal(autoTarget("offline", false), null);
});

test("contact photo: messaging profile first, then Business Discovery, never the default silhouette", () => {
  assert.equal(pickPhoto({ profile_pic: "https://cdn/a.jpg" }, null), "https://cdn/a.jpg");
  assert.equal(pickPhoto(null, { business_discovery: { profile_picture_url: "https://cdn/b.jpg" } }), "https://cdn/b.jpg");
  assert.equal(pickPhoto(null, { data: { url: "https://cdn/c.jpg", is_silhouette: true } }), null);
  assert.equal(pickPhoto({ profile_pic: "http://insecure" }, null), null);
});

test("account emails carry the code and escape names", () => {
  const m = otpEmail("<b>Yash</b>", "042317", "reset");
  assert.match(m.subject, /042317/);
  assert.match(m.html, /042317/);
  assert.ok(!m.html.includes("<b>Yash</b>"));
  const w = welcomeEmail({ name: "A", email: "a@x.in", brand: "Parul University", role: "agent", by: "Admin", loginUrl: "https://ns/login", resetUrl: "https://ns/forgot-password?email=a%40x.in" });
  assert.match(w.html, /https:\/\/ns\/login/);
  assert.ok(!/password\s*:\s*\S{10}/i.test(w.html));
});

test("password reset with an email code: wrong code counts, right code sets the password once", async () => {
  process.env.TRADAI_API_KEY = "test-key";
  const { query } = await import("../src/lib/db");
  const { requestOtp, resetWithOtp } = await import("../src/lib/auth-otp");
  const { verifyPassword } = await import("../src/lib/auth");
  const id = randomUUID();
  const email = `otp-${id.slice(0, 8)}@example.com`;
  const sent: { to: string; html: string; key: string | null }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    const b = JSON.parse(String(init.body));
    sent.push({ to: b.to[0].email, html: b.htmlBody, key: new Headers(init.headers).get("x-apikey") });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'OTP Test','x')", [id, email]);
    await requestOtp("nobody-" + email, "reset"); // unknown email: no error, no mail
    assert.equal(sent.length, 0);
    await requestOtp(email.toUpperCase(), "reset");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.to, email);
    assert.equal(sent[0]!.key, "test-key");
    const code = /letter-spacing:8px[^>]*>(\d{6})</.exec(sent[0]!.html)?.[1];
    assert.ok(code);
    const wrong = code === "000000" ? "111111" : "000000";
    await assert.rejects(resetWithOtp(email, wrong, "new-password-123", "reset"), /isn't right/);
    await assert.rejects(resetWithOtp(email, code!, "short", "reset"), /10 to 128/);
    await resetWithOtp(email, code!, "new-password-123", "reset");
    const [u] = await query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id=$1", [id]);
    assert.ok(await verifyPassword("new-password-123", u!.password_hash));
    await assert.rejects(resetWithOtp(email, code!, "another-password-1", "reset"), /expired or was already used/);
  } finally {
    globalThis.fetch = real;
    await query("DELETE FROM users WHERE id=$1", [id]);
    delete process.env.TRADAI_API_KEY;
  }
});
