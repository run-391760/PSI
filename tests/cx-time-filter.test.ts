import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { filterCards, joinDateTime, rangeLabel, splitDateTime, streamDateRange, type CardItem } from "../src/lib/cx/inbox/stream";

test("date range with optional times of day (IST)", () => {
  assert.deepEqual(splitDateTime("2026-12-16T10:30"), { date: "2026-12-16", time: "10:30" });
  assert.deepEqual(splitDateTime("2026-12-16"), { date: "2026-12-16", time: undefined });
  assert.deepEqual(splitDateTime("2026-12-16T25:00"), { date: "2026-12-16", time: undefined }, "bad time dropped");
  assert.equal(joinDateTime("2026-12-16", "09:05"), "2026-12-16T09:05");
  assert.equal(joinDateTime("2026-12-16", ""), "2026-12-16");
  assert.deepEqual(streamDateRange("2026-12-16T10:00", "2026-12-17T14:00"), { from: "2026-12-16", to: "2026-12-17", fromTime: "10:00", toTime: "14:00" });
  // Reversed range is swapped with its times.
  assert.deepEqual(streamDateRange("2026-12-17T14:00", "2026-12-16T10:00"), { from: "2026-12-16", to: "2026-12-17", fromTime: "10:00", toTime: "14:00" });
  assert.deepEqual(streamDateRange("2026-12-16T15:00", "2026-12-16T09:00"), { from: "2026-12-16", to: "2026-12-16", fromTime: "09:00", toTime: "15:00" });
  assert.equal(rangeLabel("2026-12-16", "2026-12-17", "10:00", "14:00"), "16/12/2026 10:00 AM - 17/12/2026 2:00 PM");
  assert.equal(rangeLabel("2026-12-16", "2026-12-17"), "16/12/2026 - 17/12/2026");

  const card = (at: string) => ({ at, mediaType: "x", profileKey: "", body: "", author: "", handle: null, first: null, note: null, number: 1, sentiment: null, assigneeId: null, kind: "ticket" }) as unknown as CardItem;
  // 04:29Z = 09:59 IST, 04:30Z = 10:00 IST, 08:30Z = 14:00 IST, 08:31Z = 14:01 IST.
  const cards = ["2026-12-16T04:29:00Z", "2026-12-16T04:30:00Z", "2026-12-16T08:30:59Z", "2026-12-16T08:31:00Z"].map(card);
  const kept = filterCards(cards, { media: [], from: "2026-12-16", to: "2026-12-16", fromTime: "10:00", toTime: "14:00" } as never).map((c) => c.at);
  assert.deepEqual(kept, ["2026-12-16T04:30:00Z", "2026-12-16T08:30:59Z"]);
  // Whole days are Indian days: 19:00Z on the 15th is already the 16th in IST.
  assert.equal(filterCards([card("2026-12-15T19:00:00Z")], { media: [], from: "2026-12-16", to: "2026-12-16" } as never).length, 1);
});

test("ticket lists filter by date and time in IST", async () => {
  const { query } = await import("../src/lib/db");
  const { listTickets, viewCounts } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'o','x')", [owner, `o-${tag}@tf.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Time filter',$3)", [pid, owner, `tf-${tag}.test`]);
  try {
    // IST times: 09:59, 10:00, 14:00, 14:01 on 16 Dec, and 00:30 on 16 Dec (= 19:00Z on the 15th).
    const at = ["2026-12-16T04:29:00Z", "2026-12-16T04:30:00Z", "2026-12-16T08:30:00Z", "2026-12-16T08:31:00Z", "2026-12-15T19:00:00Z"];
    for (const [i, a] of at.entries())
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,created_at,updated_at) VALUES($1,$2,$3,$4,'open','email',$5,$5)", [`tf-${tag}-${i}`, pid, i + 1, `t${i}`, a]);
    const ids = async (f: object) => (await listTickets(pid, owner, { view: "all", sort: "oldest", ...f } as never, 50)).map((t) => t.number);
    assert.deepEqual(await ids({ from: "2026-12-16", to: "2026-12-16", fromTime: "10:00", toTime: "14:00" }), [2, 3]);
    assert.deepEqual(await ids({ from: "2026-12-16", to: "2026-12-16" }), [5, 1, 2, 3, 4], "the whole IST day, including 00:30 IST");
    assert.deepEqual(await ids({ from: "2026-12-16", fromTime: "14:00" }), [3, 4]);
    assert.equal((await viewCounts(pid, owner, { from: "2026-12-16", to: "2026-12-16", fromTime: "10:00", toTime: "14:00" } as never)).all, 2);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});

test("More filters take several values", async () => {
  const { query } = await import("../src/lib/db");
  const { listTickets } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID(), agent = randomUUID();
  for (const u of [owner, agent]) await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'u','x')", [u, `${u.slice(0, 6)}-${tag}@mf.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Multi',$3)", [pid, owner, `mf-${tag}.test`]);
  try {
    const rows: [number, string, string, string | null, string][] = [[1, "urgent", "negative", agent, "hi"], [2, "high", "positive", null, "en"], [3, "low", "neutral", owner, "hi"], [4, "normal", "negative", null, "gu"]];
    for (const [n, pr, se, as, lang] of rows)
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,priority,sentiment,assignee_id,language,channel_kind) VALUES($1,$2,$3,'s','open',$4,$5,$6,$7,'email')", [`mf-${tag}-${n}`, pid, n, pr, se, as, lang]);
    const nums = async (f: object) => (await listTickets(pid, owner, { view: "all", sort: "oldest", from: "all", ...f } as never, 50)).map((t) => t.number).sort();
    assert.deepEqual(await nums({ priority: "urgent,high" }), [1, 2]);
    assert.deepEqual(await nums({ sentiment: "negative,neutral" }), [1, 3, 4]);
    assert.deepEqual(await nums({ assignee: `none,${agent}` }), [1, 2, 4]);
    assert.deepEqual(await nums({ assignee: "none" }), [2, 4]);
    assert.deepEqual(await nums({ lang: "hi,gu" }), [1, 3, 4]);
    assert.deepEqual(await nums({ priority: "urgent,high", sentiment: "negative" }), [1]);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, agent]]);
  }
});
