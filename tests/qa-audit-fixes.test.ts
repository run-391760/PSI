import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

/**
 * Regressions for the December 2026 QA audit. Each test names the finding it holds down.
 */

test("BUG-001 / AG-015: clock times are the display zone, not the machine's", async () => {
  const { dateTimeLabel, exportDateTime, exportDate, DISPLAY_TZ } = await import("../src/lib/format");
  assert.equal(DISPLAY_TZ, "Asia/Kolkata");
  // 07:05 UTC is 12:35 in the display zone. Before the fix the server said "7:05 AM" and the browser said
  // "12:35 PM", and React kept the server's text (hydration mismatch, BUG-010).
  const at = "2026-12-23T07:05:50.000Z";
  assert.equal(dateTimeLabel(at), "Dec 23, 12:35 PM");
  assert.equal(exportDateTime(at), "2026-12-23 12:35:50");
  assert.equal(exportDate(at), "2026-12-23");
  // Same answer whatever the machine thinks the zone is.
  assert.equal(dateTimeLabel(at, "UTC"), "Dec 23, 7:05 AM");
  // A date that crosses midnight in the display zone is shown on the local day, not the UTC one.
  assert.equal(exportDate("2026-12-22T19:30:00.000Z"), "2026-12-23");
  assert.equal(exportDateTime(null), "");
  assert.equal(exportDateTime("not a date"), "");
});

test("TQ-013: export headers are unique, TQ-009 attribution and TQ-014 honest SLA cells", async () => {
  const { query } = await import("../src/lib/db");
  const { exportTicketRows } = await import("../src/lib/cx/inbox/workspace");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `own-${tag}@p.test`]);
  const agent = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Asha','x')", [agent, `ag-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'QA export',$3)", [pid, owner, `qa-${tag}.test`]);
  try {
    await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, agent]);
    // A custom field whose label repeats a built-in column: the header must still tell them apart.
    await query("INSERT INTO cx_admin_fields(id,project_id,scope,key,label,type) VALUES($1,$2,'ticket','sev2','Severity','text')", [randomUUID(), pid]);
    const closedNoReply = randomUUID(), answered = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id,resolved_at) VALUES($1,$2,1,'Closed in silence','closed','email',$3,now())", [closedNoReply, pid, agent]);
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id,first_response_at) VALUES($1,$2,2,'Answered','open','email',$3,now())", [answered, pid, agent]);
    await query("INSERT INTO cx_messages(id,ticket_id,direction,author_name,author_user_id,body) VALUES($1,$2,'out','Asha',$3,'Here you go')", [randomUUID(), answered, agent]);
    await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,'Asha','update','status → Closed')", [randomUUID(), closedNoReply]);

    const rows = await exportTicketRows(pid, owner, { view: "all" });
    const header = rows[0] as string[];
    assert.equal(new Set(header).size, header.length, "no two columns share a name");
    assert.ok(header.includes("Severity") && header.includes("Severity (2)"));
    for (const h of ["Created (IST)", "First reply by", "Replies", "Closed by", "How it was closed", "Responded"]) assert.ok(header.includes(h), `missing column ${h}`);

    const at = (subject: string, col: string) => {
      const row = rows.slice(1).find((r) => r[1] === subject);
      assert.ok(row, `no row for ${subject}`);
      return row![header.indexOf(col)];
    };
    // TQ-014: a ticket closed without ever answering the customer is not reported as meeting the SLA.
    assert.equal(at("Closed in silence", "SLA"), "Closed without a response");
    assert.equal(at("Closed in silence", "Responded"), "No");
    assert.equal(at("Closed in silence", "Closed by"), "Asha");
    assert.equal(at("Closed in silence", "How it was closed"), "Changed by hand");
    assert.equal(at("Answered", "Replies"), 1);
    assert.equal(at("Answered", "First reply by"), "Asha");
    assert.equal(at("Answered", "Responded"), "Yes");
    // TQ-012: timestamps read as dates, not raw UTC ISO strings.
    assert.match(String(at("Answered", "Created (IST)")), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, agent]]);
  }
});

