import "server-only";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import { passwordHash } from "@/lib/auth";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { sanitizeTabs } from "./catalog";
import { effectiveTabs, type SeoRole } from "./pure";

/**
 * Workspace SEO user hierarchy (server-only). Owner/admins manage users and grant per-tab access.
 *
 * Bootstrap: the owner is OWNER_EMAIL if set, otherwise the earliest-created user. A user with no
 * membership row keeps full access (no lock-outs); only users saved with role "member" are restricted.
 */

/** seo: may open the SEO workspace at all (the default owner, or a user saved in Settings → Users with a role). */
export type SeoAccess = { role: SeoRole | "grandfathered"; manager: boolean; tabs: "all" | string[]; seo: boolean };
export type SeoMemberView = { userId: string; email: string; name: string; role: SeoRole | "grandfathered"; tabs: string[]; manager: boolean; isYou: boolean; createdAt: string };

const ownerEmail = () => process.env.OWNER_EMAIL?.trim().toLowerCase() || null;

/** The default owner's user id (OWNER_EMAIL, else the earliest account). Cached per request. */
const defaultOwnerId = cache(async (): Promise<string | null> => {
  const oe = ownerEmail();
  if (oe) {
    const [u] = await query<{ id: string }>("SELECT id FROM users WHERE lower(email)=$1", [oe]);
    return u?.id ?? null;
  }
  const [u] = await query<{ id: string }>("SELECT id FROM users ORDER BY created_at ASC, id ASC LIMIT 1");
  return u?.id ?? null;
});

const memberRow = cache(async (userId: string) => {
  const [row] = await query<{ role: SeoRole; tabs: string[] }>("SELECT role, tabs FROM seo_members WHERE user_id=$1", [userId]);
  return row ?? null;
});

/** A user's effective access: role, whether they manage users, and the allowed tabs ("all" or a list). */
export async function seoAccess(userId: string): Promise<SeoAccess> {
  const [row, ownerId] = await Promise.all([memberRow(userId), defaultOwnerId()]);
  const isDefaultOwner = ownerId === userId;
  const role: SeoRole | "grandfathered" = row?.role ?? (isDefaultOwner ? "owner" : "grandfathered");
  const manager = role === "owner" || role === "admin";
  const tabs = effectiveTabs(row ? { role: row.role, tabs: row.tabs } : null);
  // Default owner without an explicit row still gets everything.
  // Users without an SEO membership (for example CX agents an admin created) don't get the SEO workspace: only the
  // Super Admin (default owner) and people the Super Admin or an SEO admin added in Settings → Users do.
  return { role, manager: manager || isDefaultOwner, tabs: isDefaultOwner ? "all" : tabs === "all" ? "all" : [...tabs], seo: isDefaultOwner || !!row };
}

export async function isSeoManager(userId: string): Promise<boolean> {
  return (await seoAccess(userId)).manager;
}

/** Throw 403 unless the user manages SEO users. */
export async function requireSeoManager(userId: string): Promise<void> {
  if (!(await isSeoManager(userId))) throw new AppError("Only an owner or admin can manage users.", 403);
}

/** All workspace users with their SEO role and granted tabs (managers only). */
export async function listSeoMembers(viewerId: string): Promise<SeoMemberView[]> {
  const [rows, ownerId] = await Promise.all([
    query<{ id: string; email: string; name: string; role: SeoRole | null; tabs: string[] | null; created_at: string }>(
      `SELECT u.id, u.email, u.name, m.role, m.tabs, u.created_at
       FROM users u LEFT JOIN seo_members m ON m.user_id=u.id ORDER BY u.created_at ASC`,
    ),
    defaultOwnerId(),
  ]);
  return rows.map((r) => {
    const isDefaultOwner = r.id === ownerId;
    const role: SeoRole | "grandfathered" = r.role ?? (isDefaultOwner ? "owner" : "grandfathered");
    const manager = role === "owner" || role === "admin" || isDefaultOwner;
    return { userId: r.id, email: r.email, name: r.name, role, tabs: role === "member" ? (r.tabs ?? []) : [], manager, isYou: r.id === viewerId, createdAt: new Date(r.created_at).toISOString() };
  });
}

const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Create an account and its SEO membership in one step (admin "add user"). */
export async function addSeoUser(actorId: string, input: { email: string; name: string; password: string; role: SeoRole; tabs: string[] }): Promise<string> {
  await requireSeoManager(actorId);
  const email = input.email.trim().toLowerCase();
  if (!emailRe.test(email)) throw new AppError("Enter a valid email address.");
  if (input.password.trim().length < 10) throw new AppError("The temporary password needs at least 10 characters.");
  const role: SeoRole = input.role === "admin" ? "admin" : input.role === "owner" ? "owner" : "member";
  const tabs = role === "member" ? sanitizeTabs(input.tabs) : [];
  const id = randomUUID();
  const [u] = await query<{ id: string }>(
    "INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING RETURNING id",
    [id, email, input.name.trim().slice(0, 80), await passwordHash(input.password)],
  );
  if (!u) throw new AppError("That email is already registered. Edit the existing user instead.", 409);
  await query("INSERT INTO seo_members(user_id,role,tabs,added_by) VALUES($1,$2,$3::jsonb,$4)", [id, role, JSON.stringify(tabs), actorId]);
  return id;
}

/** Change an existing user's role and/or granted tabs. */
export async function updateSeoMember(actorId: string, userId: string, input: { role: SeoRole; tabs: string[] }): Promise<void> {
  await requireSeoManager(actorId);
  const ownerId = await defaultOwnerId();
  if (userId === ownerId && input.role !== "owner") throw new AppError("The workspace owner's access can't be reduced.");
  const role: SeoRole = input.role === "admin" ? "admin" : input.role === "owner" ? "owner" : "member";
  const tabs = role === "member" ? sanitizeTabs(input.tabs) : [];
  await query(
    `INSERT INTO seo_members(user_id,role,tabs,added_by,updated_at) VALUES($1,$2,$3::jsonb,$4,now())
     ON CONFLICT(user_id) DO UPDATE SET role=excluded.role, tabs=excluded.tabs, updated_at=now()`,
    [userId, role, JSON.stringify(tabs), actorId],
  );
}

/** Remove a user's account entirely (managers only; never the owner or yourself). */
export async function removeSeoUser(actorId: string, userId: string): Promise<void> {
  await requireSeoManager(actorId);
  const ownerId = await defaultOwnerId();
  if (userId === ownerId) throw new AppError("The workspace owner can't be removed.");
  if (userId === actorId) throw new AppError("You can't remove your own account.");
  await query("DELETE FROM users WHERE id=$1", [userId]); // cascades to seo_members + sessions
}
