import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

const get = (o: Record<string, string>) => (k: string) => o[k];

test("the ticket template's default columns are exactly the inbox export's, in order", async () => {
  const { ticketColumns, resolveColumns, headerRow } = await import("../src/lib/cx/download/templates");
  const cols = resolveColumns(ticketColumns(), { includeWorkflow: true });
  const head = headerRow(cols);
  // A download taken here and one taken from the inbox toolbar must agree, or two files of "the same" tickets
  // disagree about what a column means.
  assert.deepEqual(head.slice(0, 6), ["Ticket #", "Subject", "Link", "Status", "Priority", "Severity"]);
  assert.ok(head.includes("Assignee"), "workflow columns in by default");
  const plain = headerRow(resolveColumns(ticketColumns(), { includeWorkflow: false }));
  assert.ok(!plain.includes("Assignee"), "includeWorkflow: false drops the assignment block");
  assert.ok(plain.includes("Ticket #") && plain.includes("Subject"), "and keeps what came in");
  // Join keys are offered but off, which is exactly the risk the download centre warns about.
  assert.ok(!head.includes("Ticket Id"), "ticket_id is off by default");
  assert.ok(ticketColumns().some((c) => c.key === "ticket_id" && !c.on));
});

test("messages carry the join keys a real archive needs, off by default", async () => {
  const { messageColumns } = await import("../src/lib/cx/download/templates");
  const byKey = new Map(messageColumns({ levels: 3 }).map((c) => [c.key, c]));
  for (const k of ["ticket_id", "message_id", "post_id"]) {
    assert.ok(byKey.has(k), `${k} is offered`);
    assert.equal(byKey.get(k)!.on, false, `${k} is off by default`);
  }
  assert.ok(byKey.has("cls3") && !byKey.has("cls4"), "classification columns follow the brand's depth");
});

test("a repeated heading is numbered, so two columns never collide in Excel", async () => {
  const { headerRow } = await import("../src/lib/cx/download/templates");
  const h = headerRow([
    { key: "a", header: "Status", group: "g", on: true },
    { key: "b", header: "Status", group: "g", on: true },
    { key: "c", header: "Other", group: "g", on: true },
  ]);
  assert.deepEqual(h, ["Status", "Status (2)", "Other"]);
});

test("a spec survives the round trip through the download link", async () => {
  const { EMPTY_SPEC, parseSpec, specToParams } = await import("../src/lib/cx/download/spec");
  const spec = {
    ...EMPTY_SPEC, template: "messages" as const, from: "2026-11-01", to: "2026-11-30", fromTime: "09:30", toTime: "18:00",
    media: ["x", "facebook_posts"], q: "hostel", includeWorkflow: false, includeIrrelevant: true,
    mentionKind: "non_ticket" as const, separator: "profile" as const, columns: [{ key: "body" }, { key: "ticket_id", header: "Ticket" }],
    format: "csv" as const, limit: 1234,
  };
  const p = specToParams(spec, "brand-1");
  const back = parseSpec((k) => p.get(k) ?? undefined);
  assert.equal(p.get("brand"), "brand-1");
  for (const k of ["template", "from", "to", "fromTime", "toTime", "q", "includeWorkflow", "includeIrrelevant", "mentionKind", "separator", "format", "limit"] as const) {
    assert.deepEqual(back[k], spec[k], k);
  }
  assert.deepEqual(back.media, spec.media);
  assert.deepEqual(back.columns, spec.columns);
  // Defaults, and nothing invented from junk.
  const junk = parseSpec(get({ template: "nope", dateBasis: "whenever", limit: "-5", separator: "sideways" }));
  assert.equal(junk.template, "tickets");
  assert.equal(junk.dateBasis, "created", "the honest basis is the default");
  assert.equal(junk.separator, "none");
  assert.ok(junk.limit > 0);
});

test("the file's About sheet states the two things that make an export misleading", async () => {
  const { describeSpec, EMPTY_SPEC } = await import("../src/lib/cx/download/spec");
  const d = new Map(describeSpec(EMPTY_SPEC));
  assert.match(d.get("Dates counted by") ?? "", /creation date/i);
  assert.match(d.get("Rows marked irrelevant") ?? "", /Left out/);
  const activity = new Map(describeSpec({ ...EMPTY_SPEC, dateBasis: "activity" }));
  assert.match(activity.get("Dates counted by") ?? "", /older tickets/i);
});

