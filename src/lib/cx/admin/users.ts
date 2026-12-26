import { createHash, randomBytes, randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { inviteMember, listMembers, listTeams, removeMember, saveTeam, updateMember, type Role } from "@/lib/cx/insights/team";
import { audit } from "./audit";
import { sendAdminEmail } from "./mailer";
import { cleanUserGroup, type UserGroupInput } from "./pure/settings";
import { parseCsv } from "./pure/fields";
import { cleanActions, parseUserImport } from "./pure/permissions";
import { listRoles } from "./roles";
import { iso } from "./util";
import { cleanItems, cleanTabs } from "./tab-access";
import { CX_ALL_PAGES } from "@/components/shell/cx-nav";
const PAGE_HREFS = [...new Set(CX_ALL_PAGES.map((p) => p.href))];

/**
 * Settings → Users (WP-K3): brand members, pending email invites (for people without an account yet),
 * adding users who already work on another of your brands, CSV upload, and user groups.
 * Routing uses user groups through:
 *   const ids = await userIdsForUserGroup(projectId, groupId)   // member user ids, [] when unknown
 */
export type UserRow = {
  id: string;
  userId: string | null;
  inviteId: string | null;
  name: string;
  email: string;
  role: Role | "owner";
  customRole: string | null;
  customRoleId: string | null;
  team: string | null;
  verified: boolean;
  createdBy: string | null;
  createdAt: string;
  owner: boolean;
  expiresAt: string | null;
  /** CX tabs this member may open; null = every tab. */
  tabs?: string[] | null;
  /** Left-menu pages this member may open; null = every page of their tabs. */
  items?: string[] | null;
  /** Features this member may use; null = their role's features. */
  actions?: string[] | null;
};

const ROLE_SET = new Set(["admin", "supervisor", "agent", "viewer"]);
/** An explicit tab list must name at least one known tab (unticking every tab is not "all tabs"). */
function checkTabs(tabs: string[] | null | undefined) {
  if (Array.isArray(tabs) && !tabs.some((t) => ["monitor", "analytics", "publish", "dashboard"].includes(t))) throw new AppError("Pick at least one tab the user may open.");
}
/** A member's own feature list to store: null (follow the role) for admins or when none was chosen. */
function ownActions(role: string, actions: string[] | null | undefined) {
  return role === "admin" ? null : cleanActions(actions);
}
const tokenHash = (t: string) => createHash("sha256").update(t).digest("hex");

export async function listUsers(projectId: string): Promise<UserRow[]> {
  const [members, roles, creators, invites] = await Promise.all([
    listMembers(projectId),
    query<{ user_id: string; role_id: string; name: string }>("SELECT mr.user_id, mr.role_id, r.name FROM cx_admin_member_roles mr JOIN cx_admin_roles r ON r.id=mr.role_id WHERE mr.project_id=$1", [projectId]),
    query<{ user_id: string; by: string | null; tabs: string[] | null; items: string[] | null; actions: string[] | null }>("SELECT m.user_id, COALESCE(NULLIF(u.name,''),u.email) AS by, m.tabs, m.items, m.actions FROM cx_members m LEFT JOIN users u ON u.id=m.invited_by WHERE m.project_id=$1", [projectId]),
    query<{ id: string; email: string; role: string; custom_role_id: string | null; created_at: string; expires_at: string; by: string | null }>(
      "SELECT i.id,i.email,i.role,i.custom_role_id,i.created_at,i.expires_at,COALESCE(NULLIF(u.name,''),u.email) AS by FROM cx_settings_invites i LEFT JOIN users u ON u.id=i.invited_by WHERE i.project_id=$1 AND i.accepted_at IS NULL ORDER BY i.created_at",
      [projectId],
    ),
  ]);
  const roleNames = await listRoles(projectId);
  const rows: UserRow[] = members.map((m) => {
    const cr = roles.find((r) => r.user_id === m.user_id);
    return {
      id: m.user_id,
      userId: m.user_id,
      inviteId: null,
      name: m.name || m.email.split("@")[0],
      email: m.email,
      role: m.owner ? "owner" : m.role,
      customRole: cr?.name ?? null,
      customRoleId: cr?.role_id ?? null,
      tabs: m.owner ? null : cleanTabs(creators.find((c) => c.user_id === m.user_id)?.tabs),
      items: m.owner ? null : cleanItems(creators.find((c) => c.user_id === m.user_id)?.items, PAGE_HREFS),
      actions: m.owner || m.role === "admin" ? null : cleanActions(creators.find((c) => c.user_id === m.user_id)?.actions),
      team: m.team_name,
      verified: true,
      createdBy: m.owner ? null : creators.find((c) => c.user_id === m.user_id)?.by ?? null,
      createdAt: iso(m.created_at)!,
      owner: m.owner,
      expiresAt: null,
    };
  });
  for (const i of invites)
    rows.push({
      id: `invite:${i.id}`,
      userId: null,
      inviteId: i.id,
      name: i.email.split("@")[0],
      email: i.email,
      role: (ROLE_SET.has(i.role) ? i.role : "agent") as Role,
      customRole: roleNames.find((r) => r.id === i.custom_role_id)?.name ?? null,
      customRoleId: i.custom_role_id,
      team: null,
      verified: false,
      createdBy: i.by,
      createdAt: iso(i.created_at)!,
      owner: false,
      expiresAt: iso(i.expires_at),
    });
  return rows;
}

async function setCustomRole(projectId: string, userId: string, customRoleId: string | null | undefined) {
  if (customRoleId === undefined) return;
  if (customRoleId) {
    const [r] = await query("SELECT 1 FROM cx_admin_roles WHERE id=$1 AND project_id=$2", [customRoleId, projectId]);
    if (!r) throw new AppError("Role not found.", 404);
    await query("INSERT INTO cx_admin_member_roles(project_id,user_id,role_id) VALUES($1,$2,$3) ON CONFLICT(project_id,user_id) DO UPDATE SET role_id=excluded.role_id", [projectId, userId, customRoleId]);
  } else await query("DELETE FROM cx_admin_member_roles WHERE project_id=$1 AND user_id=$2", [projectId, userId]);
}

/** tabs: CX tabs the user may open (null = all); seo: also give SEO workspace access (SEO managers only). */
export type InviteInput = { email: string; role: Role; customRoleId?: string | null; teamId?: string | null; tabs?: string[] | null; items?: string[] | null; seo?: boolean; actions?: string[] | null };

/**
 * ADD NEW USER: people with an account are added right away; others get a pending invite whose link
 * (valid 14 days) is emailed through the brand's email channel when one is connected and returned to show/copy.
 */
export async function inviteUser(projectId: string, actor: { id: string; name: string }, input: InviteInput, origin: string, brandName: string) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError("Enter a valid email address.");
  if (!ROLE_SET.has(input.role)) throw new AppError("Choose a role.");
  const [u] = await query<{ id: string }>("SELECT id FROM users WHERE lower(email)=$1", [email]);
  if (u) {
    const [owner] = await query("SELECT 1 FROM projects WHERE id=$1 AND owner_id=$2", [projectId, u.id]);
    if (owner) throw new AppError("That person owns this brand already.");
    await inviteMember(projectId, actor.id, email, input.role, input.teamId || null);
    await setCustomRole(projectId, u.id, input.customRoleId ?? null);
    await setAccess(projectId, actor, u.id, input);
    await audit(projectId, actor, "member.add", email, input.role);
    return { added: true as const, link: null, emailed: false, emailError: null as string | null };
  }
  const token = randomBytes(24).toString("base64url");
  await query("DELETE FROM cx_settings_invites WHERE project_id=$1 AND lower(email)=$2 AND accepted_at IS NULL", [projectId, email]);
  checkTabs(input.tabs);
  const canSeo = input.seo ? await canGrantSeo(actor.id) : false;
  await query("INSERT INTO cx_settings_invites(id,project_id,email,role,custom_role_id,team_id,token_hash,invited_by,tabs,seo,items,actions) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11::jsonb,$12::jsonb)", [
    randomUUID(), projectId, email, input.role, input.customRoleId || null, input.teamId || null, tokenHash(token), actor.id, JSON.stringify(cleanTabs(input.tabs)), canSeo, JSON.stringify(cleanItems(input.items, PAGE_HREFS)), JSON.stringify(ownActions(input.role, input.actions)),
  ]);
  const link = `${origin}/cx/settings/users/accept?token=${token}`;
  const mail = await sendAdminEmail(projectId, {
    to: [email],
    subject: `You're invited to ${brandName} on SynapseSEO CX`,
    text: `${actor.name} invited you to work on ${brandName} as ${input.role}.\n\n1. Create an account with this email address (${email}) if you don't have one.\n2. Open this link to join: ${link}\n\nThe link expires in 14 days.`,
  });
  await audit(projectId, actor, "member.invite", email, `${input.role}${mail.ok ? ", emailed" : ""}`);
  return { added: false as const, link, emailed: mail.ok, emailError: mail.ok ? null : mail.error };
}

