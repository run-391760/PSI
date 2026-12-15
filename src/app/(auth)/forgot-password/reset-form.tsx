"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/input";
import { resetPasswordAction, sendResetCodeAction } from "./actions";

export function ResetForm({ initialEmail }: { initialEmail: string }) {
  const [step, setStep] = useState<"email" | "code" | "done">("email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function send() {
    setBusy(true); setError(null); setNote(null);
    const r = await sendResetCodeAction(email);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setStep("code");
    setNote(`If ${email.trim()} has a Nerve Signal account, a code is on its way. Check spam too. It expires in 10 minutes.`);
  }
  async function reset() {
    if (password !== confirm) return setError("The two passwords don't match.");
    setBusy(true); setError(null);
    const r = await resetPasswordAction(email, code, password);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setStep("done");
  }

  if (step === "done")
    return (
      <div className="space-y-4">
        <Callout tone="good" title="Password changed">You can sign in with your new password. Every other device was signed out.</Callout>
        <Link href={`/login`} className="block w-full rounded-md bg-brand py-2.5 text-center text-[14px] font-medium text-white">Sign in</Link>
      </div>
    );
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void (step === "email" ? send() : reset()); }}>
      {error && <Callout tone="critical">{error}</Callout>}
      {note && <Callout tone="info">{note}</Callout>}
      <Field label="Work email" htmlFor="email">
        <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={step === "code"} />
      </Field>
      {step === "code" && (
        <>
          <Field label="6-digit code" htmlFor="code">
            <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="font-mono tracking-[0.4em]" />
          </Field>
          <Field label="New password" htmlFor="pw" hint="At least 10 characters.">
            <Input id="pw" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field label="Confirm new password" htmlFor="pw2">
            <Input id="pw2" type="password" autoComplete="new-password" minLength={10} required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
        </>
      )}
      <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>{step === "email" ? "Email me a code" : "Set new password"}</Button>
      <p className="flex justify-between text-[13px] text-text-2">
        <Link href="/login" className="text-link hover:underline">Back to sign in</Link>
        {step === "code" && <button type="button" className="text-link hover:underline" onClick={() => void send()} disabled={busy}>Send a new code</button>}
      </p>
    </form>
  );
}
