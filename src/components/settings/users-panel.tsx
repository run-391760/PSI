"use client";

import { ChevronDown, Pencil, Plus, Trash2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { addUserAction, removeUserAction, updateMemberAction } from "@/app/(app)/settings/users-actions";
import type { SeoTab } from "@/lib/seo/access/catalog";
import type { SeoMemberView } from "@/lib/seo/access/members";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Callout } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Role = "admin" | "member";
type Group = { group: string; tabs: SeoTab[] };
const ROLE_TONE: Record<string, Tone> = { owner: "brand", admin: "info", member: "neutral", grandfathered: "neutral" };
const roleLabel = (r: string) => (r === "grandfathered" ? "Full (legacy)" : r[0].toUpperCase() + r.slice(1));

export function UsersPanel({ members, groups }: { members: SeoMemberView[]; groups: Group[] }) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      {error && <Callout tone="critical">{error}</Callout>}
      <Card>
        <CardHeader
          title="Users & access"
          description="Add people and choose exactly which SEO tabs each one can open. Admins see and manage everything; members see only the tabs you grant."
          actions={!adding && <Button variant="primary" size="sm" onClick={() => { setAdding(true); setEditing(null); }}><UserPlus className="h-4 w-4" />Add user</Button>}
        />
        {adding && (
          <CardBody>
            <AddUser groups={groups} onError={setError} onDone={() => { setAdding(false); router.refresh(); }} onCancel={() => setAdding(false)} />
          </CardBody>
        )}
      </Card>

      <Card>
        <CardHeader title={`${members.length} user${members.length === 1 ? "" : "s"}`} />
        <CardBody className="p-0">
          <ul className="divide-y divide-border">
            {members.map((m) => (
              <li key={m.userId} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[13.5px] font-medium text-text">
                      {m.name || m.email}{m.isYou && <span className="text-[11.5px] font-normal text-text-3">(you)</span>}
                      <Badge tone={ROLE_TONE[m.role] ?? "neutral"}>{roleLabel(m.role)}</Badge>
                    </div>
                    <div className="truncate text-[12px] text-text-3">
                      {m.email} · {m.manager ? "all tabs" : m.role === "member" ? `${m.tabs.length} tab${m.tabs.length === 1 ? "" : "s"}` : "all tabs"}
                    </div>
                  </div>
                  {!m.manager || m.role === "admin" ? (
                    <Button variant="ghost" size="sm" onClick={() => { setEditing(editing === m.userId ? null : m.userId); setAdding(false); }} disabled={m.role === "owner"}>
                      <Pencil className="h-3.5 w-3.5" />Edit
                    </Button>
                  ) : null}
                  {!m.isYou && m.role !== "owner" && (
                    <Button variant="ghost" size="sm" className="text-critical-ink" onClick={() => {
                      if (!window.confirm(`Remove ${m.email}? Their account and sign-in are deleted.`)) return;
                      void removeUserAction(m.userId).then((r) => (r.ok ? router.refresh() : setError(r.error)));
                    }}><Trash2 className="h-3.5 w-3.5" /></Button>
                  )}
                </div>
                {editing === m.userId && (
                  <div className="mt-3 border-t border-border pt-3">
                    <EditMember member={m} groups={groups} onError={setError} onDone={() => { setEditing(null); router.refresh(); }} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}

function AddUser({ groups, onError, onDone, onCancel }: { groups: Group[]; onError: (e: string | null) => void; onDone: () => void; onCancel: () => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [tabs, setTabs] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();

  const submit = () => {
    onError(null);
    start(async () => {
      const r = await addUserAction({ email, name, password, role, tabs: [...tabs] });
      if (!r.ok) onError(r.error);
      else onDone();
    });
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Email" htmlFor="nu-email"><Input id="nu-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="person@paruluniversity.ac.in" /></Field>
        <Field label="Name" htmlFor="nu-name"><Input id="nu-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" /></Field>
        <Field label="Temporary password" htmlFor="nu-pass" hint="At least 10 characters. They can change it in their Profile."><Input id="nu-pass" type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Share this with them securely" /></Field>
        <Field label="Role" htmlFor="nu-role" hint={role === "admin" ? "Admins can open every tab and manage users." : "Members see only the tabs you tick below."}>
          <Select id="nu-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="member">Member (choose tabs)</option>
            <option value="admin">Admin (all tabs + manage users)</option>
          </Select>
        </Field>
      </div>
      {role === "member" && <TabPicker groups={groups} selected={tabs} onChange={setTabs} />}
      <div className="flex items-center gap-2">
        <Button variant="primary" onClick={submit} loading={pending} disabled={!email || password.length < 10}><Plus className="h-4 w-4" />Add user</Button>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        {role === "member" && <span className="text-[12px] text-text-3">{tabs.size} tab{tabs.size === 1 ? "" : "s"} selected</span>}
      </div>
    </div>
  );
}

function EditMember({ member, groups, onError, onDone }: { member: SeoMemberView; groups: Group[]; onError: (e: string | null) => void; onDone: () => void }) {
  const [role, setRole] = useState<Role>(member.role === "admin" ? "admin" : "member");
  const [tabs, setTabs] = useState<Set<string>>(new Set(member.tabs));
  const [pending, start] = useTransition();

  const save = () => {
    onError(null);
    start(async () => {
      const r = await updateMemberAction({ userId: member.userId, role, tabs: [...tabs] });
      if (!r.ok) onError(r.error);
      else onDone();
    });
  };

  return (
    <div className="space-y-3">
      <Field label="Role" htmlFor={`er-${member.userId}`}>
        <Select id={`er-${member.userId}`} value={role} onChange={(e) => setRole(e.target.value as Role)} className="max-w-xs">
          <option value="member">Member (choose tabs)</option>
          <option value="admin">Admin (all tabs + manage users)</option>
        </Select>
      </Field>
      {role === "member" && <TabPicker groups={groups} selected={tabs} onChange={setTabs} />}
      <div className="flex items-center gap-2">
        <Button variant="primary" size="sm" onClick={save} loading={pending}>Save access</Button>
        {role === "member" && <span className="text-[12px] text-text-3">{tabs.size} tab{tabs.size === 1 ? "" : "s"} selected</span>}
      </div>
    </div>
  );
}

function TabPicker({ groups, selected, onChange }: { groups: Group[]; selected: Set<string>; onChange: (s: Set<string>) => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set(groups.map((g) => g.group)));
  const allHrefs = useMemo(() => groups.flatMap((g) => g.tabs.map((t) => t.href)), [groups]);

  const toggle = (href: string) => {
    const next = new Set(selected);
    next.has(href) ? next.delete(href) : next.add(href);
    onChange(next);
  };
  const toggleGroup = (g: Group, on: boolean) => {
    const next = new Set(selected);
    for (const t of g.tabs) (on ? next.add(t.href) : next.delete(t.href));
    onChange(next);
  };

  return (
    <div className="rounded-md border border-border">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-[12px]">
        <span className="font-medium text-text-2">Tab access</span>
        <div className="flex gap-2">
          <button type="button" className="text-link hover:underline" onClick={() => onChange(new Set(allHrefs))}>Select all</button>
          <button type="button" className="text-link hover:underline" onClick={() => onChange(new Set())}>Clear</button>
        </div>
      </div>
      <div className="max-h-72 overflow-auto p-1">
        {groups.map((g) => {
          const on = g.tabs.filter((t) => selected.has(t.href)).length;
          const isOpen = open.has(g.group);
          return (
            <div key={g.group} className="mb-1">
              <div className="flex items-center gap-2 px-2 py-1">
                <button type="button" onClick={() => { const n = new Set(open); n.has(g.group) ? n.delete(g.group) : n.add(g.group); setOpen(n); }} className="text-text-3">
                  <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !isOpen && "-rotate-90")} />
                </button>
                <label className="flex flex-1 items-center gap-1.5 text-[12.5px] font-medium text-text">
                  <input type="checkbox" className="h-3.5 w-3.5 cursor-pointer rounded border-border-strong accent-[var(--brand)]" checked={on === g.tabs.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < g.tabs.length; }} onChange={(e) => toggleGroup(g, e.target.checked)} />
                  {g.group || "General"} <span className="font-normal text-text-3">({on}/{g.tabs.length})</span>
                </label>
              </div>
              {isOpen && (
                <div className="ml-7 grid grid-cols-1 gap-0.5 sm:grid-cols-2">
                  {g.tabs.map((t) => (
                    <label key={t.href} className="flex items-center gap-1.5 rounded px-2 py-1 text-[12.5px] text-text-2 hover:bg-surface-3">
                      <Checkbox checked={selected.has(t.href)} onChange={() => toggle(t.href)} />{t.label}
                    </label>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
