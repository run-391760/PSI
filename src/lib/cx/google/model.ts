/** Pure helpers for the brand's Google connections (YouTube channel, Business Profile reviews). */
type Obj = Record<string, any>;

export type GooglePurpose = "youtube" | "gbp";
export const GOOGLE_PURPOSES: Record<GooglePurpose, { label: string; scope: string; why: string }> = {
  youtube: {
    label: "YouTube",
    scope: "https://www.googleapis.com/auth/youtube.force-ssl",
    why: "Like videos, reply to comments and upload videos as the brand's channel, and read its YouTube Analytics.",
  },
  gbp: {
    label: "Google Business Profile",
    scope: "https://www.googleapis.com/auth/business.manage",
    why: "Bring the locations' Google reviews into Tickets and reply to them as the business.",
  },
};
export const isPurpose = (v: unknown): v is GooglePurpose => v === "youtube" || v === "gbp";
/** YouTube also asks for read-only YouTube Analytics (daily views, watch time, subscribers on the dashboard). */
export const scopesFor = (p: GooglePurpose) => ["openid", "email", GOOGLE_PURPOSES[p].scope, ...(p === "youtube" ? ["https://www.googleapis.com/auth/yt-analytics.readonly"] : [])];

/** OAuth state provider value: `google-brand:<purpose>:<projectId>`. */
export const stateProvider = (p: GooglePurpose, projectId: string) => `google-brand:${p}:${projectId}`;
export function parseStateProvider(v: string | null | undefined): { purpose: GooglePurpose; projectId: string } | null {
  const m = /^google-brand:(youtube|gbp):(.+)$/.exec(v ?? "");
  return m ? { purpose: m[1] as GooglePurpose, projectId: m[2] } : null;
}

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
export const starsOf = (v: unknown) => STARS[String(v)] ?? 0;
export const starLine = (n: number) => (n ? `${"★".repeat(n)}${"☆".repeat(5 - n)} ${n}/5` : "");

/** Google adds "(Translated by Google) …\n\n(Original)\n…" to reviews in another language: keep both, original first. */
export function reviewText(comment: unknown): string {
  const c = String(comment ?? "").trim();
  const m = /^\(Translated by Google\)\s*([\s\S]*?)\s*\(Original\)\s*([\s\S]*)$/.exec(c);
  return m ? `${m[2].trim()}\n\n(Translated by Google) ${m[1].trim()}` : c;
}

/** A review needs a ticket unless the business already answered it after its last edit. */
export function needsTicket(r: Obj): boolean {
  const reply = r?.reviewReply?.updateTime ? Date.parse(r.reviewReply.updateTime) : 0;
  const at = Date.parse(r?.updateTime ?? r?.createTime ?? "") || 0;
  return !reply || reply < at;
}

export type ReviewItem = {
  platform: "gbp"; accountId: string; senderId: string; senderName: string; messageId: string; text: string; timestamp: string;
  attachments: { type: string; url?: string }[]; thread: { key: string; label: string; link: string | null };
};
/** A Business Profile review (v4 accounts.locations.reviews) as an inbox item; one thread per review. */
export function mapReview(location: string, r: Obj, link: string | null = null): ReviewItem | null {
  const name = String(r?.name ?? "");
  if (!name) return null;
  const stars = starsOf(r.starRating);
  const who = r.reviewer?.isAnonymous ? "A Google user" : String(r.reviewer?.displayName ?? "").trim() || "A Google user";
  const body = reviewText(r.comment) || "(Rating only, no written review.)";
  const at = String(r.updateTime ?? r.createTime ?? new Date().toISOString());
  return {
    platform: "gbp", accountId: location, senderId: `gbp:${who}`, senderName: who, messageId: `${name}@${at}`,
    // The review first (it becomes the ticket subject), then its stars.
    text: [body, starLine(stars)].filter(Boolean).join("\n"), timestamp: at, attachments: [],
    thread: { key: `gbr|${name}`, label: stars ? `Google review (${stars}★)` : "Google review", link },
  };
}
export const parseReviewThread = (key: string | null | undefined) => (/^gbr\|(accounts\/[^|]+\/reviews\/[^|]+)$/.exec(key ?? "")?.[1] ?? null);

export type GbpLocation = { path: string; title: string; address: string; mapsUri: string | null };
/** Locations of one account (Business Information API) with the v4 path reviews need: accounts/A/locations/L. */
export function mapLocations(account: string, res: Obj): GbpLocation[] {
  return ((res?.locations ?? []) as Obj[]).flatMap((l) => {
    const id = /locations\/([^/]+)$/.exec(String(l.name ?? ""))?.[1];
    if (!id) return [];
    const a = (l.storefrontAddress ?? {}) as Obj;
    const address = [...((a.addressLines ?? []) as string[]), a.locality, a.administrativeArea].filter(Boolean).join(", ");
    return [{ path: `${account}/locations/${id}`, title: String(l.title ?? "Location"), address, mapsUri: l.metadata?.mapsUri ? String(l.metadata.mapsUri) : null }];
  });
}

/** Google's refusals in plain words (API not approved / not enabled, missing permission). */
export function googleProblem(status: number, j: Obj): string {
  const msg = String(j?.error?.message ?? `HTTP ${status}`);
  if (status === 429 || /quota|rate limit/i.test(msg)) return `Google refused the request (${msg}). For Business Profile this usually means the Cloud project's API access hasn't been approved yet (its quota is 0 until it is).`;
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) return `The API isn't enabled in the Google Cloud project: ${msg}`;
  if (status === 401) return "Google no longer accepts this connection. Connect with Google again.";
  if (status === 403) return `Google denied access: ${msg}`;
  return `Google API error (${status}): ${msg}`;
}
