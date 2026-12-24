"use client";

import { CheckCircle2, FolderTree, Pencil, Plus, Trash2, Upload, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteArticleAction, deleteCategoryAction, saveArticleAction, saveCategoryAction } from "@/app/(app)/cx/knowledge/actions";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/input";

type Cat = { id: string; parent_id: string | null; name: string; articles: number };
type Art = { id: string; title: string; body: string; category_id: string | null; tags: string[]; status: "draft" | "published" };

const catOptions = (cats: Cat[]) =>
  cats.filter((c) => !c.parent_id).flatMap((p) => [
    <option key={p.id} value={p.id}>{p.name}</option>,
    ...cats.filter((c) => c.parent_id === p.id).map((c) => <option key={c.id} value={c.id}>{`   ${p.name} › ${c.name}`}</option>),
  ]);

export function ArticleButton({ brand, cats, article, defaultCategory, variant = "primary" }: { brand: string; cats: Cat[]; article?: Art; defaultCategory?: string | null; variant?: "primary" | "secondary" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [a, setA] = useState<Art>(article ?? { id: "", title: "", body: "", category_id: defaultCategory ?? null, tags: [], status: "published" });
  const [tags, setTags] = useState((article?.tags ?? []).join(", "));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { confirm, confirmDialog } = useConfirm();
  return (
    <>
      <Button variant={variant} size={article ? "sm" : "md"} onClick={() => { setError(null); setOpen(true); }}>
        {article ? <><Pencil className="h-3.5 w-3.5" /> Edit</> : <><Plus className="h-4 w-4" /> New article</>}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        size="xl"
        title={article ? "Edit article" : "New article"}
        description="Published articles are searchable by agents and used to ground AI reply suggestions."
        error={error}
        footerStart={
          article && (
            <Button variant="ghost" className="text-critical-ink" disabled={pending} onClick={async () => (await confirm({ title: "Delete this article?", description: `“${article.title}” is removed from search and AI suggestions.` })) && start(async () => { const r = await deleteArticleAction(brand, article.id); if (r.ok) { setOpen(false); router.push(`/cx/knowledge?brand=${brand}`); router.refresh(); } else setError(r.error); })}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </Button>
          )
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={pending}
              onClick={() =>
                start(async () => {
                  const r = await saveArticleAction(brand, { title: a.title, body: a.body, category_id: a.category_id || null, status: a.status, tags: tags.split(",").map((t) => t.trim()).filter(Boolean) }, article?.id);
                  if (!r.ok) return setError(r.error);
                  setOpen(false);
                  router.push(`/cx/knowledge?brand=${brand}&article=${r.data.id}`);
                  router.refresh();
                })
              }
            >
              Save article
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Title" htmlFor="kb-title"><Input id="kb-title" autoFocus value={a.title} onChange={(e) => setA({ ...a, title: e.target.value })} placeholder="e.g. How to change a registered mobile number" /></Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Category" htmlFor="kb-cat">
              <Select id="kb-cat" value={a.category_id ?? ""} onChange={(e) => setA({ ...a, category_id: e.target.value || null })}>
                <option value="">Uncategorized</option>
                {catOptions(cats)}
              </Select>
            </Field>
            <Field label="Status" htmlFor="kb-status">
              <Select id="kb-status" value={a.status} onChange={(e) => setA({ ...a, status: e.target.value as Art["status"] })}>
                <option value="published">Published</option>
                <option value="draft">Draft (hidden from search and AI)</option>
              </Select>
            </Field>
            <Field label="Tags" htmlFor="kb-tags" hint="Comma-separated"><Input id="kb-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="e.g. account, documents" /></Field>
          </div>
          <Field label="Article" htmlFor="kb-body" hint="Plain text. Blank lines separate paragraphs.">
            <Textarea id="kb-body" rows={14} value={a.body} onChange={(e) => setA({ ...a, body: e.target.value })} />
          </Field>
        </div>
      </Dialog>
      {confirmDialog}
    </>
  );
}

export function CategoryManager({ brand, cats }: { brand: string; cats: Cat[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Failed");
      else {
        setError(null);
        after?.();
        router.refresh();
      }
    });
  const top = cats.filter((c) => !c.parent_id);
  const { confirm, confirmDialog } = useConfirm();
  const add = () => name.trim() && !pending && run(() => saveCategoryAction(brand, { name, parent_id: parent || null }), () => setName(""));
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => { setError(null); setOpen(true); }}><FolderTree className="h-3.5 w-3.5" /> Manage</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Categories" description="Two levels: categories and subcategories." error={error} footer={<Button variant="primary" onClick={() => setOpen(false)}>Done</Button>}>
        <div className="space-y-3">
          <p className="text-[12.5px] text-text-3">Deleting a category removes its subcategories; their articles become uncategorized.</p>
          <div className="flex flex-wrap gap-2">
            <Input aria-label="New category name" autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder="New category" className="min-w-0 flex-1" />
            <Select aria-label="Parent category" value={parent} onChange={(e) => setParent(e.target.value)} className="w-44">
              <option value="">Top level</option>
              {top.map((c) => <option key={c.id} value={c.id}>Under {c.name}</option>)}
            </Select>
            <Button disabled={pending || !name.trim()} loading={pending} onClick={add}><Plus className="h-4 w-4" /> Add</Button>
          </div>
          <div className="divide-y divide-border rounded-md border border-border">
            {cats.length === 0 && <p className="p-3 text-[13px] text-text-3">No categories yet.</p>}
            {top.flatMap((p) => [p, ...cats.filter((c) => c.parent_id === p.id)]).map((c) => (
              <div key={c.id} className="flex items-center gap-2 px-2.5 py-1.5">
                {c.parent_id && <span className="w-3 text-text-3">›</span>}
                <Input aria-label="Category name" value={editing[c.id] ?? c.name} onChange={(e) => setEditing({ ...editing, [c.id]: e.target.value })} className="h-8 min-w-0 flex-1" />
                <span className="w-16 text-right text-[12px] text-text-3">{c.articles} art.</span>
                {editing[c.id] != null && editing[c.id] !== c.name && <Button size="sm" onClick={() => run(() => saveCategoryAction(brand, { id: c.id, name: editing[c.id], parent_id: c.parent_id }))}>Save</Button>}
                <Button size="icon" variant="ghost" aria-label={`Delete ${c.name}`} onClick={async () => (await confirm({ title: `Delete the category “${c.name}”?`, description: c.parent_id ? "Its articles become uncategorized." : "Its subcategories are removed too, and their articles become uncategorized." })) && run(() => deleteCategoryAction(brand, c.id))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
          </div>
        </div>
      </Dialog>
      {confirmDialog}
    </>
  );
}

type ImportResult = { source: string; ok: boolean; title?: string; error?: string };

/**
 * Import articles: PDF / Word / text files, a spreadsheet (.xlsx or .csv) whose cells hold document links, or
 * links pasted one per line (Google Docs, Sheets, Slides, Drive files, web pages, PDFs). Every link is opened
 * and its content becomes a published article.
 */
export function ImportButton({ brand, cats, defaultCategory }: { brand: string; cats: Cat[]; defaultCategory?: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [links, setLinks] = useState("");
  const [category, setCategory] = useState(defaultCategory ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ImportResult[] | null>(null);
  const reset = () => { setFiles([]); setLinks(""); setResults(null); setError(null); };
  const submit = async () => {
    setBusy(true); setError(null); setResults(null);
    const form = new FormData();
    for (const f of files) form.append("file", f);
    form.set("links", links);
    form.set("category", category);
    try {
      const res = await fetch(`/api/cx/knowledge/import?brand=${encodeURIComponent(brand)}`, { method: "POST", body: form });
      const j = (await res.json().catch(() => ({}))) as { results?: ImportResult[]; error?: string };
      if (j.error) setError(j.error);
      if (j.results) { setResults(j.results); router.refresh(); }
    } catch {
      setError("The import did not finish. Check your connection and try again.");
    }
    setBusy(false);
  };
  const ok = results?.filter((r) => r.ok).length ?? 0;
  return (
    <>
      <Button variant="secondary" onClick={() => { reset(); setOpen(true); }}><Upload className="h-4 w-4" /> Import</Button>
      <Dialog open={open} onClose={() => setOpen(false)} size="lg" title="Import articles" error={error}
        description="Upload PDFs or Word files, a spreadsheet of document links, or paste links. Each document becomes a published article that agents and AI replies can use."
        onSubmit={results ? undefined : submit}
        footer={results ? <Button variant="primary" onClick={() => setOpen(false)}>Done</Button> : <><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" variant="primary" loading={busy} disabled={!files.length && !links.trim()}>{busy ? "Reading documents…" : "Import"}</Button></>}>
        {results ? (
          <div className="space-y-2">
            <p className="text-[13px] text-text-2"><b className="text-text">{ok}</b> of {results.length} imported.</p>
            <ul className="scroll-thin max-h-80 space-y-1 overflow-y-auto text-[12.5px]">
              {results.map((r, i) => (
                <li key={i} className="flex items-start gap-2 rounded border border-border px-2 py-1.5">
                  {r.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-good-ink" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-critical-ink" />}
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium text-text">{r.title ?? r.source}</span>{r.ok ? r.title !== r.source && <span className="block truncate text-text-3">{r.source}</span> : <span className="block text-critical-ink">{r.error}</span>}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="space-y-3">
            <Field label="Files" htmlFor="kb-files" hint="PDF, Word (.docx), text, Markdown or HTML, up to 15 MB each. A spreadsheet (.xlsx or .csv) of document links is read link by link; optional columns “title” and “category” name and tag each article.">
              <input id="kb-files" type="file" multiple accept=".pdf,.docx,.txt,.md,.html,.htm,.csv,.xlsx" onChange={(e) => setFiles([...(e.target.files ?? [])].slice(0, 10))}
                className="block w-full text-[13px] text-text-2 file:mr-3 file:rounded-md file:border file:border-border-strong file:bg-surface file:px-3 file:py-1.5 file:text-[13px] file:text-text hover:file:bg-surface-3" />
              {files.length > 0 && <p className="mt-1 text-[12px] text-text-3">{files.map((f) => f.name).join(", ")}</p>}
            </Field>
            <Field label="Links" htmlFor="kb-links" hint="One per line: Google Docs, Sheets or Slides, Google Drive files, web pages or PDF links (up to 60). Google files must be shared as “Anyone with the link can view”.">
              <Textarea id="kb-links" rows={4} value={links} onChange={(e) => setLinks(e.target.value)} placeholder={"https://docs.google.com/document/d/…\nhttps://paruluniversity.ac.in/admissions/fees"} />
            </Field>
            <Field label="Category" htmlFor="kb-cat">
              <Select id="kb-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Uncategorized</option>
                {catOptions(cats)}
              </Select>
            </Field>
          </div>
        )}
      </Dialog>
    </>
  );
}