/** Accept an invite as the signed-in user (the account email must match the invited address). */
export async function acceptInvite(token: string, user: { id: string; email: string }) {
  if (!/^[\w-]{20,64}$/.test(token)) throw new AppError("This invite link is not valid.", 404);
  const [i] = await query<{ id: string; project_id: string; email: string; role: Role; custom_role_id: string | null; team_id: string | null; invited_by: string | null; expires_at: string; accepted_at: string | null; tabs: string[] | null; seo: boolean; items: string[] | null; actions: string[] | null }>(
    "SELECT id,project_id,email,role,custom_role_id,team_id,invited_by,expires_at,accepted_at,tabs,seo,items,actions FROM cx_settings_invites WHERE token_hash=$1",
    [tokenHash(token)],
  );
  if (!i) throw new AppError("This invite link is not valid or was revoked.", 404);
  if (i.accepted_at) return { projectId: i.project_id, already: true };
  if (new Date(i.expires_at).getTime() < Date.now()) throw new AppError("This invite has expired. Ask a brand admin to invite you again.", 410);
  if (i.email.toLowerCase() !== user.email.toLowerCase()) throw new AppError(`This invite is for ${i.email}. Sign in with that address to accept it.`, 403);
  const [team] = i.team_id ? await query<{ id: string }>("SELECT id FROM cx_teams WHERE id=$1 AND project_id=$2", [i.team_id, i.project_id]) : [];
  await query(
    `INSERT INTO cx_members(id,project_id,user_id,role,team_id,invited_by) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role`,
    [randomUUID(), i.project_id, user.id, ROLE_SET.has(i.role) ? i.role : "agent", team?.id ?? null, i.invited_by],
  );
  if (i.custom_role_id) await setCustomRole(i.project_id, user.id, i.custom_role_id).catch(() => {});
  await query("UPDATE cx_members SET tabs=$3::jsonb, items=$4::jsonb, actions=$5::jsonb WHERE project_id=$1 AND user_id=$2", [i.project_id, user.id, JSON.stringify(cleanTabs(i.tabs)), JSON.stringify(cleanItems(i.items, PAGE_HREFS)), JSON.stringify(ownActions(i.role, i.actions))]);
  if (i.seo) await grantSeo(user.id, i.invited_by);
  await query("UPDATE cx_settings_invites SET accepted_at=now(), accepted_by=$2 WHERE id=$1", [i.id, user.id]);
  await audit(i.project_id, { id: user.id, name: user.email }, "member.accept", user.email);
  return { projectId: i.project_id, already: false };
}