test("splitting into tabs loses no row and names tabs Excel will accept", async () => {
  const { splitRows, sheetName } = await import("../src/lib/cx/download/run");
  const rows = [["Ticket #", "Profile"], [1, "PU Main"], [2, ""], [3, "PU Main"], [4, "LPU/Amity?"]];
  const tabs = splitRows(rows, "Profile");
  assert.equal(tabs.reduce((n, t) => n + t.rows.length - 1, 0), 4, "every row lands in exactly one tab");
  assert.ok(tabs.every((t) => t.rows[0][0] === "Ticket #"), "each tab keeps the header");
  assert.ok(tabs.some((t) => t.name === "Not set"), "a blank value is its own tab, not a dropped row");
  assert.ok(tabs.every((t) => t.name.length <= 31 && !/[:\\/?*[\]]/.test(t.name)));
  assert.deepEqual(splitRows(rows, "Nothing like this"), [], "an unknown column means do not split");
  const used = new Set<string>();
  assert.equal(sheetName("a".repeat(60), used).length, 31);
  assert.notEqual(sheetName("x", used), sheetName("x", used), "two tabs never share a name");
});

test("a download reads the brand's tickets, and only what the person may take", async () => {
  const { query } = await import("../src/lib/db");
  const { runDownload } = await import("../src/lib/cx/download/run");
  const { EMPTY_SPEC } = await import("../src/lib/cx/download/spec");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), a1 = await user("Asha"), a2 = await user("Ravi");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Download test',$3)", [pid, owner, `d-${tag}.test`]);
  try {
    for (const u of [a1, a2]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    const tickets: string[] = [];
    let n = 0;
    for (const who of [a1, a1, a2, null]) {
      const id = randomUUID();
      tickets.push(id);
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id) VALUES($1,$2,$3,$4,'open','email',$5)",
        [id, pid, ++n, `Subject ${n}`, who]);
    }
    await query("INSERT INTO cx_messages(id,ticket_id,direction,body,author_name) VALUES($1,$2,'in','Where is the hostel list?','Parent')", [randomUUID(), tickets[0]]);

    const base = { userId: owner, userName: "owner", brandName: "Download test" };
    const all = await runDownload(pid, { ...EMPTY_SPEC }, { ...base, everyone: true });
    const sheet = all.sheets[0];
    assert.equal(sheet.rows.length - 1, 4, "every ticket in the brand");
    assert.equal(all.rows, 4);
    assert.equal(all.truncated, false);
    const about = new Map(all.about);
    assert.equal(about.get("Rows in this file"), "4");
    assert.equal(about.get("Who the rows cover"), "Everyone in the brand");
    assert.match(about.get("Complete") ?? "", /^Yes/);
    assert.equal(all.sheets.at(-1)!.name, "About this file", "the filters travel with the file");

    // Without export_all a download holds only the person's own tickets (AG-010).
    const mine = await runDownload(pid, { ...EMPTY_SPEC }, { ...base, userId: a1, userName: "Asha", everyone: false });
    assert.equal(mine.sheets[0].rows.length - 1, 2);
    assert.equal(new Map(mine.about).get("Who the rows cover"), "Only the person who downloaded it");

    // Messages: the ticket's own message, with the join keys when asked for.
    const msgs = await runDownload(pid, { ...EMPTY_SPEC, template: "messages", columns: [{ key: "body" }, { key: "ticket_id" }] }, { ...base, everyone: true });
    assert.deepEqual(msgs.sheets[0].rows[0], ["Text", "Ticket Id"]);
    assert.equal(msgs.sheets[0].rows[1][0], "Where is the hostel list?");
    assert.equal(msgs.sheets[0].rows[1][1], tickets[0]);

    // The archive writes the three sheets that together hold a conversation.
    const archive = await runDownload(pid, { ...EMPTY_SPEC, template: "archive" }, { ...base, everyone: true });
    assert.deepEqual(archive.sheets.map((s) => s.name), ["Tickets", "Messages", "Ticket activity", "About this file"]);

    // A cut file says so rather than passing for the whole inbox (TQ-008).
    const cut = await runDownload(pid, { ...EMPTY_SPEC, limit: 2 }, { ...base, everyone: true });
    assert.equal(cut.rows, 2);
    assert.equal(cut.truncated, true);
    assert.match(new Map(cut.about).get("Complete") ?? "", /^No/);
    assert.match(cut.filename, /first-2/);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, a1, a2]]);
  }
});