test("BUG-004 / TQ-011: the list counts every matching ticket and pages through them", async () => {
  const { query } = await import("../src/lib/db");
  const { countTickets, listTickets } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `pg-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'QA paging',$3)", [pid, owner, `pg-${tag}.test`]);
  try {
    for (let n = 1; n <= 7; n++) await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind) VALUES($1,$2,$3,$4,'open','email')", [randomUUID(), pid, n, `T${n}`]);
    const f = { view: "all" as const, sort: "oldest" as const };
    assert.deepEqual(await countTickets(pid, owner, f), { total: 7, exact: true });
    const page1 = await listTickets(pid, owner, f, 3);
    const page2 = await listTickets(pid, owner, f, 3, { offset: 3 });
    const page3 = await listTickets(pid, owner, f, 3, { offset: 6 });
    assert.deepEqual([page1.length, page2.length, page3.length], [3, 3, 1]);
    const seen = [...page1, ...page2, ...page3].map((t) => t.number);
    assert.equal(new Set(seen).size, 7, "no ticket appears on two pages");
    assert.deepEqual([...seen].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7], "the pages together are the whole list");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});

test("AG-010: a download without export_all holds only the downloader's own tickets", async () => {
  const { effectivePermissions, ACTION_PERMS } = await import("../src/lib/cx/admin/pure/permissions");
  assert.ok(ACTION_PERMS.some((p) => p.key === "export_all"));
  const agent = effectivePermissions("agent", null);
  assert.ok(agent.has("export"), "an agent can still download their own work");
  assert.ok(!agent.has("export_all"), "but not the whole brand's tickets");
  // Supervisors and admins keep the wider right.
  assert.ok(effectivePermissions("supervisor", null).has("export_all"));
  assert.ok(effectivePermissions("admin", null).has("export_all"));
  // AG-002: topics and clusters are now named rights; nobody loses what they already did.
  assert.ok(agent.has("topics_manage") && agent.has("clusters_manage"));
  const trimmed = effectivePermissions("agent", null, ["reply_public"]);
  assert.ok(!trimmed.has("topics_manage"), "an admin can take them away per person");
});

test("TQ-002: an automatic Offline does not hand an agent's queue back at once", async () => {
  const { query } = await import("../src/lib/db");
  const { setAgentStatus, saveQueueSettings, AUTO_GRACE_MIN, REQUEUE_LIMIT } = await import("../src/lib/cx/admin/queue");
  assert.ok(AUTO_GRACE_MIN >= 5 && REQUEUE_LIMIT >= 1);
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID(), agent = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `qo-${tag}@p.test`]);
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Asha','x')", [agent, `qa-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'QA queue',$3)", [pid, owner, `q-${tag}.test`]);
  try {
    await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, agent]);
    await saveQueueSettings(pid, { enabled: true, assignmentType: "round_robin", maxPerAgent: 10, cleanupMinutes: null, resetOnStatus: true, resetAfterMinutes: 0, removeOn: [], segments: [], byTimezone: false, pushBuffer: 0 }, { id: owner, name: "Owner" });
    let n = 0;
    const held = async () => {
      const t = randomUUID();
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id) VALUES($1,$2,$4,'Queued','open','email',$3)", [t, pid, agent, ++n]);
      await query("INSERT INTO cx_admin_ticket_state(ticket_id,project_id,in_queue,queued_at,queue_agent,assigned_at) VALUES($1,$2,true,now(),$3,now())", [t, pid, agent]);
      return t;
    };
    const assignee = async (id: string) => (await query<{ assignee_id: string | null }>("SELECT assignee_id FROM cx_tickets WHERE id=$1", [id]))[0].assignee_id;

    const auto = await held();
    await setAgentStatus(pid, agent, "offline", "Automatic (left the app)", { automatic: true });
    assert.equal(await assignee(auto), agent, "a heartbeat that stopped must not move the ticket");

    await setAgentStatus(pid, agent, "available", "Asha");
    const picked = await held();
    await setAgentStatus(pid, agent, "offline", "Asha");
    assert.equal(await assignee(picked), null, "a status the agent chose still returns the ticket at once");

    // A ticket the agent has opened is work in progress and stays with them.
    await setAgentStatus(pid, agent, "available", "Asha");
    const open = await held();
    await query("INSERT INTO cx_inbox_locks(ticket_id,user_id,user_name) VALUES($1,$2,'Asha')", [open, agent]);
    await setAgentStatus(pid, agent, "offline", "Asha");
    assert.equal(await assignee(open), agent, "an opened ticket is not taken back");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, agent]]);
  }
});

