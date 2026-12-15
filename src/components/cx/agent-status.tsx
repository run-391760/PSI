"use client";

import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type Opt = { id: string; name: string; available: boolean };
type Status = { brand: string; status: string; statusId: string | null; name: string; presence: "auto" | "manual"; options: Opt[] };
const IDLE_MS = 10 * 60_000;
const dot = (status: string) => (status === "available" ? "bg-good" : status === "break" ? "bg-warning" : "bg-text-3");

/**
 * Tells the server, once a minute while a tab is open, whether the agent is active (moved, typed or scrolled in
 * the last 10 minutes, tab visible). With automatic presence that makes them Available, or Offline when idle.
 */
export function PresenceHeartbeat() {
  useEffect(() => {
    let last = Date.now();
    const touch = () => { last = Date.now(); };
    const events = ["pointermove", "keydown", "scroll", "pointerdown", "focus"] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    const beat = () => {
      const active = document.visibilityState === "visible" && Date.now() - last < IDLE_MS;
      void fetch("/api/cx/presence", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ active }), keepalive: true }).catch(() => {});
    };
    beat();
    const t = window.setInterval(beat, 60_000);
    const vis = () => { if (document.visibilityState === "visible") { touch(); beat(); } };
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
      for (const e of events) window.removeEventListener(e, touch);
    };
  }, []);
  return null;
}

/** "Status" in the profile menu: automatic presence or a status the agent picks, for the current brand. */
export function AgentStatusSection({ brand }: { brand: string | null }) {
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/cx/presence${brand ? `?brand=${encodeURIComponent(brand)}` : ""}`).then((r) => r.json()).then((j) => { if (live && !j.error) setS(j as Status); }).catch(() => {});
    return () => { live = false; };
  }, [brand]);
  const pick = async (choice: string) => {
    if (!s || busy) return;
    setBusy(true); setError(null);
    const r = await fetch("/api/cx/presence", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ brand: s.brand, choice }) }).then((x) => x.json()).catch(() => ({ error: "Couldn't change the status." }));
    setBusy(false);
    if (r.error) setError(r.error);
    else setS(r as Status);
  };
  if (!s) return <div className="px-3 py-2 text-[12px] text-text-3">Loading status…</div>;
  const current = s.presence === "auto" ? "auto" : s.statusId ?? s.status;
  const row = (id: string, label: string, hint?: string, status?: string) => (
    <button key={id} type="button" role="menuitemradio" aria-checked={current === id} disabled={busy} onClick={() => void pick(id)}
      className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-[13px] text-text hover:bg-surface-2 disabled:opacity-60">
      <span className={cn("h-2 w-2 shrink-0 rounded-full", status ? dot(status) : "bg-link")} />
      <span className="min-w-0 flex-1"><span className="block">{label}</span>{hint && <span className="block text-[11.5px] text-text-3">{hint}</span>}</span>
      {current === id && <Check className="h-3.5 w-3.5 text-link" />}
    </button>
  );
  return (
    <div className="border-b border-border pb-1.5 mb-1" role="group" aria-label="Your status">
      <div className="flex items-center gap-2 px-3 pt-1 pb-1.5 text-[11.5px] font-semibold tracking-[0.08em] text-text-3 uppercase">
        Status <span className={cn("ml-auto h-2 w-2 rounded-full", dot(s.status))} /> <span className="normal-case tracking-normal text-text-2">{s.name}{s.presence === "auto" ? " · auto" : ""}</span>
      </div>
      {row("auto", "Automatic", "Available while you're using Nerve Signal, Offline when you're away")}
      {s.options.map((o) => row(o.id, o.name, undefined, o.id === "available" ? "available" : o.id === "offline" ? "offline" : o.available ? "available" : "break"))}
      {error && <p className="px-3 py-1 text-[12px] text-critical-ink">{error}</p>}
    </div>
  );
}
