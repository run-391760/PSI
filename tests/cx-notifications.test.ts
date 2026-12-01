import assert from "node:assert/strict";
import { test } from "node:test";
import type { Query } from "../src/lib/db";
import { CX_NOTIFICATION_SQL, cxNotificationLink } from "../src/lib/cx/notifications-scope";
import { listNotifications, notificationFacets, markNotifications, deleteNotifications } from "../src/lib/position-tracking/notifications";

test("CX lists, counts, and mutations constrain both recipient and workspace", async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const q: Query = async <T>(sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    return (sql.includes("AS total") && !sql.includes("GROUP BY") ? [{ total: 0, unread: 0, week: 0 }] : []) as T[];
  };
  const filter = { workspace: "cx" as const };
  await listNotifications("recipient-1", filter, 30, 0, q);
  await notificationFacets("recipient-1", filter, q);
  await markNotifications("recipient-1", { ids: ["seo-id", "another-users-id"], filter }, true, q);
  await markNotifications("recipient-1", { filter }, true, q);
  await deleteNotifications("recipient-1", { ids: ["seo-id"], filter }, q);
  await deleteNotifications("recipient-1", { filter, readOnly: true }, q);
  assert.equal(calls.length, 10);
  for (const { sql, params } of calls) {
    assert.match(sql, /n\.owner_id=\$1/);
    assert.ok(sql.includes(CX_NOTIFICATION_SQL));
    assert.equal(params[0], "recipient-1");
  }
  assert.match(calls[6].sql, /jsonb_array_elements_text\(\$2::jsonb\)/);
  assert.equal(calls[6].params[1], JSON.stringify(["seo-id", "another-users-id"]));
  assert.match(calls[9].sql, /n\.read_at IS NOT NULL/);
});

test("existing notification callers retain their normal scope and empty IDs do nothing", async () => {
  const calls: string[] = [];
  const q: Query = async <T>(sql: string) => { calls.push(sql); return (sql.includes("AS total") ? [{ total: 0 }] : []) as T[]; };
  await listNotifications("user", {}, 30, 0, q);
  assert.ok(calls.every(sql => !sql.includes(CX_NOTIFICATION_SQL)));
  assert.equal(await markNotifications("user", { ids: [] }, true, q), 0);
  assert.equal(await deleteNotifications("user", { ids: [] }, q), 0);
  assert.equal(calls.length, 2);
});

test("notification targets remain inside CX", () => {
  for (const link of ["/cx", "/cx/inbox?ticket=123", "/cx/tasks?task=123"]) assert.equal(cxNotificationLink(link), link);
  for (const link of ["/alerts", "/cx-other", "//evil.example/cx", "javascript:alert(1)", null]) assert.equal(cxNotificationLink(link), null);
});
