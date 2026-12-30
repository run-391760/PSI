"use client";

import { ExternalLink, LogIn, RefreshCw, Unplug } from "lucide-react";
import { useEffect, useState } from "react";
import { NetworkIcon } from "@/components/cx/network-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Callout } from "@/components/ui/feedback";
import type { GoogleLink } from "@/lib/cx/google/connect";
import { GOOGLE_PURPOSES, type GbpLocation, type GooglePurpose } from "@/lib/cx/google/model";
import { useRun } from "../_admin/ui";
import { gbpAddLocationsAction, gbpLocationsAction, gbpSyncAction, googleDisconnectAction } from "./google-actions";

type Loc = GbpLocation & { account: string; added: boolean };

/**
 * "Connect with Google" for the brand's YouTube channel or Business Profile: sign in once with the Google account
 * that owns the channel / manages the locations; access then renews itself. For Business Profile, pick which
 * locations' reviews come into Tickets.
 */
export function GoogleConnectDialog({ brand, purpose, link, oauthReady, notes = [], onClose }: { brand: string; purpose: GooglePurpose; link: GoogleLink | null; oauthReady: boolean; notes?: string[]; onClose: () => void }) {
  const info = GOOGLE_PURPOSES[purpose];
  const { run, busy, messages } = useRun();
  const [locs, setLocs] = useState<Loc[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const start = `/api/cx/google/start?brand=${encodeURIComponent(brand)}&purpose=${purpose}`;

  async function loadLocations() {
    const d = await run("locs", () => gbpLocationsAction(brand));
    if (d) setLocs(d);
  }
  useEffect(() => {
    if (purpose === "gbp" && link) void loadLocations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [purpose, !!link]);

  const toggle = (p: string) => setPicked((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });

  return (
    <Dialog open onClose={onClose} size="lg" title={`${info.label}: Connect with Google`} description={info.why}>
      <div className="space-y-4 text-[13px]">
        {messages}
        {!oauthReady && (
          <Callout tone="warning" title="Google sign-in isn't set up on the server">
            Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (the same OAuth client as Search Console), then come back.
            {notes.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[12.5px]">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          </Callout>
        )}

        {link ? (
          <div className="flex items-center gap-3 rounded-md border border-border p-3">
            {link.avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={link.avatar} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full border border-border object-cover" />
            ) : <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-3"><NetworkIcon kind={purpose} className="h-5 w-5" /></span>}
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-text">{link.account_name || link.email}</div>
              <div className="truncate text-[12px] text-text-3">Signed in as {link.email || "a Google account"} · since {new Date(link.connected_at).toLocaleDateString("en-IN")}</div>
            </div>
            {link.last_error ? <Badge tone="critical">Needs attention</Badge> : <Badge tone="good">Connected</Badge>}
          </div>
        ) : (
          <ol className="list-decimal space-y-1.5 pl-5 text-text-2">
            {purpose === "youtube" ? (
              <>
                <li>Click <b>Connect with Google</b> and sign in with the Google account that owns or manages the brand&apos;s channel.</li>
                <li>If Google asks which channel or brand account to use, pick the brand&apos;s channel (for example Parul University).</li>
                <li>Allow the YouTube permission. Likes, replies and uploads then act as that channel.</li>
              </>
            ) : (
              <>
                <li>Click <b>Connect with Google</b> and sign in with a Google account that is an owner or manager of the business locations.</li>
                <li>Allow &ldquo;See, edit, create and delete your Google business listings&rdquo;.</li>
                <li>Pick the locations (for example Parul University and Parul University Goa). Their reviews arrive in Tickets and your replies post to Google as the business.</li>
              </>
            )}
          </ol>
        )}
        {link?.last_error && <Callout tone="critical">{link.last_error}</Callout>}

        {purpose === "gbp" && link && (
          <section className="rounded-md border border-border">
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <h3 className="font-semibold text-text">Locations</h3>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => loadLocations()} disabled={busy === "locs"}><RefreshCw className="h-3.5 w-3.5" />Reload</Button>
                <Button size="sm" variant="ghost" onClick={() => run("sync", () => gbpSyncAction(brand), (n) => `Reviews checked: ${n} new or edited.`)} disabled={busy === "sync"}>Check reviews now</Button>
              </div>
            </div>
            {busy === "locs" && !locs ? <p className="p-3 text-text-3">Loading the locations from Google…</p>
              : locs && !locs.length ? <p className="p-3 text-text-3">This Google account manages no Business Profile locations. Connect with an account that does.</p>
              : (
                <ul className="max-h-72 divide-y divide-border overflow-y-auto">
                  {(locs ?? []).map((l) => (
                    <li key={l.path}>
                      <label className="flex cursor-pointer items-start gap-3 px-3 py-2 hover:bg-surface-2">
                        <input type="checkbox" className="mt-1" disabled={l.added} checked={l.added || picked.has(l.path)} onChange={() => toggle(l.path)} />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium text-text">{l.title}</span>
                          <span className="block truncate text-[12px] text-text-3">{l.address || l.account}</span>
                        </span>
                        {l.added && <Badge tone="good">Added</Badge>}
                        {l.mapsUri && <a href={l.mapsUri} target="_blank" rel="noopener noreferrer" className="text-text-3 hover:text-link" title="Open on Google Maps"><ExternalLink className="h-3.5 w-3.5" /></a>}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            {!!picked.size && (
              <div className="border-t border-border p-3">
                <Button variant="primary" disabled={busy === "add"} onClick={async () => {
                  const n = await run("add", () => gbpAddLocationsAction(brand, [...picked]), (k) => `${k} location${k === 1 ? "" : "s"} added. Their reviews from the last 90 days are coming into Tickets.`);
                  if (n != null) { setPicked(new Set()); void loadLocations(); }
                }}>Add {picked.size} location{picked.size === 1 ? "" : "s"}</Button>
              </div>
            )}
          </section>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {oauthReady && (
            <a href={start} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-brand px-3.5 text-[13px] font-medium text-white hover:opacity-90">
              <LogIn className="h-4 w-4" />{link ? "Reconnect with Google" : "Connect with Google"}
            </a>
          )}
          {link && (
            <Button variant="ghost" disabled={busy === "off"} onClick={async () => {
              if (!confirm(`Disconnect ${info.label}? ${purpose === "gbp" ? "Reviews stop arriving and replies can't be posted until it's connected again." : "Likes, replies and uploads stop until it's connected again."}`)) return;
              const r = await run("off", () => googleDisconnectAction(brand, purpose), () => "Disconnected.");
              if (r !== null) onClose();
            }}><Unplug className="h-4 w-4" />Disconnect</Button>
          )}
          <Button variant="ghost" className="ml-auto" onClick={onClose}>Close</Button>
        </div>
        {purpose === "gbp" && !link && (
          <p className="text-[12px] text-text-3">Google must first approve Business Profile API access for the server&apos;s Google Cloud project; until then Google refuses the requests and this shows its reason.</p>
        )}
      </div>
    </Dialog>
  );
}
