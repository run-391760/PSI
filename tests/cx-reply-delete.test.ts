import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("deleting a posted reply: an agent deletes their own, not a colleague's; a supervisor anyone's; viewers none", async () => {
  const { query } = await import("../src/lib/db");
  const { manageSentReply } = await import("../src/lib/cx/inbox/social");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), a1 = await user("agent1"), a2 = await user("agent2"), boss = await user("supervisor"), viewer = await user("viewer");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Delete test',$3)", [pid, owner, `d-${tag}.test`]);
  try {
    for (const [u, role] of [[a1, "agent"], [a2, "agent"], [boss, "supervisor"], [viewer, "viewer"]]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,$4)", [randomUUID(), pid, u, role]);
    const tid = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind) VALUES($1,$2,1,'chat','open','livechat')", [tid, pid]);
    const msg = async (who: string, min: number) => {
      const id = randomUUID();
      await query("INSERT INTO cx_messages(id,ticket_id,direction,author_user_id,author_name,body,delivery,created_at) VALUES($1,$2,'out',$3,'x','hi',$4,now()-make_interval(mins=>$5::int))", [id, tid, who, "sent", min]);
      return id;
    };
    const m1 = await msg(a1, 30), m2 = await msg(a2, 20), m3 = await msg(a2, 10);
    const moderation = async (id: string) => (await query<{ moderation: string | null }>("SELECT moderation FROM cx_inbox_message_meta WHERE message_id=$1", [id]))[0]?.moderation ?? null;

    await assert.rejects(manageSentReply(pid, tid, m2, "delete", null, { id: a1, name: "Agent 1" }), /only edit or delete replies you sent yourself/);
    await assert.rejects(manageSentReply(pid, tid, m2, "delete", null, { id: viewer, name: "Viewer" }), /can't edit or delete posted replies/);
    assert.equal(await moderation(m2), null);

    await manageSentReply(pid, tid, m1, "delete", null, { id: a1, name: "Agent 1" });
    await manageSentReply(pid, tid, m2, "delete", null, { id: boss, name: "Supervisor" });
    assert.deepEqual([await moderation(m1), await moderation(m2), await moderation(m3)], ["deleted", "deleted", null]);
    await assert.rejects(manageSentReply(pid, tid, m1, "delete", null, { id: a1, name: "Agent 1" }), /can't be deleted/, "already deleted");
    await assert.rejects(manageSentReply(pid, tid, m3, "edit", "new", { id: a2, name: "Agent 2" }), /doesn't allow editing/);
    // Customers' comments: viewers can't; agents can (here it stops at the missing Page token, before calling Meta).
    const { moderateComment } = await import("../src/lib/cx/inbox/social");
    const ct = randomUUID(), cm = randomUUID();
    await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,external_thread_id) VALUES($1,$2,2,'comment','open','instagram','igc:178')", [ct, pid]);
    await query("INSERT INTO cx_messages(id,ticket_id,direction,author_name,body,delivery,external_id) VALUES($1,$2,'in','fan','rude','sent','178')", [cm, ct]);
    await assert.rejects(moderateComment(pid, ct, cm, "delete", { id: viewer, name: "Viewer" }), /can't hide or delete customers' comments/);
    await assert.rejects(moderateComment(pid, ct, cm, "delete", { id: a1, name: "Agent 1" }), /Page access token/);
    const events = await query<{ detail: string }>("SELECT detail FROM cx_inbox_events WHERE ticket_id=$1 ORDER BY created_at", [tid]);
    assert.equal(events.filter((e) => e.detail === "deleted a chat reply").length, 2);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id = ANY($1::text[])", [[owner, a1, a2, boss, viewer]]);
  }
});
