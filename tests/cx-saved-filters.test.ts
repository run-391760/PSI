import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { filterQueryOf, markDefaults } from "../src/lib/cx/inbox/filter-query";

test("filterQueryOf keeps only filters (and the queue's who), never the brand, ticket or paging", () => {
  assert.equal(filterQueryOf({ brand: "b", t: "x", status: "open", channel: "facebook" }, "all"), "channel=facebook&status=open");
  assert.equal(filterQueryOf({ brand: "b", who: "all" }, "all"), "");
  assert.equal(filterQueryOf({ brand: "b", who: "all" }, "queue"), "who=all");
});

test("markDefaults: an inbox link left without filters asks for the defaults; other links are unchanged", () => {
  assert.equal(markDefaults("/cx/inbox", "brand=b"), "brand=b&reset=1");
  assert.equal(markDefaults("/cx/inbox/queued", "brand=b&t=1"), "brand=b&t=1&reset=1");
  assert.equal(markDefaults("/cx/inbox", "brand=b&status=open"), "brand=b&status=open");
  assert.equal(markDefaults("/cx/inbox/queued", "brand=b&who=mine"), "brand=b&who=mine");
  assert.equal(markDefaults("/cx/inbox", "brand=b&reset=1&status=open"), "brand=b&status=open", "a filter set after clearing is kept");
  assert.equal(markDefaults("/cx/listening/stream", "brand=b"), "brand=b");
});

test("saved filters come back for the same sign-in and day only, and are forgotten on reset", async () => {
  const { query } = await import("../src/lib/db");
  const { rememberFilters, recallFilters, forgetFilters } = await import("../src/lib/cx/inbox/saved-filters");
  const tag = randomUUID().slice(0, 8), uid = randomUUID(), pid = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'u','x')", [uid, `f-${tag}@p.test`]);
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Filters test',$3)", [pid, uid, `f-${tag}.test`]);
  try {
    await rememberFilters(uid, pid, "all", "s1", "status=open");
    await rememberFilters(uid, pid, "queue", "s1", "who=all");
    assert.equal(await recallFilters(uid, pid, "all", "s1"), "status=open");
    assert.equal(await recallFilters(uid, pid, "queue", "s1"), "who=all", "each page keeps its own");
    assert.equal(await recallFilters(uid, pid, "all", "s2"), null, "a new sign-in starts from the defaults");
    await rememberFilters(uid, pid, "all", "s1", "status=pending");
    assert.equal(await recallFilters(uid, pid, "all", "s1"), "status=pending");
    await query("UPDATE cx_inbox_saved_filters SET day=day-1 WHERE user_id=$1", [uid]);
    assert.equal(await recallFilters(uid, pid, "all", "s1"), null, "the next day starts from the defaults");
    await rememberFilters(uid, pid, "all", "s1", "status=open");
    await forgetFilters(uid, pid, "all");
    assert.equal(await recallFilters(uid, pid, "all", "s1"), null);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [uid]);
  }
});
