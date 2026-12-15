import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { AppError } from "@/lib/domain";
import { brandUser } from "@/lib/cx/inbox/guard";
import type { CxBrand } from "@/lib/cx/context";
import { assertIpAllowed } from "./ip";
import type { Permission } from "./pure/permissions";
import { requirePermission } from "./roles";

/**
 * Server-action wrapper for the WP-K3 settings pages: brand access (write), role permission, the brand's
 * IP allowlist, then revalidation of the given paths.
 */
export async function settingsAction<T>(
  brand: string,
  perm: Permission | null,
  paths: string[],
  fn: (user: { id: string; name: string; email: string }, project: CxBrand) => Promise<T>,
  opts: { anyRole?: boolean } = {},
): Promise<ActionResult<T>> {
  try {
    const { user, project } = await brandUser(brand);
    // Settings changes: this brand's Super Admin (owner) and Admins only (listening topics opt out).
    if (!opts.anyRole && project.role !== "owner" && project.role !== "admin") throw new AppError("Only the Super Admin or an Admin can change settings.", 403);
    if (perm) await requirePermission(brand, user.id, perm, "change these settings");
    await assertIpAllowed(brand, user.id);
    const data = await fn(user, project);
    for (const p of paths) revalidatePath(p);
    return { ok: true, data };
  } catch (e) {
    return actionError(e);
  }
}
