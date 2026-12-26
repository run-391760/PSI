"use client";

import { ChevronDown, ChevronUp, Download, Info, Loader2, Trash2, X } from "lucide-react";
import { useMemo, useState, useTransition } from "react";
import { ScopePicker } from "@/components/cx/scope-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Callout } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select } from "@/components/ui/input";
import { MiniTable } from "@/components/ui/mini-table";
import { toast } from "@/components/ui/toast";
import { DATE_PRESETS, matchPreset, presetRange } from "@/lib/cx/inbox/stream";
import { CRM_STATUSES } from "@/lib/cx/inbox/model";
import { MEDIA_TYPES } from "@/lib/cx/ops/model";
import type { ScopeOptions, ScopeValue } from "@/lib/cx/ops/scope-model";
import { EMPTY_SCOPE, encodeScope } from "@/lib/cx/ops/scope-model";
import { describeSpec, DEFAULT_ROWS, EMPTY_SPEC, inboxFilterLabel, MAX_ROWS, parseSpec, specToParams, type DownloadSpec } from "@/lib/cx/download/spec";
import { headerRow, resolveColumns, templateHas, TEMPLATES, templateById, type ColumnDef } from "@/lib/cx/download/templates";
import type { ColumnSet, DownloadRun } from "@/lib/cx/download/store";
import { deleteColumnSetAction, downloadHistoryAction, saveColumnSetAction } from "./actions";

const ACTION_TYPES: [string, string][] = [
  ["ticket", "Ticket actions"], ["social", "Replies and comments"], ["crm", "Notes, tasks and surveys"], ["queue", "Queue moves"],
];
const POST_TYPES: [string, string][] = [
  ["published", "Published"], ["scheduled", "Scheduled"], ["approved", "Approved"], ["pending", "Awaiting approval"], ["draft", "Draft"], ["failed", "Failed"],
];