export async function revokeInvite(projectId: string, inviteId: string, actor: { id: string; name: string }) {
  const [r] = await query<{ email: string }>("DELETE FROM cx_settings_invites WHERE id=$1 AND project_id=$2 AND accepted_at IS NULL RETURNING email", [inviteId, projectId]);
  if (r) await audit(projectId, actor, "member.invite.revoke", r.email);
}

/** ADD EXISTING USER: people who work on (or own) another brand you own or administer, not yet on this one. */
export async function existingUserCandidates(projectId: string, actorId: string) {
  return query<{ id: string; name: string; email: string; brands: string }>(
    `WITH mine AS (
       SELECT p.id FROM projects p WHERE p.owner_id=$2
       UNION SELECT m.project_id FROM cx_members m WHERE m.user_id=$2 AND m.role='admin'
     ), people AS (
       SELECT m.user_id, m.project_id FROM cx_members m WHERE m.project_id IN (SELECT id FROM mine)
       UNION SELECT p.owner_id, p.id FROM projects p WHERE p.id IN (SELECT id FROM mine)
     )
     SELECT u.id, u.name, u.email, string_agg(DISTINCT pr.name, ', ') AS brands
       FROM people x JOIN users u ON u.id=x.user_id JOIN projects pr ON pr.id=x.project_id
      WHERE x.project_id<>$1 AND u.id<>(SELECT owner_id FROM projects WHERE id=$1)
        AND NOT EXISTS (SELECT 1 FROM cx_members m2 WHERE m2.project_id=$1 AND m2.user_id=u.id)
      GROUP BY u.id, u.name, u.email ORDER BY lower(COALESCE(NULLIF(u.name,''),u.email)) LIMIT 500`,
    [projectId, actorId],
  );
}

