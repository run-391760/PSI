import { requirePageUser, requireUser } from "@/lib/auth";
import { cxContext, findCxBrand } from "@/lib/cx/context";
import { AppError } from "@/lib/domain";
import { type Oversight, oversightOf } from "./oversight";

type SP = Record<string, string | string[] | undefined>;
const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/** Period of the activity view (IST days): ?from&to, or ?days (default 7). Pure apart from the clock. */
export function activityRange(sp: SP, now = new Date()) {
  const from = day(sp.from), to = day(sp.to);
  if (from && to) return from <= to ? { from, to, days: null } : { from: to, to: from, days: null };
  const days = [1, 7, 30, 90].includes(Number(sp.days)) ? Number(sp.days) : 7;
  return { from: ist(new Date(now.getTime() - (days - 1) * 86_400_000)), to: ist(now), days };
}

/**
 * Who may see tool activity, and whose.
 *
 * The brand's Super Admin and Admins see everyone. Anyone who leads a user group (Settings → Users → User groups →
 * Leads) sees their own team and themselves — a grievance admin monitoring a grievance team — and nobody else in the
 * brand. The answer comes from `oversightOf`, the same function the statistics strip and the exports use, so the
 * three cannot drift apart.
 */
function activityScope(role: string | null | undefined, o: Oversight) {
  // Unchanged for everyone who had this page before: only the Super Admin and Admins see the whole brand. A lead is
  // scoped to `o.ids` (themselves plus their groups' members) even when their role sees the whole brand elsewhere,
  // so leading a group never turns into brand-wide activity.
  const whole = role === "owner" || role === "admin";
  return { allowed: whole || o.groups.length > 0, whole, people: whole ? null : o.ids, oversight: o };
}

/** Tool activity for a page: the Super Admin and Admins brand-wide, a group lead over their own team. */
export async function activityPage(sp: SP) {
  const user = await requirePageUser();
  const { brand, switcher } = await cxContext(user.id, sp);
  if (!brand) return { user, brand, switcher, allowed: false, whole: false, people: [] as string[], oversight: { all: false, ids: [], groups: [] } as Oversight };
  const o = await oversightOf(brand.id, user.id, brand.role);
  return { user, brand, switcher, ...activityScope(brand.role, o) };
}

/** The same gate for the CSV export, so the scope cannot be widened by asking the API directly. */
export async function activityApi(brandId: string) {
  const user = await requireUser();
  const brand = await findCxBrand(user.id, brandId);
  if (!brand) throw new AppError("Only the Super Admin, an Admin or a user group's lead can see tool activity.", 403);
  const scope = activityScope(brand.role, await oversightOf(brand.id, user.id, brand.role));
  if (!scope.allowed) throw new AppError("Only the Super Admin, an Admin or a user group's lead can see tool activity.", 403);
  return { user, brand, ...scope };
}
