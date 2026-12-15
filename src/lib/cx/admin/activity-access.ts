import { requirePageUser, requireUser } from "@/lib/auth";
import { cxContext, findCxBrand } from "@/lib/cx/context";
import { AppError } from "@/lib/domain";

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

/** Tool activity is for the brand's Super Admin (owner) and Admins. */
export async function activityPage(sp: SP) {
  const user = await requirePageUser();
  const { brand, switcher } = await cxContext(user.id, sp);
  return { user, brand, switcher, allowed: !!brand && (brand.role === "owner" || brand.role === "admin") };
}
export async function activityApi(brandId: string) {
  const user = await requireUser();
  const brand = await findCxBrand(user.id, brandId);
  if (!brand || (brand.role !== "owner" && brand.role !== "admin")) throw new AppError("Only the Super Admin or an Admin can see tool activity.", 403);
  return { user, brand };
}
