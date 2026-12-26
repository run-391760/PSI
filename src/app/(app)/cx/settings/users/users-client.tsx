"use client";

import { CX_TAB_OPTIONS } from "@/lib/cx/admin/tab-access";
import { cn } from "@/lib/utils";
import { CheckCircle2, Clock, Copy, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, Upload, UserMinus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Dialog, MenuItem } from "@/components/ui/dialog";
import { Callout, EmptyState } from "@/components/ui/feedback";
import { Checkbox, Input, Select, Textarea } from "@/components/ui/input";
import type { UserGroup, UserRow } from "@/lib/cx/admin/users";
import { GearMenu, KAvatar, KButton, KDate, KSection, runOk } from "../_admin/k-ui";
import { Field, FileButton, useRun } from "../_admin/ui";
import { addExistingUsersAction, changeUserRoleAction, deleteUserGroupAction, inviteUserAction, createUserAction, removeUserAction, revokeInviteAction, saveUserGroupAction, uploadUsersAction } from "./actions";

type Role = "admin" | "supervisor" | "agent" | "viewer";
type Opt = { id: string; name: string };
type Candidate = { id: string; name: string; email: string; brands: string };
type Props = { brand: string; me: string; users: UserRow[]; groups: UserGroup[]; roles: Opt[]; teams: Opt[]; candidates: Candidate[]; canEdit: boolean; canGrantSeo?: boolean; tabPages: TabPages; features: Features;
  /** Settings → Admin links here with ?dlg=upload to open the user importer straight away. */ openUpload?: boolean };
/** The feature catalogue by tab, and each role's default features (built-in roles by name, custom roles by id). */
type Features = { groups: Record<string, { group: string; items: { key: string; label: string }[] }[]>; base: Record<string, readonly string[]>; custom: Record<string, string[]> };
const roleFeatures = (f: Features, role: Role, custom: string) => [...((custom && f.custom[custom]) || f.base[role] || [])];
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The features a person may use, ticked per tab (pre-ticked from their role). Features they don't have disappear from
 * their screens and the server refuses them.
 */
