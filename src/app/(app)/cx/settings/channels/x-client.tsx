"use client";

import { LogIn, ShieldCheck, Unplug } from "lucide-react";
import { NetworkIcon } from "@/components/cx/network-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Callout } from "@/components/ui/feedback";
import type { XLink } from "@/lib/cx/x/connect";
import { X_SCOPES, xScopeLimits } from "@/lib/cx/x/model";
import { useRun } from "../_admin/ui";
import { xCheckAction, xDisconnectAction } from "./x-actions";

/**
 * "Connect with X": the account authorizes once and access renews itself. Once it is connected there is
 * nothing to read and three things to do, so the setup notes fold away rather than crowding the state.
 */
export function XConnectDialog({ brand, link, oauthReady, notes = [], callback, onClose }: {
  brand: string; link: XLink | null; oauthReady: boolean; notes?: string[]; callback: string; onClose: () => void;
}) {
  const { run, busy, messages } = useRun();
  const start = `/api/cx/x/start?brand=${encodeURIComponent(brand)}`;
  const limits = link ? xScopeLimits(link.scopes) : [];

  return (
    <Dialog open onClose={onClose} size="lg" title="X (Twitter)"
      description={link ? "Replies, likes and posts act as this account, and access renews itself." : "Authorize once with the account that posts as the brand."}>
      <div className="space-y-3 text-[13px]">
        {messages}

        {!oauthReady && (
          <Callout tone="warning" title="X sign-in isn't set up on the server">
            Add X_CLIENT_ID and X_CLIENT_SECRET from the app&apos;s <b>User authentication settings</b> in the X developer portal — not the API Key
            and Secret, which read but cannot act for the account.
            {notes.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[12.5px]">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          </Callout>
        )}

        {link ? (
          <div className="flex items-center gap-3 rounded-md border border-border p-3">
            {link.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={link.avatar} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full border border-border object-cover" />
            ) : <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-3"><NetworkIcon kind="x" className="h-5 w-5" /></span>}
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-text">{link.username ? `@${link.username}` : link.account_name || "X account"}</div>
              <div className="truncate text-[12px] text-text-3">
                {link.refreshed_at ? `Access renewed ${new Date(link.refreshed_at).toLocaleString("en-IN")}` : `Connected ${new Date(link.connected_at).toLocaleDateString("en-IN")}`}
                {limits.length > 0 && " · image posts unavailable"}
              </div>
            </div>
            {link.last_error ? <Badge tone="critical">Needs attention</Badge> : <Badge tone="good">Connected</Badge>}
          </div>
        ) : (
          <p className="text-text-2">
            Sign in to x.com as the brand&apos;s own account first — a personal account would reply as that person — then press Connect with X and
            Authorize app.
          </p>
        )}

        {link?.last_error && <Callout tone="critical" title="X stopped accepting this connection">{link.last_error}</Callout>}

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {oauthReady && (
            <a href={start} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-brand px-3.5 text-[13px] font-medium text-white hover:opacity-90">
              <LogIn className="h-4 w-4" />{link ? "Reconnect" : "Connect with X"}
            </a>
          )}
          {link && (
            <>
              <Button variant="ghost" disabled={busy === "check"}
                onClick={() => run("check", () => xCheckAction(brand), (w) => `X accepts this connection: acting as ${w.username ? `@${w.username}` : w.name || w.id}.`)}>
                <ShieldCheck className="h-4 w-4" />Verify
              </Button>
              <Button variant="ghost" disabled={busy === "off"} onClick={async () => {
                if (!confirm("Disconnect X? Replies, likes and posts as this account stop until it's connected again.")) return;
                const r = await run("off", () => xDisconnectAction(brand), () => "Disconnected.");
                if (r !== null) onClose();
              }}><Unplug className="h-4 w-4" />Disconnect</Button>
            </>
          )}
          <Button variant="ghost" className="ml-auto" onClick={onClose}>Close</Button>
        </div>

        <details className="group rounded-md border border-border bg-surface-2 px-3 py-2 text-[12.5px] text-text-2">
          <summary className="cursor-pointer list-none font-medium text-text marker:content-none">Setup details</summary>
          <div className="mt-2 space-y-2">
            {limits.length > 0 && <ul className="list-disc space-y-0.5 pl-5">{limits.map((l) => <li key={l}>{l}</li>)}</ul>}
            <p>
              In the X developer portal, the app&apos;s <b>User authentication settings</b> need Type of App set to a confidential client (Web App,
              Automated App or Bot) and this exact Callback URI:{" "}
              <code className="rounded bg-surface-3 px-1 font-mono text-[12px] break-all">{callback}</code>
            </p>
            <p className="font-mono text-[12px] break-all text-text-3">{X_SCOPES.join(" · ")}</p>
            <p>
              X grants permissions when the account authorizes, so a connection made before a permission was added does not gain it — reconnect after
              changing the app&apos;s settings. <b>offline.access</b> is what keeps it alive: without it access stops after about two hours.
            </p>
            <p>
              This is the account the platform acts <em>as</em>. Collecting mentions is separate and reads with the app&apos;s own key
              (X_BEARER_TOKEN, or X_CONSUMER_KEY and X_CONSUMER_SECRET), which needs an X API plan with v2 search.
            </p>
          </div>
        </details>
      </div>
    </Dialog>
  );
}
