import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { closedCaseMessage, closedPatchAllowed, statusActions } from "../src/lib/cx/inbox/model";

test("a closed case offers only Reopen; Resolved still offers everything", () => {
  assert.deepEqual(statusActions("closed").map((s) => s.id), ["reopened"]);
  assert.deepEqual(statusActions("ignored").map((s) => s.id), ["reopened"]);
  assert.ok(statusActions("solved").length > 1);
  assert.ok(statusActions("open").some((s) => s.id === "closed"));
});

test("closedPatchAllowed: only Reopen, or keeping the same status", () => {
  assert.equal(closedPatchAllowed({ status: "reopened" }, "closed"), true);
  assert.equal(closedPatchAllowed({ status: "closed" }, "closed"), true, "closing again changes nothing");
  assert.equal(closedPatchAllowed({ status: "ignored" }, "closed"), false);
  assert.equal(closedPatchAllowed({ status: "pending" }, "closed"), false);
  assert.equal(closedPatchAllowed({ status: "reopened", priority: "high" }, "closed"), false);
  assert.equal(closedPatchAllowed({ assignee_id: "x" }, "closed"), false);
  assert.equal(closedPatchAllowed({ addTags: ["a"] }, "ignored"), false);
  assert.equal(closedPatchAllowed({ status: "reopened", priority: undefined }, "ignored"), true);
});

test("closedCaseMessage", () => {
  assert.equal(closedCaseMessage([12], "reply"), "#12 is closed. Reopen it first to reply.");
  assert.equal(closedCaseMessage([1, 2], "assign it"), "#1, #2 are closed. Reopen them first to assign it.");
});

test("closed tickets refuse every action until reopened; the reopen is in the history with who did it", async () => {
  const { query } = await import("../src/lib/db");
  const { requireReopened, updateTickets } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8), owner = randomUUID(), pid = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `c-${tag}@p.test`]);
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Closed test',$3)", [pid, owner, `c-${tag}.test`]);
  try {
    const ticket = async (n: number, status: string) => {
      const id = randomUUID();
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,resolved_at) VALUES($1,$2,$3,'s',$4,'email',CASE WHEN $4 IN ('solved','closed') THEN now() END)", [id, pid, n, status]);
      return id;
    };
    const closed = await ticket(1, "closed"), solved = await ticket(2, "solved"), open = await ticket(3, "open");
    const ignored = await ticket(4, "closed");
    await query("INSERT INTO cx_inbox_ticket_meta(ticket_id,crm_status) VALUES($1,'ignored')", [ignored]);

    await assert.rejects(requireReopened(pid, [closed], "reply"), /#1 is closed\. Reopen it first to reply\./);
    await assert.rejects(requireReopened(pid, [ignored], "add a note"), /#4 is closed/);
    await assert.rejects(requireReopened(pid, [closed], "change it", { priority: "high" }), /Reopen it first/);
    await assert.rejects(requireReopened(pid, [open, closed, ignored], "assign it", { assignee_id: null }), /#1, #4 are closed/);
    await requireReopened(pid, [solved, open], "reply");
    await requireReopened(pid, [closed, ignored], "change it", { status: "reopened" });

    await updateTickets(pid, [closed], { status: "reopened" }, "Asha");
    await requireReopened(pid, [closed], "reply");
    const [ev] = await query<{ actor: string; detail: string }>("SELECT actor, detail FROM cx_inbox_events WHERE ticket_id=$1 ORDER BY created_at DESC LIMIT 1", [closed]);
    assert.deepEqual(ev, { actor: "Asha", detail: "status → Reopened (reopened from Closed)" });
    const [meta] = await query<{ reopen_count: number }>("SELECT reopen_count FROM cx_inbox_ticket_meta WHERE ticket_id=$1", [closed]);
    assert.equal(meta.reopen_count, 1);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});
