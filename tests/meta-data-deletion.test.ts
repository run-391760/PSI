import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { confirmationCode, isCode, parseSignedRequest } from "../src/lib/cx/meta-deletion";

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sign = (payload: object, secret: string) => {
  const p = b64url(JSON.stringify(payload));
  return `${b64url(createHmac("sha256", secret).update(p).digest())}.${p}`;
};

test("parseSignedRequest accepts Meta's format and rejects tampering", () => {
  const s = sign({ algorithm: "HMAC-SHA256", user_id: "1234567890", issued_at: 1 }, "app-secret");
  assert.equal(parseSignedRequest(s, "app-secret")?.user_id, "1234567890");
  assert.equal(parseSignedRequest(s, "other-secret"), null, "wrong secret");
  const [sig, p] = s.split(".");
  const forged = b64url(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "999" }));
  assert.equal(parseSignedRequest(`${sig}.${forged}`, "app-secret"), null, "payload swapped");
  assert.equal(parseSignedRequest(`${sig}.${p}.x`, "app-secret"), null);
  assert.equal(parseSignedRequest("", "app-secret"), null);
  assert.equal(parseSignedRequest(sign({ algorithm: "HMAC-SHA1", user_id: "1" }, "k"), "k"), null);
  assert.equal(parseSignedRequest(sign({ algorithm: "HMAC-SHA256", user_id: "1; DROP" }, "k"), "k"), null);
});

test("confirmation codes", () => {
  const c = confirmationCode();
  assert.ok(isCode(c), c);
  assert.notEqual(c, confirmationCode());
  assert.equal(isCode("DEL-abc"), false);
  assert.equal(isCode("x"), false);
});

test("a request deletes the matching contact's conversations; an unknown ID is recorded as received", async () => {
  const { query } = await import("../src/lib/db");
  const { handleDeletionRequest, deletionStatus } = await import("../src/lib/cx/meta-deletion");
  const [p] = await query<{ id: string }>("SELECT id FROM projects LIMIT 1");
  assert.ok(p, "needs a project in the test database");
  const psid = `t${Date.now()}`;
  const contact = randomUUID();
  await query("INSERT INTO cx_contacts(id, project_id, name, handles) VALUES ($1,$2,'Deletion Test',$3)", [contact, p.id, JSON.stringify({ facebook: psid })]);
  const [t] = await query<{ id: string }>("INSERT INTO cx_tickets(id, project_id, number, subject, contact_id, channel_kind) VALUES ($1,$2,(SELECT COALESCE(max(number),0)+1 FROM cx_tickets WHERE project_id=$2),'Deletion test',$3,'facebook') RETURNING id", [randomUUID(), p.id, contact]);
  await query("INSERT INTO cx_messages(id, ticket_id, direction, body) VALUES ($1,$2,'in','hello')", [randomUUID(), t.id]);

  const done = await handleDeletionRequest(psid);
  assert.equal(done.status, "completed");
  assert.equal(done.deleted, 1);
  assert.equal((await query("SELECT 1 FROM cx_tickets WHERE id=$1", [t.id])).length, 0);
  assert.equal((await query("SELECT 1 FROM cx_contacts WHERE id=$1", [contact])).length, 0);
  assert.equal((await query("SELECT 1 FROM cx_messages WHERE ticket_id=$1", [t.id])).length, 0);
  assert.equal((await deletionStatus(done.code))?.status, "completed");

  const other = await handleDeletionRequest(`none${Date.now()}`);
  assert.equal(other.status, "received");
  assert.equal(other.deleted, 0);
  const st = await deletionStatus(other.code);
  assert.equal(st?.status, "received");
  assert.equal(st?.completed_at, null);
  assert.equal(await deletionStatus("DEL-ZZZZZZZZZZ"), null);
  await query("DELETE FROM data_deletion_requests WHERE code = ANY($1::text[])", [[done.code, other.code]]);
});
