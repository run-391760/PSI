/**
 * LinkedIn API version (the `LinkedIn-Version: YYYYMM` header every Community Management call must send).
 * LinkedIn publishes a version each month and retires old ones, answering "Requested version 20250901 is not
 * active" — a hard-coded version therefore breaks every LinkedIn call some months after release.
 *
 * - Default: two months before the current month (recent enough to be active, old enough to exist).
 * - LINKEDIN_API_VERSION overrides the default.
 * - When LinkedIn rejects a version, `nextLinkedInVersion` walks back month by month; the first version
 *   LinkedIn accepts is remembered for the process (`rememberLinkedInVersion`), so later calls use it directly.
 */

let accepted: string | null = null;

/** YYYYMM for `monthsBack` months before `now` (UTC). */
export function linkedInVersionFor(now: Date, monthsBack: number) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1));
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The version to send: the one LinkedIn last accepted, else LINKEDIN_API_VERSION, else two months back. */
export function linkedInVersion(now = new Date()) {
  return accepted ?? (process.env.LINKEDIN_API_VERSION?.trim() || linkedInVersionFor(now, 2));
}

/** LinkedIn's answer for a version it does not serve (inactive, retired or not released yet). */
export function isLinkedInVersionError(status: number, message: string) {
  return status === 426 || /version\b[^.]*\b(not active|inactive|does not exist|nonexistent|not supported|unsupported|sunset)/i.test(message) || /NONEXISTENT_VERSION|VERSION_MISSING/i.test(message);
}

/**
 * Versions to try after `rejected` failed: the most recent months first (1 to 12 months back), skipping the
 * rejected one. Pure; fixture-tested.
 */
export function linkedInVersionCandidates(rejected: string, now = new Date()) {
  const out: string[] = [];
  for (let back = 1; back <= 12; back++) {
    const v = linkedInVersionFor(now, back);
    if (v !== rejected && !out.includes(v)) out.push(v);
  }
  return out;
}

export function rememberLinkedInVersion(v: string) {
  accepted = v;
}

/** Test hook: forget the negotiated version. */
export function resetLinkedInVersion() {
  accepted = null;
}