test("counting by creation date and by latest activity give different months, as the warning says", async () => {
  const { query } = await import("../src/lib/db");
  const { listTickets } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'owner','x')", [owner, `o-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Basis test',$3)", [pid, owner, `b-${tag}.test`]);
  try {
    // One ticket from two months ago that was touched today, one created today.
    await query(`INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,created_at,updated_at)
                 VALUES($1,$2,1,'old','open','email', now() - interval '70 days', now())`, [randomUUID(), pid]);
    await query(`INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,created_at,updated_at)
                 VALUES($1,$2,2,'new','open','email', now(), now())`, [randomUUID(), pid]);
    const day = (d: Date) => d.toISOString().slice(0, 10);
    const from = day(new Date(Date.now() - 7 * 864e5)), to = day(new Date(Date.now() + 864e5));
    const created = await listTickets(pid, owner, { view: "all", from, to }, 50);
    const activity = await listTickets(pid, owner, { view: "all", from, to, dateBasis: "activity" }, 50);
    assert.deepEqual(created.map((t) => t.subject), ["new"], "creation date counts what came in");
    assert.equal(activity.length, 2, "latest activity drags the old ticket into this period");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});

test("saved column sets round-trip, and the history records what a download held", async () => {
  const { query } = await import("../src/lib/db");
  const { listColumnSets, saveColumnSet, deleteColumnSet, recordRun, listRuns } = await import("../src/lib/cx/download/store");
  const { EMPTY_SPEC } = await import("../src/lib/cx/download/spec");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `s-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Sets test',$3)", [pid, owner, `s-${tag}.test`]);
  try {
    const id = await saveColumnSet(pid, owner, { name: "Monthly volumes", template: "tickets", columns: [{ key: "number" }, { key: "subject", header: "What they asked" }] });
    const sets = await listColumnSets(pid, "tickets");
    assert.equal(sets.length, 1);
    assert.equal(sets[0].name, "Monthly volumes");
    assert.deepEqual(sets[0].columns, [{ key: "number" }, { key: "subject", header: "What they asked" }]);
    // Saving the same name again updates it instead of leaving two sets with one name.
    await saveColumnSet(pid, owner, { name: "monthly volumes", template: "tickets", columns: [{ key: "number" }] });
    assert.equal((await listColumnSets(pid, "tickets")).length, 1);
    await deleteColumnSet(pid, id);
    assert.equal((await listColumnSets(pid, "tickets")).length, 0);

    const spec = { ...EMPTY_SPEC, template: "messages" as const, from: "2026-12-01", to: "2026-12-26", includeIrrelevant: true, q: "fees" };
    await recordRun(pid, owner, { spec, filename: "messages-2026-12-26", rows: 120, total: null, truncated: false, everyone: true, ms: 42 });
    await recordRun(pid, owner, { spec, filename: "", rows: 0, total: null, truncated: false, everyone: true, ms: 7, error: "Nope" });
    const runs = await listRuns(pid, {});
    assert.equal(runs.length, 2, "a failed attempt is history too");
    const okRun = runs.find((r) => !r.error)!;
    assert.equal(okRun.rows, 120);
    assert.equal(okRun.by, "Owner");
    // The stored spec reads back exactly, so the info button shows the real filters months later.
    assert.equal(okRun.spec.template, "messages");
    assert.equal(okRun.spec.q, "fees");
    assert.equal(okRun.spec.includeIrrelevant, true);
    assert.equal(okRun.spec.from, "2026-12-01");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});

test("every template returns its own rows, with no query failing quietly", async () => {
  const { query } = await import("../src/lib/db");
  const { runDownload } = await import("../src/lib/cx/download/run");
  const { EMPTY_SPEC } = await import("../src/lib/cx/download/spec");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `t-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Templates test',$3)", [pid, owner, `t-${tag}.test`]);
  try {
    const ticket = randomUUID(), message = randomUUID(), topic = randomUUID(), survey = randomUUID();
    await query("INSERT INTO cx_topics(id,project_id,name,kind) VALUES($1,$2,'PU brand','brand')", [topic, pid]);
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind) VALUES($1,$2,1,'Hostel fees','open','instagram')", [ticket, pid]);
    await query("INSERT INTO cx_messages(id,ticket_id,direction,body,author_name) VALUES($1,$2,'in','Fees for the new year?','Parent')", [message, ticket]);
    await query("INSERT INTO cx_ops_bookmarks(id,project_id,user_id,ticket_id,note) VALUES($1,$2,$3,$4,'Check with accounts')", [randomUUID(), pid, owner, ticket]);
    await query("INSERT INTO cx_ops_tasks(id,project_id,number,title,status,assignee_id,ticket_id) VALUES($1,$2,7,'Call the parent','open',$3,$4)", [randomUUID(), pid, owner, ticket]);
    await query("INSERT INTO cx_mentions(id,project_id,topic_id,source,external_id,body,author,status) VALUES($1,$2,$3,'instagram',$4,'Great campus','someone','new')", [randomUUID(), pid, topic, `ext-${tag}`]);
    await query("INSERT INTO cx_surveys(id,project_id,name,kind) VALUES($1,$2,'Post-reply CSAT','csat')", [survey, pid]);
    await query("INSERT INTO cx_survey_responses(id,survey_id,project_id,ticket_id,score,comment) VALUES($1,$2,$3,$4,5,'Quick reply')", [randomUUID(), survey, pid, ticket]);
    await query("INSERT INTO cx_pub_posts(id,project_id,title,body,status,channels,author_id,published_at) VALUES($1,$2,'Admissions open','Apply now','published','[\"instagram\"]'::jsonb,$3,now())", [randomUUID(), pid, owner]);

    const base = { userId: owner, userName: "Owner", brandName: "Templates test", everyone: true };
    for (const template of ["tickets", "messages", "activity", "mentions", "bookmarks", "tasks", "csat", "posts"] as const) {
      const r = await runDownload(pid, { ...EMPTY_SPEC, template }, base);
      const sheet = r.sheets[0];
      assert.ok(sheet.rows[0].length > 3, `${template}: a real header`);
      if (template !== "activity") assert.ok(sheet.rows.length > 1, `${template}: the seeded row is in the file, not swallowed by a failed query`);
    }

    // Spot-check that each template's rows are its own kind of thing, not tickets wearing a different heading.
    const tasks = await runDownload(pid, { ...EMPTY_SPEC, template: "tasks" }, base);
    assert.equal(tasks.sheets[0].rows[1][1], "Call the parent");
    const marks = await runDownload(pid, { ...EMPTY_SPEC, template: "bookmarks" }, base);
    assert.ok(marks.sheets[0].rows[1].includes("Check with accounts"));
    const csat = await runDownload(pid, { ...EMPTY_SPEC, template: "csat" }, base);
    assert.ok(csat.sheets[0].rows[1].includes("Quick reply"));
    const posts = await runDownload(pid, { ...EMPTY_SPEC, template: "posts" }, base);
    assert.ok(posts.sheets[0].rows[1].includes("instagram"), "a post records the networks it went to");
    const mentions = await runDownload(pid, { ...EMPTY_SPEC, template: "mentions" }, base);
    assert.ok(mentions.sheets[0].rows[1].includes("Great campus"));
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});

