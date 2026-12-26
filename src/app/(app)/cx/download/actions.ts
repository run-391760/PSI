"use server";

import { runOps } from "@/lib/cx/ops/run";
import { can, requirePermission } from "@/lib/cx/admin/roles";
import { deleteColumnSet, listRuns, saveColumnSet } from "@/lib/cx/download/store";

const P = ["/cx/download"];

export const saveColumnSetAction = async (brand: string, input: { id?: string | null; name: string; template: string; columns: { key: string; header?: string }[] }) =>
  runOps(brand, async (u) => {
    await requirePermission(brand, u.id, "export", "save a column set");
    return saveColumnSet(brand, u.id, input);
  }, { paths: P });

export const deleteColumnSetAction = async (brand: string, id: string) =>
  runOps(brand, async (u) => {
    await requirePermission(brand, u.id, "export", "delete a column set");
    await deleteColumnSet(brand, id);
  }, { paths: P });

/** The history, refreshed after a download without reloading the page. */
export const downloadHistoryAction = async (brand: string) =>
  runOps(brand, async (u) => {
    await requirePermission(brand, u.id, "export", "see the download history");
    const everyone = await can(brand, u.id, "export_all").catch(() => false);
    return listRuns(brand, { userId: everyone ? null : u.id, limit: 40 });
  }, { write: false });
