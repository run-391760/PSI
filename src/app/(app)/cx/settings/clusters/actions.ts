"use server";

import { settingsAction } from "@/lib/cx/admin/settings-guard";
import { requirePermission } from "@/lib/cx/admin/roles";
import type { ClusterInput } from "@/lib/cx/admin/pure/settings";
import { deleteGroup, saveGroup, setGroupColor } from "@/lib/cx/ops/groups";

/** Clusters (profile groups with topics). Admins and supervisors (Settings: channels permission) manage them. */
const PATHS = ["/cx/settings/clusters", "/cx/inbox", "/cx/messages"];

// Clusters are created and edited by the whole team (agents included); viewers can't (brand write access).
const any = { anyRole: true };
/**
 * A cluster shapes every other person's filters, so editing one is its own right (AG-002). Every role that could do
 * it before still can; an admin can now untick it per person under Settings → Users → Change role & access.
 */
const clusterAction = <T,>(brand: string, fn: (u: { id: string; name: string; email: string }) => Promise<T>) =>
  settingsAction(brand, null, PATHS, async (u) => {
    await requirePermission(brand, u.id, "clusters_manage", "change clusters");
    return fn(u);
  }, any);
export const saveClusterAction = async (brand: string, input: ClusterInput & { id?: string }) => clusterAction(brand, (u) => saveGroup(brand, u.id, input));
export const deleteClusterAction = async (brand: string, id: string) => clusterAction(brand, async () => { await deleteGroup(brand, id); return null; });
export const clusterColorAction = async (brand: string, id: string, color: string) => clusterAction(brand, async () => { await setGroupColor(brand, id, color); return null; });