test("classification columns carry the labels the brand set up, one per level", async () => {
  const { query } = await import("../src/lib/db");
  const { classificationLabels, ticketColumnCatalogue } = await import("../src/lib/cx/download/rows-tickets");
  const { runDownload } = await import("../src/lib/cx/download/run");
  const { EMPTY_SPEC } = await import("../src/lib/cx/download/spec");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `c-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Classify test',$3)", [pid, owner, `c-${tag}.test`]);
  try {
    const l1 = randomUUID(), l2 = randomUUID();
    await query("INSERT INTO cx_admin_classifications(id,project_id,parent_id,label,level) VALUES($1,$2,NULL,'Admissions',1)", [l1, pid]);
    await query("INSERT INTO cx_admin_classifications(id,project_id,parent_id,label,level) VALUES($1,$2,$3,'Fees',2)", [l2, pid, l1]);
    const ticket = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind) VALUES($1,$2,1,'Fees','open','email')", [ticket, pid]);
    await query("INSERT INTO cx_admin_ticket_fields(ticket_id,project_id,classification_ids) VALUES($1,$2,$3::jsonb)",
      [ticket, pid, JSON.stringify([l1, l2])]);

    assert.deepEqual((await classificationLabels(pid, [ticket])).get(ticket), ["Admissions", "Fees"]);
    // The catalogue offers one column per level the brand actually has.
    const cat = await ticketColumnCatalogue(pid);
    assert.ok(cat.some((c) => c.key === "cls1") && cat.some((c) => c.key === "cls2") && !cat.some((c) => c.key === "cls3"));

    const r = await runDownload(pid, { ...EMPTY_SPEC, columns: [{ key: "number" }, { key: "cls1" }, { key: "cls2" }] },
      { userId: owner, userName: "Owner", brandName: "Classify test", everyone: true });
    assert.deepEqual(r.sheets[0].rows[1], [1, "Admissions", "Fees"]);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});

test("a toolbar link carries the list's filters and names the ones it cannot", async () => {
  const { fromInboxQuery, parseSpec } = await import("../src/lib/cx/download/spec");
  const q = new URLSearchParams({
    brand: "b1", view: "open", from: "2026-12-01 09:30", to: "2026-12-26 18:00", q: "hostel",
    media: "x,facebook_posts", status: "open,pending", channel: "instagram", priority: "urgent",
    tag: "fees", severity: "high", assignee: "u-1", sort: "latest", page: "2", t: "x", wobble: "1",
  }).toString();
  const { params, dropped } = fromInboxQuery(q, "b1");
  const s = parseSpec((k) => params.get(k) ?? undefined);
  assert.equal(s.template, "tickets");
  // The date and its time arrive in one value on the list and must come apart for the form.
  assert.deepEqual([s.from, s.fromTime, s.to, s.toTime], ["2026-12-01", "09:30", "2026-12-26", "18:00"]);
  assert.equal(s.q, "hostel");
  assert.deepEqual(s.media, ["x", "facebook_posts"]);
  assert.deepEqual(s.status, ["open", "pending"]);
  // Filters with no control of their own ride along instead of being dropped and widening the file.
  assert.deepEqual(s.inbox, { view: "open", channel: "instagram", priority: "urgent", tag: "fees", severity: "high", assignee: "u-1" });
  // Paging, sort and the open-ticket parameters are not filters; an unknown key is reported, never passed on.
  assert.deepEqual(dropped, ["wobble"]);
  assert.ok(!("wobble" in (s.inbox ?? {})));

  // From Queued Tickets the file is the queue, not the whole inbox.
  const queued = fromInboxQuery(new URLSearchParams({ brand: "b1", view: "queued" }).toString(), "b1", { queue: true });
  assert.equal(parseSpec((k) => queued.params.get(k) ?? undefined).inbox?.view, "queued");
  // "All time" on the list means no date filter, not a date of "all".
  const allTime = fromInboxQuery(new URLSearchParams({ brand: "b1", from: "all" }).toString(), "b1");
  assert.equal(parseSpec((k) => allTime.params.get(k) ?? undefined).from, null);
});

test("carried filters narrow the file, and only on the template that can honour them", async () => {
  const { query } = await import("../src/lib/db");
  const { runDownload, ticketFiltersOf } = await import("../src/lib/cx/download/run");
  const { EMPTY_SPEC, parseSpec } = await import("../src/lib/cx/download/spec");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `k-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Carry test',$3)", [pid, owner, `k-${tag}.test`]);
  try {
    let n = 0;
    for (const [kind, priority] of [["instagram", "urgent"], ["instagram", "normal"], ["email", "urgent"]] as const) {
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,priority) VALUES($1,$2,$3,'s','open',$4,$5)",
        [randomUUID(), pid, ++n, kind, priority]);
    }
    const base = { userId: owner, userName: "Owner", brandName: "Carry test", everyone: true };
    const spec = { ...EMPTY_SPEC, inbox: { channel: "instagram", priority: "urgent" } };
    const r = await runDownload(pid, spec, base);
    assert.equal(r.sheets[0].rows.length - 1, 1, "both carried filters bite");
    assert.match(new Map(r.about).get("Carried from the list") ?? "", /Channel: instagram/);

    // Messages reads other tables, so it must not pretend the carried filters applied to it.
    const msgs = ticketFiltersOf({ ...spec, template: "messages" }, { ...base }, null);
    assert.equal(msgs.channel, undefined);

    // A crafted link cannot reach the ticket query with a key the whitelist does not name.
    const crafted = parseSpec((k) => (k === "inbox" ? JSON.stringify({ channel: "instagram", resolvedScope: "x", queueFor: "someone" }) : undefined));
    assert.deepEqual(crafted.inbox, { channel: "instagram" });

    // Without export_all the person's own scope still wins over anything carried.
    const mine = ticketFiltersOf({ ...spec, inbox: { assignee: "someone-else" } }, { ...base, everyone: false }, null);
    assert.equal(mine.assignee, owner);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});
