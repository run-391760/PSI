"use client";

import { LogIn, ShieldCheck, Unplug } from "lucide-react";
import { NetworkIcon } from "@/components/cx/network-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Callout } from "@/components/ui/feedback";
import type { XLink } from "@/lib/cx/x/connect";
import { X_OPTIONAL_SCOPES, X_REQUIRED_SCOPES, X_SCOPES, xScopeLimits } from "@/lib/cx/x/model";
import { useRun } from "../_admin/ui";
import { xCheckAction, xDisconnectAction } from "./x-actions";

/**
 * "Connect with X": the account authorizes once and access renews itself. X user access tokens last about
 * two hours, so this is what makes replying from a ticket keep working past the morning it was set up.
 */
export function XConnectDialog({ brand, link, oauthReady, notes = [], callback, onClose }: {
  brand: string; link: XLink | null; oauthReady: boolean; notes?: string[]; callback: string; onClose: () => void;
}) {
  const { run, busy, messages } = useRun();
  const start = `/api/cx/x/start?brand=${encodeURIComponent(brand)}`;
  const limits = link ? xScopeLimits(link.scopes) : [];

  return (
    <Dialog open onClose={onClose} size="lg" title="X (Twitter): Connect with X"
      description="Authorize once with the account that posts as the brand. Replies, likes and posts then act as it, and access renews itself.">
      <div className="space-y-4 text-[13px]">
        {messages}

        {!oauthReady && (
          <Callout tone="warning" title="X sign-in isn't set up on the server">
            Add X_CLIENT_ID (and X_CLIENT_SECRET for a confidential client) from the app&apos;s <b>User authentication settings</b> in the X developer
            portal. These are not the API Key and Secret, which read but cannot act for the account.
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
              <div className="truncate font-semibold text-text">{link.account_name || link.username || "X account"}</div>
              <div className="truncate text-[12px] text-text-3">
                {link.username ? `@${link.username}` : link.account_id} · connected {new Date(link.connected_at).toLocaleDateString("en-IN")}
                {link.refreshed_at && ` · access renewed ${new Date(link.refreshed_at).toLocaleString("en-IN")}`}
              </div>
            </div>
            {link.last_error ? <Badge tone="critical">Needs attention</Badge> : <Badge tone="good">Connected</Badge>}
          </div>
        ) : (
          <ol className="list-decimal space-y-1.5 pl-5 text-text-2">
            <li>In the X developer portal, open the app&apos;s <b>User authentication settings</b> and set App permissions to <b>Read and write</b>.</li>
            <li>Set Type of App to <b>Web App, Automated App or Bot</b>, and add this exact Callback URI: <code className="rounded bg-surface-2 px-1 font-mono text-[12px]">{callback}</code></li>
            <li>Click <b>Connect with X</b> below and sign in as the brand&apos;s own account — a personal account would reply as that person.</li>
            <li>Press <b>Authorize app</b>. Replies, likes and posts then act as that account.</li>
          </ol>
        )}

        {link?.last_error && <Callout tone="critical" title="X stopped accepting this connection">{link.last_error}</Callout>}

        {limits.length > 0 && (
          <Callout tone="warning" title="Connected, with one thing it cannot do">
            <ul className="list-disc space-y-0.5 pl-5">{limits.map((l) => <li key={l}>{l}</li>)}</ul>
            <p className="mt-1.5">X withholds these on some apps and plans. If the app gains the permission later, reconnect to pick it up.</p>
          </Callout>
        )}

        <div className="rounded-md border border-border bg-surface-2 p-3 text-[12.5px] text-text-2">
          <div className="font-medium text-text">What the account is asked to allow</div>
          <p className="mt-1 font-mono text-[12px] break-all text-text-3">{X_SCOPES.join(" · ")}</p>
          <p className="mt-1.5">
            <b>{X_REQUIRED_SCOPES.join(", ")}</b> and <b>offline.access</b> are needed: the first three to reply as the account, the last to stay
            connected — without it X issues no refresh token and access stops after about two hours. <b>{X_OPTIONAL_SCOPES.join(" and ")}</b> are asked
            for too, but the connection is kept if X withholds them. X grants permissions when the account authorizes, so a connection made before a
            permission was added does not gain it — connect again after changing the app&apos;s settings.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {oauthReady && (
            <a href={start} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-brand px-3.5 text-[13px] font-medium text-white hover:opacity-90">
              <LogIn className="h-4 w-4" />{link ? "Reconnect with X" : "Connect with X"}
            </a>
          )}
          {link && (
            <>
              <Button variant="ghost" disabled={busy === "check"}
                onClick={() => run("check", () => xCheckAction(brand), (w) => `X accepts this connection: acting as ${w.username ? `@${w.username}` : w.name || w.id}.`)}>
                <ShieldCheck className="h-4 w-4" />Test connection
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

        <p className="text-[12px] text-text-3">
          This is the account the platform acts <em>as</em>. Collecting mentions is separate and reads with the app&apos;s own key
          (X_BEARER_TOKEN, or X_CONSUMER_KEY and X_CONSUMER_SECRET), which needs an X API plan with v2 search — the Free tier has none.
        </p>
      </div>
    </Dialog>
  );
}
