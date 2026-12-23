import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

const get = (o: Record<string, string>) => (k: string) => o[k];

test("list filters: the page and the export read the same agent, dates, type and queue scope", async () => {
  const { inboxListParams, queueWho, scopedListFilters } = await import("../src/lib/cx/inbox/list-filters");
  const p = inboxListParams(get({ assignee: "u1", media: "image", lang: "hi", cls: "c1" }), false);
  assert.equal(p.filters.assignee, "u1");
  assert.deepEqual([p.filters.media, p.filters.lang, p.filters.cls], ["image", "hi", "c1"]);
  assert.ok(p.filters.from && p.filters.to, "no dates = the page's default range, not all time");
  assert.equal(p.ticketKind, "actionable");
  assert.equal(inboxListParams(get({}), true).filters.from, undefined, "the queue shows all dates");
  assert.equal(inboxListParams(get({ type: "listening" }), false).anyTickets, false);

  const q = inboxListParams(get({}), true);
  assert.equal(queueWho(get({ who: "all" }), true, false), "mine", "an agent can't see everyone's queue");
  assert.equal(queueWho(get({ who: "all" }), true, true), "all");
  assert.equal(scopedListFilters(q, { queue: true, who: "mine", isAgent: true, userId: "a" }).queueFor, "a");
  assert.equal(scopedListFilters(q, { queue: true, who: "mine", isAgent: false, userId: "s" }).assignee, "s");
  assert.equal(scopedListFilters(q, { queue: true, who: "all", isAgent: false, userId: "s" }).queueFor, undefined);
});

test("export filtered to one agent holds only that agent's tickets", async () => {
  const { query } = await import("../src/lib/db");
  const { exportTicketRows } = await import("../src/lib/cx/inbox/workspace");
  const { inboxListParams, scopedListFilters } = await import("../src/lib/cx/inbox/list-filters");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), a1 = await user("Asha"), a2 = await user("Ravi");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Export test',$3)", [pid, owner, `e-${tag}.test`]);
  try {
    for (const u of [a1, a2]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);
    let n = 0;
    for (const who of [a1, a1, a2, null]) await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,assignee_id) VALUES($1,$2,$3,'s','open','email',$4)", [randomUUID(), pid, ++n, who]);
    const rows = async (sp: Record<string, string>) => (await exportTicketRows(pid, owner, scopedListFilters(inboxListParams(get(sp), false), { queue: false, who: "mine", isAgent: false, userId: owner }))).slice(1);
    const assigneeCol = (await exportTicketRows(pid, owner, { view: "all" }))[0].indexOf("Assignee");
    const asha = await rows({ view: "all", assignee: a1 });
    assert.equal(asha.length, 2);
    assert.ok(asha.every((r) => r[assigneeCol] === "Asha"));
    assert.equal((await rows({ view: "all" })).length, 4);
    assert.equal((await rows({ view: "all", assignee: `${a1},${a2}` })).length, 3);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, a1, a2]]);
  }
});