function Chips({ options, value, onChange, allLabel = "All" }: { options: [string, string][]; value: string[]; onChange: (v: string[]) => void; allLabel?: string }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="flex flex-wrap gap-1.5">
      <button type="button" onClick={() => onChange([])}
        className={`rounded-full border px-2.5 py-1 text-[12.5px] ${value.length === 0 ? "border-brand bg-brand-soft text-text" : "border-border text-text-2 hover:bg-surface-2"}`}>
        {allLabel}
      </button>
      {options.map(([id, label]) => (
        <button key={id} type="button" onClick={() => toggle(id)}
          className={`rounded-full border px-2.5 py-1 text-[12.5px] ${value.includes(id) ? "border-brand bg-brand-soft text-text" : "border-border text-text-2 hover:bg-surface-2"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * The download centre.
 *
 * The template decides what a row is and which columns you get; every other filter only decides which rows get in.
 * That distinction is stated on screen because getting it wrong is how people end up with a file that looks like an
 * archive and is not.
 */
export function DownloadClient({ brand, scope, ticketColumns, messageColumns, sets, runs, everyone, canDownload, initial, dropped = [] }: {
  brand: string;
  scope: ScopeOptions;
  ticketColumns: ColumnDef[];
  messageColumns: ColumnDef[];
  sets: ColumnSet[];
  runs: DownloadRun[];
  everyone: boolean;
  canDownload: boolean;
  initial: DownloadSpec;
  /** List filters the toolbar could not carry into this form, named so nobody assumes they came along. */
  dropped?: string[];
}) {
  const [s, setS] = useState<DownloadSpec>(initial);
  const [scopeValue, setScopeValue] = useState<ScopeValue>(EMPTY_SCOPE);
  const [history, setHistory] = useState(runs);
  const [savedSets, setSavedSets] = useState(sets);
  const [open, setOpen] = useState(false);
  const [showInfo, setShowInfo] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [downloading, setDownloading] = useState(false);
  const [setName, setSetName] = useState("");

  const t = templateById(s.template);
  const set = <K extends keyof DownloadSpec>(k: K, v: DownloadSpec[K]) => setS((x) => ({ ...x, [k]: v }));
  const has = (k: Parameters<typeof templateHas>[1]) => templateHas(t, k);

  const catalogue = s.template === "messages" ? messageColumns : ticketColumns;
  const picked = useMemo(() => resolveColumns(catalogue, { picked: s.columns, includeWorkflow: s.includeWorkflow }), [catalogue, s.columns, s.includeWorkflow]);
  const chosenKeys = useMemo(() => new Set((s.columns ?? catalogue.filter((c) => c.on)).map((c) => ("key" in c ? c.key : String(c)))), [s.columns, catalogue]);
  const headers = useMemo(() => headerRow(picked), [picked]);
  const preset = matchPreset(s.from ?? undefined, s.to ?? undefined);

  const spec: DownloadSpec = { ...s, scope: encodeScope(scopeValue) || null };
  const about = useMemo(() => describeSpec(spec, {}), [spec]);

  function download() {
    if (!canDownload) return;
    setDownloading(true);
    const params = specToParams(spec, brand);
    // A plain navigation, so the browser saves the file and the server streams it instead of us buffering it.
    window.location.href = `/api/cx/download?${params.toString()}`;
    window.setTimeout(async () => {
      setDownloading(false);
      const r = await downloadHistoryAction(brand);
      if (r.ok) setHistory(r.data);
    }, 2500);
  }

  type Picked = { key: string; header?: string };

  const asPicked = (): Picked[] => (s.columns ?? catalogue.filter((c) => c.on).map((c) => ({ key: c.key }))).map((c) => ({ ...c }));

  function toggleColumn(key: string) {
    const current = asPicked();
    const i = current.findIndex((c) => c.key === key);
    const next = i >= 0 ? current.filter((c) => c.key !== key) : [...current, { key }];
    set("columns", next.length ? next : []);
  }

  function move(key: string, by: number) {
    const current = asPicked();
    const i = current.findIndex((c) => c.key === key);
    const j = i + by;
    if (i < 0 || j < 0 || j >= current.length) return;
    [current[i], current[j]] = [current[j], current[i]];
    set("columns", current);
  }

  function rename(key: string, header: string) {
    const current = asPicked();
    const i = current.findIndex((c) => c.key === key);
    if (i < 0) return;
    current[i] = header.trim() ? { key, header: header.trim() } : { key };
    set("columns", current);
  }

  const groups = useMemo(() => {
    const by = new Map<string, ColumnDef[]>();
    for (const c of catalogue) { const g = by.get(c.group) ?? []; g.push(c); by.set(c.group, g); }
    return [...by.entries()];
  }, [catalogue]);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="grid gap-4">
        <Card>
          <CardHeader title="What to download" description="The template decides what each row is and which columns you get. Everything else only decides which rows get in." />
          <CardBody className="grid gap-4">
            <Field label="Template" hint={`${t.row} — ${t.description}`}>
              <Select value={s.template} onChange={(e) => setS((x) => ({ ...x, template: templateById(e.target.value).id, columns: null, columnSet: null }))}>
                {TEMPLATES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </Select>
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Date range">
                <Select value={preset || ""} onChange={(e) => {
                  const r = presetRange(e.target.value);
                  if (r) setS((x) => ({ ...x, from: r.from, to: r.to }));
                  else if (!e.target.value) setS((x) => ({ ...x, from: null, to: null, fromTime: null, toTime: null }));
                }}>
                  <option value="">All time</option>
                  {DATE_PRESETS.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
                  <option value="custom">Custom…</option>
                </Select>
              </Field>
              <Field label="Rows at most" hint={`Up to ${MAX_ROWS.toLocaleString("en-IN")}. A file that hits the cap says so on its About sheet.`}>
                <Input type="number" min={1} max={MAX_ROWS} value={s.limit}
                  onChange={(e) => set("limit", Math.min(MAX_ROWS, Math.max(1, Number(e.target.value) || DEFAULT_ROWS)))} />
              </Field>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="From"><Input type="date" value={s.from ?? ""} onChange={(e) => set("from", e.target.value || null)} /></Field>
              <Field label="From time"><Input type="time" value={s.fromTime ?? ""} onChange={(e) => set("fromTime", e.target.value || null)} /></Field>
              <Field label="To"><Input type="date" value={s.to ?? ""} onChange={(e) => set("to", e.target.value || null)} /></Field>
              <Field label="To time"><Input type="time" value={s.toTime ?? ""} onChange={(e) => set("toTime", e.target.value || null)} /></Field>
            </div>

            {has("dateBasis") && (
              <Field label="Count the dates by"
                hint={s.dateBasis === "activity"
                  ? "Latest activity counts an old ticket that saw a new reply this period, so monthly totals come out too high."
                  : "Ticket creation date — the honest basis for “how many came in”."}>
                <Select value={s.dateBasis} onChange={(e) => set("dateBasis", e.target.value as DownloadSpec["dateBasis"])}>
                  <option value="created">Ticket creation date</option>
                  <option value="activity">Latest activity on the ticket</option>
                </Select>
              </Field>
            )}

            {has("carried") && s.inbox && Object.keys(s.inbox).length > 0 && (
              <Field label="Carried from the list" hint="Filters the toolbar brought over. Remove one and the file widens to match.">
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(s.inbox).map(([k, v]) => (
                    <button key={k} type="button" title="Remove this filter"
                      className="flex items-center gap-1 rounded-full border border-brand bg-brand-soft px-2.5 py-1 text-[12.5px] text-text"
                      onClick={() => setS((x) => {
                        const next = { ...(x.inbox ?? {}) };
                        delete next[k];
                        return { ...x, inbox: Object.keys(next).length ? next : null };
                      })}>
                      {inboxFilterLabel(k)}: {v}<X className="size-3" />
                    </button>
                  ))}
                </div>
              </Field>
            )}

            {has("scope") && (
              <Field label="Profiles" hint="Clusters, topics and individual accounts. Empty means everything in the brand.">
                <ScopePicker options={scope} value={scopeValue} onChange={setScopeValue} sync={false} />
              </Field>
            )}

            {has("media") && (
              <Field label="Media type"><Chips options={MEDIA_TYPES.map((m) => [m.id, m.label] as [string, string])} value={s.media} onChange={(v) => set("media", v)} /></Field>
            )}

            {has("status") && (
              <Field label="Ticket status"><Chips options={CRM_STATUSES.map((x) => [x.id, x.label] as [string, string])} value={s.status} onChange={(v) => set("status", v)} /></Field>
            )}

            {has("search") && (
              <Field label="Search within" hint="Keyword, author or subject. Same syntax as the inbox search box.">
                <Input value={s.q ?? ""} onChange={(e) => set("q", e.target.value || null)} placeholder="hostel fees" />
              </Field>
            )}

            {has("mentionKind") && (
              <Field label="Mentions to keep">
                <Select value={s.mentionKind} onChange={(e) => set("mentionKind", e.target.value as DownloadSpec["mentionKind"])}>
                  <option value="all">All mentions</option>
                  <option value="ticket">Only those that became tickets</option>
                  <option value="non_ticket">Only those that did not</option>
                </Select>
              </Field>
            )}

            {has("actionType") && (
              <Field label="Action type"><Chips options={ACTION_TYPES} value={s.actionType} onChange={(v) => set("actionType", v)} /></Field>
            )}

            {has("postType") && (
              <Field label="Post status"><Chips options={POST_TYPES} value={s.postType} onChange={(v) => set("postType", v)} /></Field>
            )}

            <div className="grid gap-2 border-t border-border pt-3">
              {has("workflow") && (
                <label className="flex items-start gap-2 text-[13px]">
                  <Checkbox checked={s.includeWorkflow} onChange={(e) => set("includeWorkflow", e.target.checked)} />
                  <span><span className="text-text">Include workflow columns</span>
                    <span className="block text-text-3">Who it was assigned to, when it was answered and both turnaround clocks. Columns, not rows.</span></span>
                </label>
              )}
              {has("irrelevant") && (
                <label className="flex items-start gap-2 text-[13px]">
                  <Checkbox checked={s.includeIrrelevant} onChange={(e) => set("includeIrrelevant", e.target.checked)} />
                  <span><span className="text-text">Include rows marked irrelevant</span>
                    <span className="block text-text-3">Spam and ignored conversations. Left out by default, which is why a default export is smaller than the real total.</span></span>
                </label>
              )}
            </div>

            {has("separator") && (
              <Field label="Split into tabs by" hint="One tab per value instead of one long sheet. Excel only.">
                <Select value={s.separator} onChange={(e) => set("separator", e.target.value as DownloadSpec["separator"])}>
                  <option value="none">Do not split</option>
                  <option value="profile">Profile</option>
                  <option value="media">Media type</option>
                  <option value="status">Status</option>
                  <option value="assignee">Assigned to</option>
                </Select>
              </Field>
            )}

            <Field label="File format" hint={t.parts ? "This template writes three sheets, so it needs Excel." : undefined}>
              <Select value={t.parts ? "xlsx" : s.format} disabled={!!t.parts} onChange={(e) => set("format", e.target.value as DownloadSpec["format"])}>
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="csv">CSV (.csv)</option>
              </Select>
            </Field>
          </CardBody>
        </Card>

        {t.customisable && (
          <Card>
            <CardHeader
              title="Columns"
              description={`${picked.length} columns, in this order. Untick what you do not need, rename a heading, or save the set for next time.`}
              actions={<Button variant="ghost" size="sm" onClick={() => setOpen((o) => !o)}>{open ? "Hide" : "Choose columns"}</Button>}
            />
            {open && (
              <CardBody className="grid gap-4">
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Saved set" className="min-w-[200px]">
                    <Select value={s.columnSet ?? ""} onChange={(e) => {
                      const found = savedSets.find((x) => x.id === e.target.value);
                      setS((x) => ({ ...x, columnSet: found?.name ?? null, columns: found ? found.columns : null }));
                    }}>
                      <option value="">The template's default set</option>
                      {savedSets.filter((x) => x.template === s.template).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </Select>
                  </Field>
                  <Input className="max-w-[200px]" placeholder="Name this set" value={setName} onChange={(e) => setSetName(e.target.value)} />
                  <Button size="sm" disabled={!setName.trim() || busy} onClick={() => start(async () => {
                    const r = await saveColumnSetAction(brand, { name: setName, template: s.template, columns: picked.map((c) => ({ key: c.key, header: c.header })) });
                    if (!r.ok) return toast(r.error, "critical");
                    toast(`Saved “${setName}”.`);
                    setSavedSets((xs) => [...xs.filter((x) => !(x.template === s.template && x.name.toLowerCase() === setName.trim().toLowerCase())),
                      { id: r.data, name: setName.trim(), template: s.template, columns: picked.map((c) => ({ key: c.key, header: c.header })), shared: true, createdBy: null, createdByName: null, updatedAt: new Date().toISOString() }]);
                    setS((x) => ({ ...x, columnSet: setName.trim() }));
                    setSetName("");
                  })}>Save set</Button>
                  <Button variant="ghost" size="sm" onClick={() => setS((x) => ({ ...x, columns: null, columnSet: null }))}>Reset to default</Button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {groups.map(([g, cols]) => (
                    <div key={g} className="rounded-md border border-border p-2">
                      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-text-3">{g}</div>
                      <div className="grid gap-1">
                        {cols.map((c) => (
                          <label key={c.key} className="flex items-center gap-2 text-[12.5px]">
                            <Checkbox checked={chosenKeys.has(c.key)} onChange={() => toggleColumn(c.key)} />
                            <span className="text-text-2">{c.header}</span>
                            {c.workflow && <Badge tone="info">workflow</Badge>}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <MiniTable
                  columns={[{ header: "#" }, { header: "Heading in the file" }, { header: "Column" }, { header: "" }]}
                  rows={picked.map((c, i) => [
                    i + 1,
                    <Input key="h" className="h-7 text-[12.5px]" value={headers[i] ?? c.header} onChange={(e) => rename(c.key, e.target.value)} />,
                    <span key="s" className="text-text-3">{c.group} · {c.key}</span>,
                    <span key="m" className="flex gap-1">
                      <button type="button" className="text-text-3 hover:text-text" onClick={() => move(c.key, -1)} aria-label="Move up"><ChevronUp className="size-3.5" /></button>
                      <button type="button" className="text-text-3 hover:text-text" onClick={() => move(c.key, 1)} aria-label="Move down"><ChevronDown className="size-3.5" /></button>
                    </span>,
                  ])}
                />
              </CardBody>
            )}
          </Card>
        )}

        <Card>
          <CardHeader title="Recent downloads" description={everyone ? "Everything taken out of this brand." : "Your own downloads."} />
          <CardBody>
            {history.length === 0
              ? <p className="text-[13px] text-text-3">Nothing downloaded yet.</p>
              : (
                <MiniTable
                  columns={[{ header: "When" }, { header: "By" }, { header: "What" }, { header: "Rows", align: "right" }, { header: "" }]}
                  rows={history.flatMap((r) => {
                    const row = [
                      new Date(r.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }),
                      r.by,
                      <span key="w" className="flex items-center gap-1.5">
                        {templateById(r.template).label}
                        {r.error ? <Badge tone="critical">failed</Badge> : r.truncated ? <Badge tone="warning">cut</Badge> : null}
                      </span>,
                      r.error ? "—" : r.rows.toLocaleString("en-IN"),
                      <span key="i" className="flex gap-2">
                        <button type="button" className="text-text-3 hover:text-text" aria-label="Filters behind this file" onClick={() => setShowInfo(showInfo === r.id ? null : r.id)}>
                          <Info className="size-3.5" />
                        </button>
                        <button type="button" className="text-link hover:underline" onClick={() => { setS(r.spec); toast("Filters loaded. Download again when ready."); }}>Repeat</button>
                      </span>,
                    ];
                    if (showInfo !== r.id) return [row];
                    return [row, [
                      "",
                      "",
                      <dl key="d" className="grid gap-0.5 py-1 text-[12px]">
                        {describeSpec(r.spec, {}).map(([k, v]) => (
                          <div key={k} className="flex gap-2"><dt className="min-w-[140px] text-text-3">{k}</dt><dd className="text-text-2">{v}</dd></div>
                        ))}
                        {r.error ? <div className="flex gap-2"><dt className="min-w-[140px] text-text-3">Error</dt><dd className="text-critical-ink">{r.error}</dd></div> : null}
                      </dl>,
                      "",
                      "",
                    ]];
                  })}
                />
              )}
          </CardBody>
        </Card>
      </div>

      <div className="grid content-start gap-4">
        <Card>
          <CardHeader title="This download" />
          <CardBody className="grid gap-3">
            <dl className="grid gap-1 text-[12.5px]">
              {about.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[110px_minmax(0,1fr)] gap-2">
                  <dt className="text-text-3">{k}</dt><dd className="text-text-2">{v}</dd>
                </div>
              ))}
            </dl>
            <Button variant="primary" disabled={!canDownload || downloading} onClick={download}>
              {downloading ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              {downloading ? "Building the file…" : "Download"}
            </Button>
            {!canDownload && <p className="text-[12.5px] text-text-3">You do not have the right to download data from this brand.</p>}
            {!everyone && canDownload && (
              <p className="text-[12.5px] text-text-3">Your downloads cover your own tickets only. An admin can grant “Download anybody's work”.</p>
            )}
          </CardBody>
        </Card>

        {dropped.length > 0 && (
          <Callout tone="warning" title="Some list filters could not come along">
            <p className="text-[12.5px]">This form has no control for {dropped.map((k) => inboxFilterLabel(k)).join(", ")}, so the file will be wider than the list you started from. Use the toolbar&rsquo;s own &ldquo;Export matching tickets&rdquo; if you need exactly what was on screen.</p>
          </Callout>
        )}

        <Callout tone="info" title="Before you treat a file as the archive">
          <ul className="ml-4 list-disc space-y-1 text-[12.5px]">
            <li><b>Tickets alone lose the conversation.</b> Use <i>Complete archive</i>, or take Tickets, Messages and Ticket activity for the same dates — they join on Ticket&nbsp;Id, and Messages carries Message&nbsp;Id and Post&nbsp;Id.</li>
            <li><b>Defaults leave rows out.</b> Rows marked irrelevant are off unless you tick them.</li>
            <li><b>For monthly volumes keep “Ticket creation date”.</b> Counting by latest activity pulls in older tickets that saw a new reply.</li>
          </ul>
        </Callout>

        {savedSets.length > 0 && (
          <Card>
            <CardHeader title="Saved column sets" />
            <CardBody className="grid gap-1">
              {savedSets.map((x) => (
                <div key={x.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="text-text-2">{x.name} <span className="text-text-3">· {templateById(x.template).label} · {x.columns.length} columns</span></span>
                  <button type="button" className="text-text-3 hover:text-critical-ink" aria-label={`Delete ${x.name}`} disabled={busy}
                    onClick={() => start(async () => {
                      const r = await deleteColumnSetAction(brand, x.id);
                      if (!r.ok) return toast(r.error, "critical");
                      setSavedSets((xs) => xs.filter((y) => y.id !== x.id));
                    })}><Trash2 className="size-3.5" /></button>
                </div>
              ))}
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}

export { EMPTY_SPEC, parseSpec };