function FeatureList({ groups, actions, setActions, defaults }: { groups: Features["groups"][string]; actions: string[]; setActions: (a: string[]) => void; defaults: string[] }) {
  const all = groups.flatMap((g) => g.items.map((i) => i.key));
  const setMany = (keys: string[], on: boolean) => setActions(on ? [...new Set([...actions, ...keys])] : actions.filter((a) => !keys.includes(a)));
  const own = !sameSet(actions.filter((a) => all.includes(a)), defaults.filter((a) => all.includes(a)));
  return (
    <div className="mt-1.5">
      <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
        <span className="text-text-3">{own ? "Changed from the role's defaults." : "The role's defaults."} Unticked features disappear from their screens.</span>
        <button type="button" className="text-link hover:underline" onClick={() => setMany(all, true)}>Tick all</button>
        <button type="button" className="text-link hover:underline" onClick={() => setMany(all, false)}>Untick all</button>
        {own && <button type="button" className="text-link hover:underline" onClick={() => setActions([...actions.filter((a) => !all.includes(a)), ...defaults.filter((a) => all.includes(a))])}>Reset to role defaults</button>}
      </div>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
        {groups.map((g) => {
          const keys = g.items.map((i) => i.key);
          const on = keys.filter((k) => actions.includes(k)).length;
          return (
            <div key={g.group} className="mb-2">
              <label className="mb-0.5 flex cursor-pointer items-center gap-1.5 text-[10.5px] font-semibold tracking-[0.1em] text-text-3 uppercase">
                <input type="checkbox" checked={on === keys.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < keys.length; }} onChange={(e) => setMany(keys, e.target.checked)} />{g.group}
              </label>
              {g.items.map((i) => (
                <label key={i.key} className="flex cursor-pointer items-start gap-1.5 py-0.5 text-[12.5px] text-text-2">
                  <input type="checkbox" className="mt-0.5" checked={actions.includes(i.key)} onChange={(e) => setMany([i.key], e.target.checked)} />{i.label}
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Which tabs the user may open (all ticked = every tab, as before); SEO workspace only for SEO managers to grant. */
type TabPages = Record<string, { href: string; label: string; group: string }[]>;
/**
 * Which tabs (top bar) and pages (left menu) the user may open. Every page of a ticked tab is allowed until you
 * untick some; SEO workspace only for SEO managers to grant.
 */
function TabAccessFields({ tabs, setTabs, items, setItems, pages, seo, setSeo, canGrantSeo, adminRole, features }: {
  tabs: string[]; setTabs: (t: string[]) => void; items: string[]; setItems: (i: string[]) => void; pages: TabPages; seo: boolean; setSeo: (v: boolean) => void; canGrantSeo?: boolean; adminRole: boolean;
  features?: { groups: Features["groups"]; actions: string[]; setActions: (a: string[]) => void; defaults: string[] };
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [openF, setOpenF] = useState<string | null>(null);
  const toggle = (id: string) => setTabs(tabs.includes(id) ? tabs.filter((t) => t !== id) : [...tabs, id]);
  const togglePage = (href: string) => setItems(items.includes(href) ? items.filter((h) => h !== href) : [...items, href]);
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-[12.5px] font-medium text-text">Tab, page and feature access</legend>
      {adminRole ? <p className="text-[12px] text-text-3">Admins open every tab and page and use every feature.</p> : (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {CX_TAB_OPTIONS.map((t) => {
            const list = pages[t.id] ?? [];
            const on = list.filter((p) => items.includes(p.href)).length;
            const groups = [...new Set(list.map((p) => p.group))];
            return (
              <div key={t.id} className={cn("rounded-md border border-border", (open === t.id || openF === t.id) && "sm:col-span-2")}>
                <label className="flex cursor-pointer items-start gap-2 p-2 hover:bg-surface-2">
                  <input type="checkbox" className="mt-0.5" checked={tabs.includes(t.id)} onChange={() => toggle(t.id)} />
                  <span className="min-w-0 flex-1"><span className="block text-[13px] font-medium text-text">{t.label}</span><span className="block text-[11.5px] text-text-3">{t.hint}</span></span>
                </label>
                {tabs.includes(t.id) && list.length > 0 && (
                  <div className="border-t border-border px-2 py-1.5">
                    <button type="button" onClick={() => setOpen(open === t.id ? null : t.id)} className="text-[12px] text-link hover:underline">
                      {open === t.id ? "Hide pages" : `Left-menu pages: ${on === list.length ? "all" : `${on} of ${list.length}`}`}
                    </button>
                    {features && (features.groups[t.id] ?? []).length > 0 && (() => {
                      const keys = features.groups[t.id].flatMap((g) => g.items.map((i) => i.key));
                      const n = keys.filter((k) => features.actions.includes(k)).length;
                      return (
                        <button type="button" onClick={() => setOpenF(openF === t.id ? null : t.id)} className="ml-3 text-[12px] text-link hover:underline">
                          {openF === t.id ? "Hide features" : `Features: ${n === keys.length ? "all" : `${n} of ${keys.length}`}`}
                        </button>
                      );
                    })()}
                    {features && openF === t.id && <FeatureList groups={features.groups[t.id]} actions={features.actions} setActions={features.setActions} defaults={features.defaults} />}
                    {open === t.id && (
                      <div className="mt-1.5 grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                        {groups.map((g) => (
                          <div key={g} className="mb-1.5">
                            <div className="mb-0.5 text-[10.5px] font-semibold tracking-[0.1em] text-text-3 uppercase">{g}</div>
                            {list.filter((p) => p.group === g).map((p) => (
                              <label key={p.href} className="flex cursor-pointer items-center gap-1.5 py-0.5 text-[12.5px] text-text-2">
                                <input type="checkbox" checked={items.includes(p.href)} onChange={() => togglePage(p.href)} />{p.label}
                              </label>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!adminRole && !tabs.length && <p className="text-[12px] text-critical-ink">Pick at least one tab.</p>}
      {canGrantSeo && (
        <label className="mt-1 flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 hover:bg-surface-2">
          <input type="checkbox" className="mt-0.5" checked={seo} onChange={(e) => setSeo(e.target.checked)} />
          <span><span className="block text-[13px] font-medium text-text">SEO workspace</span><span className="block text-[11.5px] text-text-3">Every SEO tool. Fine-tune it later in the SEO workspace → Settings → Users.</span></span>
        </label>
      )}
    </fieldset>
  );
}
const ALL_TABS = CX_TAB_OPTIONS.map((t) => t.id as string);
const allPages = (pages: TabPages) => Object.values(pages).flat().map((p) => p.href);
const ROLES: { value: Role; label: string }[] = [
  { value: "admin", label: "Admin" },
  { value: "supervisor", label: "Supervisor" },
  { value: "agent", label: "Agent" },
  { value: "viewer", label: "Viewer" },
];
const roleLabel = (r: string) => (r === "owner" ? "Super Admin (owner)" : ROLES.find((x) => x.value === r)?.label ?? r);

function CopyLink({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-[12px] text-text">{value}</code>
      <Button size="sm" onClick={() => navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {})}><Copy className="h-3.5 w-3.5" /><span aria-live="polite">{done ? "Copied" : "Copy"}</span></Button>
    </div>
  );
}

function RoleFields({ role, setRole, custom, setCustom, roles }: { role: Role; setRole: (r: Role) => void; custom: string; setCustom: (v: string) => void; roles: Opt[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select></Field>
      <Field label="Custom role (optional)" hint={roles.length ? "Overrides the role's page and action permissions." : "Create custom roles under Role settings."}>
        <Select value={custom} onChange={(e) => setCustom(e.target.value)} disabled={!roles.length}><option value="">None</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>
      </Field>
    </div>
  );
}

export function UsersClient({ brand, me, users, groups, roles, teams, candidates, canEdit, canGrantSeo, tabPages, features, openUpload }: Props) {
  const { run, busy, error, setError, messages } = useRun();
  // Settings → Admin's "Data import" card links here with ?dlg=upload, so the card opens the importer it names
  // instead of dropping the person on a user list with no import in sight (BUG-037).
  // Who works tickets without ever being handed one, from the user groups already on this page: one source of
  // truth, so the badge can never disagree with what the queue actually does.
  const noQueueOf = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const g of groups) if (g.noQueue) for (const id of g.memberIds) m.set(id, [...(m.get(id) ?? []), g.name]);
    return m;
  }, [groups]);
  const noQueueBadge = (userId: string | null | undefined) => {
    const names = userId ? noQueueOf.get(userId) : null;
    return names?.length
      ? <Badge tone="info" title={`In ${names.join(", ")} — the queue skips them and nobody can assign them a ticket. They pick up their own cases.`}>No assigned tickets</Badge>
      : null;
  };
  // Who leads which groups: a lead sees that group's tickets, numbers and activity, and nothing else.
  const leadsOf = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const g of groups) for (const id of g.leadIds) m.set(id, [...(m.get(id) ?? []), g.name]);
    return m;
  }, [groups]);
  const leadBadge = (userId: string | null | undefined) => {
    const names = userId ? leadsOf.get(userId) : null;
    return names?.length
      ? <Badge tone="brand" title={`Sees the tickets, numbers and activity of ${names.join(", ")} — and nothing else in the brand.`}>Leads {names.join(", ")}</Badge>
      : null;
  };
  const [dlg, setDlg] = useState<null | "new" | "existing" | "upload" | { t: "role"; u: UserRow } | { t: "remove"; u: UserRow } | { t: "group"; g: UserGroup | null } | { t: "delgroup"; g: UserGroup }>(openUpload && canEdit ? "upload" : null);
  const members = users.filter((u) => u.userId);
  const nameOf = (id: string) => members.find((m) => m.userId === id)?.name ?? "Removed user";
  return (
    <div className="space-y-4">
      {messages}
      {!canEdit && <Callout tone="info">Your role can view users but not change them.</Callout>}
      <KSection
        title="Users"
        action={canEdit && (
          <>
            <KButton onClick={() => setDlg("upload")}><Upload className="h-3.5 w-3.5" />Upload users</KButton>
            <KButton onClick={() => setDlg("new")}><Plus className="h-3.5 w-3.5" />Add new user</KButton>
            <KButton variant="secondary" className="text-link" onClick={() => setDlg("existing")}>Add existing user</KButton>
          </>
        )}
      >
        <table className="hidden w-full table-fixed border-collapse text-left text-[13px] md:table">
          <thead>
            <tr className="border-b border-border text-[11.5px] font-semibold tracking-wide text-text uppercase">
              <th className="w-[28%] py-2 pr-3">Name</th><th className="w-[16%] py-2 pr-3">Role</th><th className="py-2 pr-3">Email</th><th className="w-[18%] py-2 pr-3">Created by</th><th className="w-12 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className="border-b border-border last:border-0">
                <td className="py-2.5 pr-3"><div className="flex min-w-0 items-center gap-2.5"><KAvatar name={u.name} className="h-8 w-8" /><span className="truncate font-semibold text-text" title={u.name}>{u.name}{u.userId === me && <span className="ml-1 font-normal text-text-3">(you)</span>}</span>{noQueueBadge(u.userId)}{leadBadge(u.userId)}</div></td>
                <td className="py-2.5 pr-3 text-text-2"><div>{roleLabel(u.role)}</div>{u.customRole && <div className="text-[11.5px] text-text-3">{u.customRole}</div>}{u.actions && <div className="text-[11.5px] text-text-3">Own feature access</div>}</td>
                <td className="py-2.5 pr-3"><span className="inline-flex max-w-full items-center gap-1.5 text-text-2"><span className="truncate" title={u.email}>{u.email}</span>{u.verified ? <CheckCircle2 className="h-4 w-4 shrink-0 text-good-ink" aria-label="Account verified" /> : <Badge tone="warning"><Clock className="h-3 w-3" />Invite pending</Badge>}</span></td>
                <td className="py-2.5 pr-3 text-text-2"><div className="truncate">{u.createdBy ?? (u.owner ? "Brand owner" : "n/a")}</div><KDate iso={u.createdAt} /></td>
                <td className="py-2.5 text-right">{canEdit && !u.owner && <UserMenu u={u} me={me} onRole={() => setDlg({ t: "role", u })} onRemove={() => { setError(null); setDlg({ t: "remove", u }); }} onRevoke={() => run(`rv-${u.id}`, revokeInviteAction(brand, u.inviteId!), () => `Invite for ${u.email} revoked.`)} onResend={() => run(`rs-${u.id}`, inviteUserAction(brand, { email: u.email, role: u.role as Role, customRoleId: u.customRoleId }), (r) => (r.added ? `${u.email} added.` : r.emailed ? `New invite emailed to ${u.email}.` : `New invite link: ${r.link}`))} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul className="divide-y divide-border md:hidden">
          {users.map((u) => (
            <li key={u.id} className="flex items-start gap-2.5 py-2.5 text-[13px]">
              <KAvatar name={u.name} className="h-8 w-8" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5"><span className="truncate font-semibold text-text">{u.name}</span>{noQueueBadge(u.userId)}{leadBadge(u.userId)}</div>
                <div className="flex items-center gap-1 truncate text-text-2">{u.email}{u.verified ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-good-ink" aria-label="Account verified" /> : <Badge tone="warning">Pending</Badge>}</div>
                <div className="text-[12px] text-text-3">{roleLabel(u.role)}{u.customRole ? ` · ${u.customRole}` : ""} · <KDate iso={u.createdAt} time={false} /></div>
              </div>
              {canEdit && !u.owner && <UserMenu u={u} me={me} onRole={() => setDlg({ t: "role", u })} onRemove={() => { setError(null); setDlg({ t: "remove", u }); }} onRevoke={() => run(`rv-${u.id}`, revokeInviteAction(brand, u.inviteId!), () => `Invite for ${u.email} revoked.`)} onResend={() => run(`rs-${u.id}`, inviteUserAction(brand, { email: u.email, role: u.role as Role, customRoleId: u.customRoleId }), (r) => (r.added ? `${u.email} added.` : r.emailed ? `New invite emailed to ${u.email}.` : `New invite link: ${r.link}`))} />}
            </li>
          ))}
        </ul>
      </KSection>

      <KSection title="Users Group" action={canEdit && <KButton variant="secondary" className="text-link" onClick={() => setDlg({ t: "group", g: null })}><Plus className="h-3.5 w-3.5" />Add user group</KButton>}>
        {groups.length === 0 ? (
          <EmptyState icon={<Users className="h-5 w-5" />} title="Users Group" description="Named groups of users, for example “Admissions desk”, “Night shift” or a grievance team. Route a queue segment to a group under Admin → Queue & assignment → Segments, or mark a group as one that works tickets without being handed any." />
        ) : (
          <ul className="divide-y divide-border">
            {groups.map((g) => (
              <li key={g.id} className="flex flex-wrap items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[14px] font-semibold text-text">{g.name} <span className="text-[12px] font-normal text-text-3">{g.memberIds.length} member{g.memberIds.length === 1 ? "" : "s"}</span>
                    {g.noQueue && <Badge tone="info" title="The queue skips these members and nobody can assign a ticket to them. They pick up their own cases.">Takes no assigned tickets</Badge>}
                    {g.leadIds.length > 0 && <Badge tone="brand" title={`${g.leadIds.map(nameOf).join(", ")} see this group's tickets, numbers and activity.`}>Led by {g.leadIds.map(nameOf).join(", ")}</Badge>}
                  </div>
                  {g.description && <p className="text-[12.5px] text-text-2">{g.description}</p>}
                  <div className="mt-1.5 flex flex-wrap gap-1.5">{g.memberIds.map((id) => <span key={id} className="rounded bg-surface-3 px-1.5 py-0.5 text-[11.5px] font-semibold text-text-2">{nameOf(id)}</span>)}</div>
                </div>
                <div className="text-[12px] text-text-3">{g.creator ?? "n/a"} · <KDate iso={g.createdAt} /></div>
                {canEdit && (
                  <GearMenu label={`Actions for ${g.name}`}>
                    {(close) => (
                      <>
                        <MenuItem icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => { close(); setDlg({ t: "group", g }); }}>Edit group</MenuItem>
                        <MenuItem danger icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => { close(); setError(null); setDlg({ t: "delgroup", g }); }}>Delete group</MenuItem>
                      </>
                    )}
                  </GearMenu>
                )}
              </li>
            ))}
          </ul>
        )}
      </KSection>

      {dlg === "new" && <NewUserDialog brand={brand} roles={roles} teams={teams} canGrantSeo={canGrantSeo} tabPages={tabPages} features={features} onClose={() => setDlg(null)} />}
      {dlg === "existing" && <ExistingDialog brand={brand} roles={roles} candidates={candidates} onClose={() => setDlg(null)} />}
      {dlg === "upload" && <UploadDialog brand={brand} onClose={() => setDlg(null)} />}
      {dlg && typeof dlg === "object" && dlg.t === "role" && <RoleDialog brand={brand} u={dlg.u} roles={roles} tabPages={tabPages} features={features} onClose={() => setDlg(null)} />}
      {dlg && typeof dlg === "object" && dlg.t === "remove" && (
        <ConfirmDialog open onCancel={() => setDlg(null)} title={`Remove ${dlg.u.name}?`} confirmLabel="Remove" busy={busy === "rm"} error={error}
          description={<>{dlg.u.email} loses access to this brand. Their past replies and notes stay.</>}
          onConfirm={async () => { if (await runOk(run, "rm", removeUserAction(brand, dlg.u.userId!), () => `${dlg.u.email} removed.`)) setDlg(null); }} />
      )}
      {dlg && typeof dlg === "object" && dlg.t === "group" && <GroupDialog brand={brand} g={dlg.g} members={members} onClose={() => setDlg(null)} />}
      {dlg && typeof dlg === "object" && dlg.t === "delgroup" && (
        <ConfirmDialog open onCancel={() => setDlg(null)} title={`Delete “${dlg.g.name}”?`} busy={busy === "dg"} error={error}
          description="Its members keep their access. Queue segments routed to this group go back to any available agent."
          onConfirm={async () => { if (await runOk(run, "dg", deleteUserGroupAction(brand, dlg.g.id), () => `${dlg.g.name} deleted.`)) setDlg(null); }} />
      )}
    </div>
  );
}

function UserMenu({ u, me, onRole, onRemove, onRevoke, onResend }: { u: UserRow; me: string; onRole: () => void; onRemove: () => void; onRevoke: () => void; onResend: () => void }) {
  return (
    <GearMenu label={`Actions for ${u.email}`}>
      {(close) =>
        u.inviteId ? (
          <>
            <MenuItem icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => { close(); onResend(); }}>Resend invite</MenuItem>
            <MenuItem danger icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => { close(); onRevoke(); }}>Revoke invite</MenuItem>
          </>
        ) : (
          <>
            <MenuItem icon={<ShieldCheck className="h-3.5 w-3.5" />} onClick={() => { close(); onRole(); }}>Change role &amp; access</MenuItem>
            {u.userId !== me && <MenuItem danger icon={<UserMinus className="h-3.5 w-3.5" />} onClick={() => { close(); onRemove(); }}>Remove</MenuItem>}
          </>
        )
      }
    </GearMenu>
  );
}

function NewUserDialog({ brand, roles, teams, canGrantSeo, tabPages, features, onClose }: { brand: string; roles: Opt[]; teams: Opt[]; canGrantSeo?: boolean; tabPages: TabPages; features: Features; onClose: () => void }) {
  const [tabs, setTabs] = useState<string[]>(ALL_TABS);
  const [items, setItems] = useState<string[]>(allPages(tabPages));
  const [seo, setSeo] = useState(false);
  const { run, busy, error } = useRun();
  const [email, setEmail] = useState("");
  const [role, setRoleRaw] = useState<Role>("agent");
  const [custom, setCustomRaw] = useState("");
  const [actions, setActions] = useState<string[]>(() => roleFeatures(features, "agent", ""));
  // A new role (or custom role) brings its default features.
  const setRole = (r: Role) => { setRoleRaw(r); setActions(roleFeatures(features, r, custom)); };
  const setCustom = (c: string) => { setCustomRaw(c); setActions(roleFeatures(features, role, c)); };
  const own = role === "admin" || sameSet(actions, roleFeatures(features, role, custom)) ? null : actions;
  const [team, setTeam] = useState("");
  const [link, setLink] = useState<{ url: string; emailed: boolean; err: string | null } | null>(null);
  const [mode, setMode] = useState<"password" | "invite">("password");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [created, setCreated] = useState<{ emailed: boolean; err: string | null } | null>(null);
  const invite = async () => {
    if (busy === "inv") return;
    if (mode === "password") {
      const r = await run("inv", createUserAction(brand, { email, name, password, role, customRoleId: custom || null, teamId: team || null, tabs, items, seo, actions: own }));
      if (r) setCreated({ emailed: r.emailed, err: r.emailError });
      return;
    }
    const r = await run("inv", inviteUserAction(brand, { email, role, customRoleId: custom || null, teamId: team || null, tabs, items, seo, actions: own }), (d) => (d.added ? `${email} added to the brand.` : undefined));
    if (r?.added) onClose();
    else if (r?.link) setLink({ url: r.link, emailed: r.emailed, err: r.emailError });
  };
  return (
    // Once the invite link shows, only Done closes the dialog, so the link isn't lost to Esc or a stray click.
    <Dialog open onClose={onClose} title="Add new user" error={link || created ? null : error} dismissible={!link && !created} onSubmit={link || created ? undefined : invite}
      footer={link || created ? <Button variant="primary" onClick={onClose}>Done</Button> : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={busy === "inv"} disabled={role !== "admin" && !tabs.length}>Add user</Button></>}>
      <div className="space-y-3">
        {created ? (
          <Callout tone={created.emailed ? "good" : "info"} title={`${name || email} can sign in now`}>
            {created.emailed ? `We emailed ${email} a welcome note with the sign-in link. ` : `${created.err ?? ""} `}Share the password you set with them; they can change it any time with a code sent to their email (Account settings → Password, or “Forgot password?” on the sign-in page).
          </Callout>
        ) : link ? (
          <>
            <Callout tone={link.emailed ? "good" : "info"} title={link.emailed ? "Invite emailed" : "Share this invite link"}>{link.emailed ? `We emailed the link to ${email}. You can also share it yourself:` : `${link.err ?? "No email channel is connected."} Send this link to ${email}:`}</Callout>
            <CopyLink value={link.url} />
          </>
        ) : (
          <>
            <div className="inline-flex rounded-md border border-border p-0.5 text-[12.5px]" role="tablist">
              {([["password", "Set a password now"], ["invite", "Send an invite link"]] as const).map(([k, label]) => (
                <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={mode === k ? "rounded bg-brand-soft px-3 py-1 font-medium text-link" : "px-3 py-1 text-text-2"}>{label}</button>
              ))}
            </div>
            <p className="text-[12.5px] text-text-2">{mode === "password" ? "Create the account with a password you share with them. They get a welcome email and can change the password with a code sent to their email." : "People who already have an account are added right away. Everyone else gets an invite link, valid for 14 days, to create an account with this email and join."}</p>
            {mode === "password" && <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" autoComplete="off" /></Field>}
            <Field label="Email"><Input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" autoComplete="off" /></Field>
            {mode === "password" && (
              <Field label="Password" hint="At least 10 characters. Share it with them privately.">
                <div className="flex items-center gap-2">
                  {/* Hidden by default: it used to sit in plain sight on a shared or screen-shared admin screen (BUG-018). */}
                  <Input type={showPassword ? "text" : "password"} className="flex-1" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={10} maxLength={128} />
                  <Button type="button" size="sm" variant="ghost" onClick={() => setShowPassword(!showPassword)} aria-pressed={showPassword}>{showPassword ? "Hide" : "Show"}</Button>
                </div>
              </Field>
            )}
            <RoleFields role={role} setRole={setRole} custom={custom} setCustom={setCustom} roles={roles} />
            <Field label="Team (optional)"><Select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">No team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
            <TabAccessFields tabs={tabs} setTabs={setTabs} items={items} setItems={setItems} pages={tabPages} seo={seo} setSeo={setSeo} canGrantSeo={canGrantSeo} adminRole={role === "admin"} features={{ groups: features.groups, actions, setActions, defaults: roleFeatures(features, role, custom) }} />
          </>
        )}
      </div>
    </Dialog>
  );
}

function ExistingDialog({ brand, roles, candidates, onClose }: { brand: string; roles: Opt[]; candidates: Candidate[]; onClose: () => void }) {
  const { run, busy, error } = useRun();
  const [pick, setPick] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [role, setRole] = useState<Role>("agent");
  const [custom, setCustom] = useState("");
  const shown = candidates.filter((c) => !q || `${c.name} ${c.email} ${c.brands}`.toLowerCase().includes(q.toLowerCase()));
  const add = async () => {
    if (!pick.length || busy === "ex") return;
    if (await runOk(run, "ex", addExistingUsersAction(brand, pick, role, custom || null), (d) => `${d} user${d === 1 ? "" : "s"} added.`)) onClose();
  };
  return (
    <Dialog open onClose={onClose} size="lg" title="Add existing user" description="People who already work on your other brands." error={error} onSubmit={candidates.length ? add : undefined}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>{candidates.length > 0 && <Button type="submit" variant="primary" disabled={!pick.length || busy === "ex"} loading={busy === "ex"}>{pick.length ? `Add ${pick.length} user${pick.length === 1 ? "" : "s"}` : "Add users"}</Button>}</>}>
      <div className="space-y-3">
        {candidates.length === 0 ? (
          <EmptyState title="Nobody to add yet" description="This lists members of the other brands you own or administer. Use Add new user to invite someone by email." />
        ) : (
          <>
            {/* Enter in the search box filters; it must not add the picked people. */}
            <Input type="search" aria-label="Search people" placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
            <ul className="divide-y divide-border rounded-md border border-border">
              {shown.length === 0 && <li className="px-3 py-6 text-center text-[12.5px] text-text-3">Nobody matches “{q}”.</li>}
              {shown.map((c) => (
                <li key={c.id}>
                  <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[13px]">
                    <Checkbox checked={pick.includes(c.id)} onChange={(e) => setPick((p) => (e.target.checked ? [...p, c.id] : p.filter((x) => x !== c.id)))} />
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-text">{c.name || c.email}</span><span className="block truncate text-[12px] text-text-3">{c.email} · {c.brands}</span></span>
                  </label>
                </li>
              ))}
            </ul>
            <RoleFields role={role} setRole={setRole} custom={custom} setCustom={setCustom} roles={roles} />
          </>
        )}
      </div>
    </Dialog>
  );
}

const TEMPLATE = "email,role,team\nagent.one@example.com,agent,Support\nlead@example.com,supervisor,\n";
function UploadDialog({ brand, onClose }: { brand: string; onClose: () => void }) {
  const { run, busy, error } = useRun();
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<{ added: number; invited: number; skipped: string[]; errors: string[] } | null>(null);
  return (
    <Dialog open onClose={onClose} size="lg" title="Upload users" error={result ? null : error}
      footer={result ? <Button variant="primary" onClick={onClose}>Done</Button> : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!csv.trim() || busy === "up"} loading={busy === "up"} onClick={async () => { const r = await run("up", uploadUsersAction(brand, csv)); if (r) setResult(r); }}>Upload</Button></>}>
      <div className="space-y-3">
        {result ? (
          <>
            <Callout tone="good" title="Upload finished">{result.added} added · {result.invited} invited{result.skipped.length ? ` · ${result.skipped.length} skipped` : ""}</Callout>
            {[...result.errors, ...result.skipped].length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-[12.5px] text-text-2">{[...result.errors, ...result.skipped].slice(0, 20).map((e) => <li key={e}>{e}</li>)}</ul>}
            <p className="text-[12.5px] text-text-3">Invitees appear in the table as “Invite pending”. Use Resend invite from the gear menu to get a link to share.</p>
          </>
        ) : (
          <>
            <p className="text-[12.5px] text-text-2">A CSV with the columns <code>email</code>, <code>role</code> (admin, supervisor, agent, viewer or a custom role name) and <code>team</code> (created when missing). People with an account are added; other emails get invites.</p>
            <div className="flex flex-wrap gap-2">
              <FileButton label={<><Upload className="h-3.5 w-3.5" />Choose CSV file</>} onText={setCsv} />
              <Button size="sm" variant="ghost" onClick={() => setCsv(TEMPLATE)}>Use template</Button>
            </div>
            <Textarea aria-label="CSV" rows={8} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={TEMPLATE} className="font-mono text-[12px]" />
          </>
        )}
      </div>
    </Dialog>
  );
}

function RoleDialog({ brand, u, roles, tabPages, features, onClose }: { brand: string; u: UserRow; roles: Opt[]; tabPages: TabPages; features: Features; onClose: () => void }) {
  const { run, busy, error } = useRun();
  const [role, setRoleRaw] = useState<Role>((u.role === "owner" ? "admin" : u.role) as Role);
  const [custom, setCustomRaw] = useState(u.customRoleId ?? "");
  const [actions, setActions] = useState<string[]>(() => u.actions ?? roleFeatures(features, (u.role === "owner" ? "admin" : u.role) as Role, u.customRoleId ?? ""));
  // A different role (or custom role) brings its default features.
  const setRole = (r: Role) => { setRoleRaw(r); setActions(roleFeatures(features, r, custom)); };
  const setCustom = (c: string) => { setCustomRaw(c); setActions(roleFeatures(features, role, c)); };
  const own = role === "admin" || sameSet(actions, roleFeatures(features, role, custom)) ? null : actions;
  const [tabs, setTabs] = useState<string[]>(u.tabs ?? ALL_TABS);
  const [items, setItems] = useState<string[]>(u.items ?? allPages(tabPages));
  return (
    <Dialog open onClose={onClose} size="lg" title={`Role & access: ${u.name}`} error={error}
      onSubmit={async () => { if (busy !== "role" && (await runOk(run, "role", changeUserRoleAction(brand, u.userId!, role, custom || null, { tabs: role === "admin" ? null : tabs, items: role === "admin" ? null : items, actions: own }), () => "Role and access updated. They see the change on their next click."))) onClose(); }}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={busy === "role"} disabled={role !== "admin" && !tabs.length}>Save</Button></>}>
      <div className="space-y-3">
        <RoleFields role={role} setRole={setRole} custom={custom} setCustom={setCustom} roles={roles} />
        <TabAccessFields tabs={tabs} setTabs={setTabs} items={items} setItems={setItems} pages={tabPages} seo={false} setSeo={() => {}} adminRole={role === "admin"} features={{ groups: features.groups, actions, setActions, defaults: roleFeatures(features, role, custom) }} />
      </div>
    </Dialog>
  );
}

function GroupDialog({ brand, g, members, onClose }: { brand: string; g: UserGroup | null; members: UserRow[]; onClose: () => void }) {
  const { run, busy, error } = useRun();
  const [name, setName] = useState(g?.name ?? "");
  const [description, setDescription] = useState(g?.description ?? "");
  const [ids, setIds] = useState<string[]>(g?.memberIds ?? []);
  const [noQueue, setNoQueue] = useState(g?.noQueue ?? false);
  const [leads, setLeads] = useState<string[]>(g?.leadIds ?? []);
  return (
    <Dialog open onClose={onClose} title={g ? "Edit user group" : "Add user group"} error={error}
      onSubmit={async () => { if (busy !== "grp" && (await runOk(run, "grp", saveUserGroupAction(brand, { id: g?.id, name, description, memberIds: ids, noQueue, leadIds: leads }), () => (g ? "Group updated." : "Group created.")))) onClose(); }}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" loading={busy === "grp"}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Name"><Input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Admissions desk" /></Field>
        <Field label="Description (optional)"><Input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} /></Field>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-2.5 text-[13px]">
          <Checkbox checked={noQueue} onChange={(e) => setNoQueue(e.target.checked)} />
          <span>
            <span className="font-semibold text-text">Does not take queued or assigned tickets</span>
            <span className="mt-0.5 block text-[12.5px] text-text-3">
              For a grievance team or a war room: members work tickets but are never handed one. The queue skips
              them, nobody else can assign to them, and they do not appear in the assignee pickers — they pick up
              the cases they handle. Everything they are allowed to do stays exactly as their role says.
            </span>
          </span>
        </label>
        <div>
          <div className="mb-1 text-[12.5px] font-medium text-text">Members</div>
          <ul className="divide-y divide-border rounded-md border border-border">
            {members.map((m) => (
              <li key={m.userId}>
                <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[13px]">
                  <Checkbox checked={ids.includes(m.userId!)} onChange={(e) => setIds((x) => (e.target.checked ? [...x, m.userId!] : x.filter((y) => y !== m.userId)))} />
                  <span className="min-w-0 flex-1 truncate"><span className="font-semibold text-text">{m.name}</span> <span className="text-text-3">{m.email}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="text-[12.5px] font-medium text-text">Leads</div>
          <p className="mb-1 text-[12.5px] text-text-3">
            A lead watches over this group: they see the members&rsquo; tickets, numbers and activity, and can
            export their work — for this group only, and for nothing else in the brand. Leads are usually not
            members. What a lead may <i>do</i> is unchanged: that stays with their role.
          </p>
          <ul className="divide-y divide-border rounded-md border border-border">
            {members.map((m) => (
              <li key={m.userId}>
                <label className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[13px]">
                  <Checkbox checked={leads.includes(m.userId!)} onChange={(e) => setLeads((x) => (e.target.checked ? [...x, m.userId!] : x.filter((y) => y !== m.userId)))} />
                  <span className="min-w-0 flex-1 truncate"><span className="font-semibold text-text">{m.name}</span> <span className="text-text-3">{m.email}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Dialog>
  );
}
