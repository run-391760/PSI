"use client";

import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { saveLinkedInNameAction } from "@/app/(app)/cx/linkedin-names/actions";

export function SaveName({ input }: { input: { name: string; link: string; url: string; ns: string } }) {
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void saveLinkedInNameAction(input).then((r) => {
      if (!r.ok) return setState({ ok: false, text: r.error });
      setState({ ok: true, text: `${r.data.name} saved${r.data.profile ? " with their profile link" : ""}. Every ticket from them now shows the name.` });
      if (window.opener) setTimeout(() => window.close(), 1800);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="mx-auto max-w-md p-6 text-[14px]">
      {!state ? <p className="flex items-center gap-2 text-text-2"><Loader2 className="h-4 w-4 animate-spin" />Saving {input.name || "the name"}…</p>
        : <p className={state.ok ? "flex items-start gap-2 text-good-ink" : "flex items-start gap-2 text-critical-ink"}>{state.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}{state.text}</p>}
      {state?.ok && <p className="mt-2 text-[12.5px] text-text-3">This window closes by itself.</p>}
    </div>
  );
}
