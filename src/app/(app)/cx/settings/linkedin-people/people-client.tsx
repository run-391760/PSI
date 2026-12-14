"use client";

import { Pencil, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { saveLinkedInPersonAction } from "@/app/(app)/cx/inbox/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/input";
import type { LinkedInPerson } from "@/lib/cx/inbox/linkedin-people";
import { mentionHref } from "@/lib/cx/inbox/linkedin-text";
import { PersonAvatar } from "@/components/cx/inbox/person-card";
import { KDate } from "../_admin/k-ui";

export function PeopleClient({ brand, canEdit, q, people, context, departments }: { brand: string; canEdit: boolean; q: string; people: LinkedInPerson[]; context: Record<string, string[]>; departments: string[] }) {
  const router = useRouter();
  const [query, setQuery] = useState(q);
  const [edit, setEdit] = useState<LinkedInPerson | null>(null);
  const [form, setForm] = useState({ name: "", department: "", notes: "", tags: "", photo_url: "", profile_url: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = (p: LinkedInPerson) => { setEdit(p); setForm({ name: p.name, department: p.department, notes: p.notes, tags: p.tags.join(", "), photo_url: p.photo_url, profile_url: p.profile_url }); setError(null); };
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    const r = await saveLinkedInPersonAction(brand, edit.urn, form);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setEdit(null);
    router.refresh();
  };
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-[13px] leading-relaxed text-text-2">
        Everyone tagged in LinkedIn posts about the university, plus the authors of posts and comments. Add each person’s department and what they are
        known for, in any field: “Faculty of Law · national moot court finalist”, “Nursing · topped clinical rotations”, “Won SIH 2025”, “Cleared GATE, AIR 312”.
        In a LinkedIn reply, <b>Suggest people to tag</b> picks people whose department and notes fit the post, and typing <b>@</b> searches this list.
      </p>
      <form onSubmit={(e) => { e.preventDefault(); router.push(`/cx/settings/linkedin-people?brand=${brand}${query.trim() ? `&q=${encodeURIComponent(query.trim())}` : ""}`); }} className="flex max-w-md gap-2">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search names, departments, notes or tags" aria-label="Search LinkedIn people" />
        <Button type="submit" variant="secondary"><Search className="h-4 w-4" />Search</Button>
      </form>
      {people.length === 0 ? (
        <EmptyState
          title={q ? "No one matches" : "No LinkedIn people yet"}
          description={q ? "Try another word." : "People appear here as LinkedIn posts and comments about the university come in: everyone tagged in them, and their authors."}
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {people.map((p) => {
            const href = mentionHref(p.urn);
            return (
              <article key={p.urn} className="min-w-0 rounded-md border border-border bg-surface p-3 shadow-card">
                <div className="flex items-start gap-3">
                  <PersonAvatar p={p} size={40} badge />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-semibold text-text" title={p.name}>
                      {(p.profile_url || href) ? <a href={p.profile_url || href!} target="_blank" rel="noreferrer" className="hover:underline">{p.name || "Unnamed"}</a> : p.name || <span className="text-text-3">Name not known yet</span>}
                    </div>
                    {p.department && <div className="truncate text-[12px] font-medium text-text-2">{p.department}</div>}
                    <div className="text-[11.5px] text-text-3">{p.kind === "organization" ? "Page" : "Member"} · seen {p.seen}× · last <KDate iso={p.last_seen_at} time={false} /></div>
                  </div>
                  {canEdit && <button type="button" onClick={() => open(p)} className="rounded p-1 text-text-3 hover:bg-surface-3 hover:text-text" aria-label={`Edit ${p.name || "person"}`}><Pencil className="h-3.5 w-3.5" /></button>}
                </div>
                {context[p.urn]?.[0] && <p className="mt-2 line-clamp-2 text-[11.5px] leading-snug text-text-3">{context[p.urn][0]}</p>}
                {(p.tags.length > 0 || p.notes) && (
                  <div className="mt-2 space-y-1.5 border-t border-border pt-2">
                    {p.tags.length > 0 && <div className="flex flex-wrap gap-1">{p.tags.map((t) => <span key={t} className="rounded-full bg-brand-soft px-2 py-0.5 text-[11.5px] font-medium text-link">{t}</span>)}</div>}
                    {p.notes && <p className="text-[12.5px] leading-snug text-text-2">{p.notes}</p>}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      {edit && (
        <Dialog open onClose={() => setEdit(null)} title={edit.name || "LinkedIn person"} description="What the team knows about this person. Used when suggesting people to tag in LinkedIn replies." error={error}
          onSubmit={save} footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button type="submit" variant="primary" loading={busy}>Save</Button></>}>
          <div className="space-y-3">
            <Field label="Name" htmlFor="lp-name" hint={edit.name ? "As LinkedIn content named them; change only if it is wrong." : "LinkedIn content has not named this person yet. Add their name as it appears on LinkedIn."}>
              <Input id="lp-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="Department / faculty" htmlFor="lp-dept" hint="Faculty, department or programme, e.g. Faculty of Law, Nursing, Pharmacy, B.Des, MBA, Computer Science.">
              <Input id="lp-dept" list="lp-depts" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
              <datalist id="lp-depts">{departments.map((d) => <option key={d} value={d} />)}</datalist>
            </Field>
            <Field label="Tags" htmlFor="lp-tags" hint="Comma separated achievements or niches, e.g. Moot court, Research paper, State athlete, Startup founder, GATE, Hackathon winner">
              <Input id="lp-tags" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
            </Field>
            <Field label="LinkedIn profile link" htmlFor="lp-profile" hint="Their public profile, e.g. https://www.linkedin.com/in/name/. Lets the team check they are tagging the right person.">
              <Input id="lp-profile" value={form.profile_url} onChange={(e) => setForm({ ...form, profile_url: e.target.value })} placeholder="https://www.linkedin.com/in/…" />
            </Field>
            <Field label="Photo link" htmlFor="lp-photo" hint="Optional https image link. LinkedIn does not give apps member photos; on their profile, right-click the photo → Copy image address. LinkedIn photo links expire after some months.">
              <div className="flex items-center gap-2">
                <PersonAvatar key={form.photo_url} p={{ urn: edit.urn, name: form.name || edit.name, photo_url: form.photo_url }} size={36} />
                <Input id="lp-photo" value={form.photo_url} onChange={(e) => setForm({ ...form, photo_url: e.target.value })} placeholder="https://…" />
              </div>
            </Field>
            <Field label="Notes" htmlFor="lp-notes" hint="What they have done that could help other students, e.g. “Published 2 papers on drug delivery; guides juniors on research” or “Won SIH 2025 with a health-tech app”.">
              <Textarea id="lp-notes" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
          </div>
        </Dialog>
      )}
    </div>
  );
}
