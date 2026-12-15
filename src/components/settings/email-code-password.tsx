"use client";

import { useState } from "react";
import { changeWithCodeAction, sendChangeCodeAction } from "@/app/(app)/settings/otp-actions";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/input";

/** Change the password with a code emailed to the account (for users given a password by an administrator). */
export function EmailCodePassword({ email, onBack }: { email: string; onBack: () => void }) {
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "good" | "critical" | "info"; text: string } | null>(null);
  const send = async () => {
    setBusy(true); setMsg(null);
    const r = await sendChangeCodeAction();
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "critical", text: r.error });
    setSent(true);
    setMsg({ tone: "info", text: `A 6-digit code was sent to ${email}. It expires in 10 minutes.` });
  };
  const save = async () => {
    if (pw !== pw2) return setMsg({ tone: "critical", text: "The two passwords don't match." });
    setBusy(true); setMsg(null);
    const r = await changeWithCodeAction(code, pw);
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "critical", text: r.error });
    setCode(""); setPw(""); setPw2(""); setSent(false);
    setMsg({ tone: "good", text: "Password changed. Other sessions were signed out." });
  };
  return (
    <form className="space-y-3.5" onSubmit={(e) => { e.preventDefault(); void (sent ? save() : send()); }}>
      {msg && <Callout tone={msg.tone}>{msg.text}</Callout>}
      {!sent ? (
        <p className="text-[13px] text-text-2">We&apos;ll email a code to <b>{email}</b>; with it you can set a new password without the current one.</p>
      ) : (
        <>
          <Field label="6-digit code" htmlFor="oc-code">
            <Input id="oc-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="font-mono tracking-[0.4em]" required />
          </Field>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="New password" htmlFor="oc-pw" hint="At least 10 characters."><Input id="oc-pw" type="password" autoComplete="new-password" minLength={10} maxLength={128} value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
            <Field label="Confirm new password" htmlFor="oc-pw2"><Input id="oc-pw2" type="password" autoComplete="new-password" maxLength={128} value={pw2} onChange={(e) => setPw2(e.target.value)} required /></Field>
          </div>
        </>
      )}
      <div className="flex items-center justify-between">
        <button type="button" onClick={onBack} className="text-[13px] text-link hover:underline">Use my current password instead</button>
        <div className="flex gap-2">
          {sent && <Button type="button" variant="ghost" onClick={() => void send()} disabled={busy}>Send a new code</Button>}
          <Button type="submit" variant="primary" loading={busy}>{sent ? "Change password" : "Email me a code"}</Button>
        </div>
      </div>
    </form>
  );
}