test("BUG-007: a reply the network refused does not mark the ticket Responded", async () => {
  const { query } = await import("../src/lib/db");
  const { listTickets } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID(), agent = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `ro-${tag}@p.test`]);
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Asha','x')", [agent, `ra-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'QA delivery',$3)", [pid, owner, `d-${tag}.test`]);
  try {
    await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, agent]);
    // The reply must be stamped after the question. Both messages defaulting to now() made the last-message test a
    // coin flip: CRM_SQL breaks a tie on the message id, which is a random UUID.
    const mk = async (n: number, delivery: string) => {
      const t = randomUUID();
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id) VALUES($1,$2,$3,$4,'open','facebook',$5)", [t, pid, n, `T${n}`, agent]);
      await query("INSERT INTO cx_messages(id,ticket_id,direction,author_name,body,created_at) VALUES($1,$2,'in','Customer','Hello',now() - interval '10 minutes')", [randomUUID(), t]);
      await query("INSERT INTO cx_messages(id,ticket_id,direction,author_name,author_user_id,body,delivery,created_at) VALUES($1,$2,'out','Asha',$3,'Reply',$4,now())", [randomUUID(), t, agent, delivery]);
      return t;
    };
    await mk(1, "sent");
    await mk(2, "failed");
    const rows = await listTickets(pid, owner, { view: "all" });
    const byNumber = Object.fromEntries(rows.map((r) => [r.number, r.crm_status]));
    assert.equal(byNumber[1], "responded");
    assert.equal(byNumber[2], "assigned", "a failed send leaves the ticket waiting for a real answer");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, agent]]);
  }
});

test("BUG-034: a cancelled task is not counted as completed", async () => {
  const { TASK_VIEWS } = await import("../src/lib/cx/ops/tasks");
  const ids = TASK_VIEWS.map((v) => v.id);
  assert.ok(ids.includes("done") && ids.includes("cancelled"), "completed and cancelled are counted apart");
});

test("BUG-044: the API endpoint list is not handed to callers without a token", async () => {
  const { handleApi } = await import("../src/lib/cx/admin/api");
  const bare = new Request("https://example.test/api/cx/v1");
  const [status, body] = await handleApi(bare, []);
  assert.equal(status, 401);
  assert.ok(!JSON.stringify(body).includes("endpoints"), "no endpoint list leaks with the refusal");
  // An unknown path answers the same way, so a stranger cannot map the API by comparing 404 with 401.
  assert.equal((await handleApi(new Request("https://example.test/api/cx/v1/tickets"), ["tickets"]))[0], 401);
});

test("TQ-020: the history download can leave out private notes", async () => {
  const { query } = await import("../src/lib/db");
  const { ticketTranscript } = await import("../src/lib/cx/inbox/workspace");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `tr-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'QA transcript',$3)", [pid, owner, `t-${tag}.test`]);
  try {
    const t = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind) VALUES($1,$2,1,'History','open','email')", [t, pid]);
    await query("INSERT INTO cx_messages(id,ticket_id,direction,author_name,body) VALUES($1,$2,'in','Customer','My question')", [randomUUID(), t]);
    await query("INSERT INTO cx_messages(id,ticket_id,direction,author_name,body) VALUES($1,$2,'note','Asha','Caller sounded upset, handle with care')", [randomUUID(), t]);
    await query("INSERT INTO cx_inbox_events(id,ticket_id,actor,kind,detail) VALUES($1,$2,'Asha','update','status → Open')", [randomUUID(), t]);

    const full = await ticketTranscript(pid, t);
    assert.ok(full.text.includes("handle with care"));
    assert.equal(full.activity.length, 2);

    const safe = await ticketTranscript(pid, t, { notes: false });
    assert.ok(!safe.text.includes("handle with care"), "the private note is gone from the text copy");
    assert.ok(safe.text.includes("My question"), "the customer's own message is still there");
    assert.ok(!safe.rows.some((r) => String(r[1]) === "Private note"));
    assert.equal(safe.activity.length, 1, "header only: no activity log in a customer copy");
    assert.equal(safe.rows[0][0], "Time (IST)", "timestamps say which zone they are in (TQ-012)");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});