export async function addExistingUsers(projectId: string, actor: { id: string; name: string }, userIds: string[], role: Role, customRoleId: string | null) {
  if (!ROLE_SET.has(role)) throw new AppError("Choose a role.");
  const allowed = new Set((await existingUserCandidates(projectId, actor.id)).map((c) => c.id));
  const ids = [...new Set(userIds)].filter((id) => allowed.has(id));
  if (!ids.length) throw new AppError("Pick at least one person.");
  for (const id of ids) {
    await query(
      "INSERT INTO cx_members(id,project_id,user_id,role,invited_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role",
      [randomUUID(), projectId, id, role, actor.id],
    );
    await setCustomRole(projectId, id, customRoleId);
  }
  await audit(projectId, actor, "member.add", `${ids.length} existing user(s)`, role);
  return ids.length;
}

export async function changeUserRole(projectId: string, actor: { id: string; name: string }, userId: string, role: Role, customRoleId: string | null, access?: { tabs?: string[] | null; items?: string[] | null; seo?: boolean; actions?: string[] | null }) {
  if (!ROLE_SET.has(role)) throw new AppError("Choose a role.");
  const [owner] = await query("SELECT 1 FROM projects WHERE id=$1 AND owner_id=$2", [projectId, userId]);
  if (owner) throw new AppError("The brand owner's role can't be changed.");
  const [m] = await query("SELECT 1 FROM cx_members WHERE project_id=$1 AND user_id=$2", [projectId, userId]);
  if (!m) throw new AppError("User not found in this brand.", 404);
  await updateMember(projectId, userId, { role });
  await setCustomRole(projectId, userId, customRoleId);
  if (access) await setAccess(projectId, actor, userId, { ...access, role });
  const tabs = cleanTabs(access?.tabs);
  const own = access && "actions" in access ? ownActions(role, access.actions) : undefined;
  await audit(projectId, actor, "member.role", userId, `${role}${customRoleId ? " + custom role" : ""}${access ? ` · tabs: ${tabs ? tabs.join(", ") : "all"}` : ""}${own === undefined ? "" : own ? ` · own features (${own.length}): ${own.join(", ")}` : " · features from the role"}`);
}

export async function removeUser(projectId: string, actor: { id: string; name: string }, userId: string) {
  const [owner] = await query("SELECT 1 FROM projects WHERE id=$1 AND owner_id=$2", [projectId, userId]);
  if (owner) throw new AppError("The brand owner can't be removed.");
  if (userId === actor.id) throw new AppError("You can't remove yourself.");
  await removeMember(projectId, userId);
  await query("UPDATE cx_admin_api_tokens SET revoked_at=now() WHERE project_id=$1 AND user_id=$2 AND revoked_at IS NULL", [projectId, userId]);
  await query("DELETE FROM cx_admin_member_roles WHERE project_id=$1 AND user_id=$2", [projectId, userId]);
  await query("UPDATE cx_settings_user_groups SET member_ids = member_ids - $2, updated_at=now() WHERE project_id=$1 AND member_ids ? $2", [projectId, userId]);
  await audit(projectId, actor, "member.remove", userId);
}

