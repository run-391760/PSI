"use client";

import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { nameLinkedInPersonAction } from "@/app/(app)/cx/inbox/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";

/**
 * "LinkedIn member" → their real name. LinkedIn sends names with comments but not with posts that mention the
 * page, so the team adds it once (open the post, copy the name); every ticket of that member updates.
 */
export function LinkedInNameFix({ brand, urn, postUrl }: { brand: string; urn: string; postUrl?: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    const r = await nameLinkedInPersonAction(brand, urn, name, link);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setOpen(false);
    router.refresh();
  };
  return (
    <>
      <button type="button" onClick={() => { setError(null); setOpen(true); }} className="mt-0.5 inline-flex items-center gap-1 text-[12px] text-link hover:underline">
        <Pencil className="h-3 w-3" /> Add their name from LinkedIn
      </button>
      {open && (
        <Dialog open onClose={() => setOpen(false)} title="Name this LinkedIn member" error={error} onSubmit={save}
          description="LinkedIn doesn't send the author's name for posts that mention your page. Open the post, copy their name, and every ticket from this person updates."
          footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" variant="primary" loading={busy} disabled={name.trim().length < 2}>Save name</Button></>}>
          <div className="space-y-3">
            {postUrl && <a href={postUrl} target="_blank" rel="noreferrer noopener" className="text-[12.5px] text-link hover:underline">Open the post on LinkedIn →</a>}
            <a href={`/cx/linkedin-names?brand=${brand}`} className="block text-[12.5px] text-link hover:underline">Name everyone in one click each (bookmark) →</a>
            <Field label="Name" htmlFor="li-name"><Input id="li-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="As shown on LinkedIn" /></Field>
            <Field label="Profile link (optional)" htmlFor="li-link" hint="Shows their username under the name and lets the team check it's the right person.">
              <Input id="li-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.linkedin.com/in/…" />
            </Field>
          </div>
        </Dialog>
      )}
    </>
  );
}
