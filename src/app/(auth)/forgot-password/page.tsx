import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Reset password" };

/** Forgot password: a code sent to the account's email, then a new password. */
export default async function ForgotPasswordPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (await currentUser()) redirect("/settings?tab=account");
  const { email } = await searchParams;
  return (
    <>
      <h1 className="text-[22px] font-semibold tracking-tight">Reset your password</h1>
      <p className="mt-1 mb-6 text-[13.5px] text-text-2">We&apos;ll email you a 6-digit code to set a new password.</p>
      <ResetForm initialEmail={typeof email === "string" ? email : ""} />
    </>
  );
}