/** UPLOAD USERS: CSV of email, role, team. Accounts are added; unknown emails get invites. */
export async function uploadUsers(projectId: string, actor: { id: string; name: string }, csv: string, origin: string, brandName: string) {
  const roles = await listRoles(projectId);
  const { rows, errors } = parseUserImport(parseCsv(csv), roles.map((r) => r.name));
  if (!rows.length) throw new AppError(errors[0] ?? "No rows found. Use columns: email, role, team.");
  const teams = await listTeams(projectId);
  let added = 0, invited = 0;
  const skipped: string[] = [];
  for (const r of rows.slice(0, 500)) {
    try {
      let teamId: string | null = null;
      if (r.team) {
        const t = teams.find((x) => x.name.toLowerCase() === r.team!.toLowerCase());
        teamId = t?.id ?? (await saveTeam(projectId, { name: r.team.slice(0, 80), description: "" }));
        if (!t) teams.push({ id: teamId, name: r.team, description: "", members: 0, created_at: new Date().toISOString() });
      }
      const customRoleId = r.customRole ? roles.find((x) => x.name === r.customRole)?.id ?? null : null;
      const res = await inviteUser(projectId, actor, { email: r.email, role: r.role, customRoleId, teamId }, origin, brandName);
      if (res.added) added++;
      else invited++;
    } catch (e) {
      skipped.push(`${r.email}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { added, invited, skipped, errors };
}

// ---------------------------------------------------------------- user groups

export type UserGroup = {
  id: string; name: string; description: string; memberIds: string[]; creator: string | null; createdAt: string;
  /** Members work tickets but are never handed any: not by the queue, not by another person. */
  noQueue: boolean;
  /** Who watches over the group: sees the members' tickets, numbers and activity (see admin/oversight). */
  leadIds: string[];
};

export async function listUserGroups(projectId: string): Promise<UserGroup[]> {
  const rows = await query<{ id: string; name: string; description: string; member_ids: string[]; no_queue: boolean; lead_ids: string[]; creator: string | null; created_at: string }>(
    "SELECT g.id,g.name,g.description,g.member_ids,g.no_queue,g.lead_ids,COALESCE(NULLIF(u.name,''),u.email) AS creator,g.created_at FROM cx_settings_user_groups g LEFT JOIN users u ON u.id=g.created_by WHERE g.project_id=$1 ORDER BY lower(g.name)",
    [projectId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, memberIds: r.member_ids ?? [], noQueue: r.no_queue === true, leadIds: r.lead_ids ?? [], creator: r.creator, createdAt: iso(r.created_at)! }));
}

async function brandUserIds(projectId: string) {
  const rows = await query<{ id: string }>("SELECT owner_id AS id FROM projects WHERE id=$1 UNION SELECT user_id FROM cx_members WHERE project_id=$1", [projectId]);
  return rows.map((r) => r.id);
}

export async function saveUserGroup(projectId: string, actor: { id: string; name: string }, input: UserGroupInput & { id?: string }) {
  const c = cleanUserGroup(input, await brandUserIds(projectId));
  if (!c.ok) throw new AppError(c.error);
  const v = c.value;
  const [dupe] = await query("SELECT 1 FROM cx_settings_user_groups WHERE project_id=$1 AND lower(name)=lower($2) AND id<>$3", [projectId, v.name, input.id ?? ""]);
  if (dupe) throw new AppError("A user group with that name already exists.");
  if (input.id) {
    const r = await query("UPDATE cx_settings_user_groups SET name=$3,description=$4,member_ids=$5::jsonb,no_queue=$6,lead_ids=$7::jsonb,updated_at=now() WHERE id=$1 AND project_id=$2 RETURNING id", [input.id, projectId, v.name, v.description, JSON.stringify(v.memberIds), v.noQueue, JSON.stringify(v.leadIds)]);
    if (!r.length) throw new AppError("User group not found.", 404);
    await audit(projectId, actor, "usergroup.update", v.name, `${v.memberIds.length} members`);
    return input.id;
  }
  const id = randomUUID();
  await query("INSERT INTO cx_settings_user_groups(id,project_id,name,description,member_ids,no_queue,lead_ids,created_by) VALUES($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8)", [id, projectId, v.name, v.description, JSON.stringify(v.memberIds), v.noQueue, JSON.stringify(v.leadIds), actor.id]);
  await audit(projectId, actor, "usergroup.create", v.name, `${v.memberIds.length} members`);
  return id;
}

export async function deleteUserGroup(projectId: string, actor: { id: string; name: string }, id: string) {
  const [r] = await query<{ name: string }>("DELETE FROM cx_settings_user_groups WHERE id=$1 AND project_id=$2 RETURNING name", [id, projectId]);
  if (r) await audit(projectId, actor, "usergroup.delete", r.name);
}

/** Member user ids of a user group (routing); [] when the group doesn't exist in this brand. */
export async function userIdsForUserGroup(projectId: string, groupId: string | null | undefined): Promise<string[]> {
  if (!groupId) return [];
  const [r] = await query<{ member_ids: string[] }>("SELECT member_ids FROM cx_settings_user_groups WHERE id=$1 AND project_id=$2", [groupId, projectId]);
  return r?.member_ids ?? [];
}

export type CreateUserInput = InviteInput & { name: string; password: string };
/**
 * ADD NEW USER with a password the administrator sets (and shares with them): the account is created and joins
 * the brand right away; a welcome email (Parul University's mail API) tells them how to sign in and how to set
 * their own password with an email code. An email that already has an account is simply added to the brand.
 */
export async function createUserWithPassword(projectId: string, actor: { id: string; name: string }, input: CreateUserInput, origin: string, brandName: string) {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim().slice(0, 80);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError("Enter a valid email address.");
  if (!name) throw new AppError("Enter the person's name.");
  if (!ROLE_SET.has(input.role)) throw new AppError("Choose a role.");
  if (input.password.length < 10 || input.password.length > 128) throw new AppError("Use 10 to 128 characters for the password.");
  checkTabs(input.tabs);
  const [existing] = await query<{ id: string }>("SELECT id FROM users WHERE lower(email)=$1", [email]);
  if (existing) throw new AppError("That email already has a Nerve Signal account. Use “Send an invite link” to add them; they keep their own password.");
  const { passwordHash } = await import("@/lib/auth");
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,$4)", [randomUUID(), email, name, await passwordHash(input.password)]);
  await inviteMember(projectId, actor.id, email, input.role, input.teamId || null);
  const [u] = await query<{ id: string }>("SELECT id FROM users WHERE lower(email)=$1", [email]);
  if (u) await setCustomRole(projectId, u.id, input.customRoleId ?? null);
  if (u) await setAccess(projectId, actor, u.id, input);
  await audit(projectId, actor, "member.create", email, `${input.role} · tabs: ${cleanTabs(input.tabs)?.join(", ") ?? "all"}${input.seo ? " · SEO workspace" : ""}`);
  const { mailConfigured, sendTransactional, welcomeEmail } = await import("@/lib/mail/transactional");
  let emailed = false, emailError: string | null = null;
  if (mailConfigured()) {
    try {
      await sendTransactional({ to: email, ...welcomeEmail({ name, email, brand: brandName, role: input.role, by: actor.name, loginUrl: `${origin}/login`, resetUrl: `${origin}/forgot-password?email=${encodeURIComponent(email)}` }) });
      emailed = true;
    } catch (e) {
      emailError = e instanceof Error ? e.message : String(e);
    }
  } else emailError = "Email isn't set up on the server (TRADAI_API_KEY), so no welcome email was sent.";
  return { emailed, emailError };
}

/** Only people who manage SEO users (the Super Admin, SEO admins) can give someone the SEO workspace. */
export async function canGrantSeo(actorId: string) {
  const { isSeoManager } = await import("@/lib/seo/access/members");
  return isSeoManager(actorId).catch(() => false);
}
/** SEO workspace access with every SEO tool (kept if they already have SEO access). */
async function grantSeo(userId: string, by: string | null) {
  const { SEO_TAB_HREFS } = await import("@/lib/seo/access/catalog");
  await query("INSERT INTO seo_members(user_id,role,tabs,added_by) VALUES($1,'member',$2::jsonb,$3) ON CONFLICT(user_id) DO NOTHING", [userId, JSON.stringify(SEO_TAB_HREFS), by]);
}
/** A member's CX tabs, and SEO workspace access when the actor may grant it. */
async function setAccess(projectId: string, actor: { id: string }, userId: string, input: { tabs?: string[] | null; items?: string[] | null; seo?: boolean; actions?: string[] | null; role?: Role }) {
  checkTabs(input.tabs);
  await query("UPDATE cx_members SET tabs=$3::jsonb, items=$4::jsonb WHERE project_id=$1 AND user_id=$2", [projectId, userId, JSON.stringify(cleanTabs(input.tabs)), JSON.stringify(cleanItems(input.items, PAGE_HREFS))]);
  if ("actions" in input) await query("UPDATE cx_members SET actions=$3::jsonb WHERE project_id=$1 AND user_id=$2", [projectId, userId, JSON.stringify(ownActions(input.role ?? "agent", input.actions))]);
  if (input.seo === undefined || !(await canGrantSeo(actor.id))) return;
  if (input.seo) await grantSeo(userId, actor.id);
  else await query("DELETE FROM seo_members WHERE user_id=$1 AND role='member'", [userId]);
}
