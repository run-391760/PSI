import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("a reply closes the ticket unless another status is chosen; live chat stays open", async () => {
  const { query } = await import("../src/lib/db");
  const { createTicket } = await import("../src/lib/cx/inbox/store");
  const { postReply } = await import("../src/lib/cx/inbox/dispatch");
  const { saveInboxSettings } = await import("../src/lib/cx/inbox/settings");
  const tag = randomUUID().slice(0, 8);
  const uid = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Agent','x')", [uid, `rc-${tag}@r.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Reply close',$3)", [pid, uid, `rc-${tag}.test`]);
  const me = { id: uid, name: "Agent" };
  const ticket = async (kind: string) => (await createTicket({ projectId: pid, channelKind: kind, contact: { name: "C" } as never, subject: "help", body: "hi" }) as { id: string }).id;
  const status = async (id: string) => (await query<{ status: string }>("SELECT status FROM cx_tickets WHERE id=$1", [id]))[0].status;
  try {
    const a = await ticket("email"); // no customer email: stored, still a response
    await postReply(pid, a, me, { body: "Thanks, sorted." });
    assert.equal(await status(a), "closed", "answered → closed");
    const [ev] = await query<{ detail: string }>("SELECT detail FROM cx_inbox_events WHERE ticket_id=$1 ORDER BY created_at DESC LIMIT 1", [a]);
    assert.equal(ev.detail, "status → Closed (replied)");

    const b = await ticket("email");
    await postReply(pid, b, me, { body: "Can you send the receipt?", status: "pending" });
    assert.equal(await status(b), "pending", "a chosen status wins");

    const c = await ticket("livechat");
    await postReply(pid, c, me, { body: "Hello!" });
    assert.equal(await status(c), "open", "live chat stays open");

    const d = await ticket("email");
    await postReply(pid, d, me, { body: "Note to self", note: true });
    assert.equal(await status(d), "new", "an internal note is not a response");

    await saveInboxSettings(pid, { closeOnReply: false } as never);
    const e = await ticket("email");
    await postReply(pid, e, me, { body: "Hi" });
    assert.equal(await status(e), "open", "setting off: the reply keeps the ticket open");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [uid]);
  }
});

test("a post is one ticket per tagged account; own accounts' posts and re-fetches never make tickets", async () => {
  const { query } = await import("../src/lib/db");
  const { storeSocial, samePostKeys } = await import("../src/lib/cx/inbox/social");
  const tag = randomUUID().slice(0, 8);
  const uid = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [uid, `st-${tag}@r.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Tags',$3)", [pid, uid, `st-${tag}.test`]);
  const orgA = `urn:li:organization:a${tag}`, orgB = `urn:li:organization:b${tag}`;
  const chA = randomUUID(), chB = randomUUID(), igA = randomUUID();
  await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'linkedin','Page A',$3::jsonb),($4,$2,'linkedin','Page B',$5::jsonb),($6,$2,'instagram',$7,$8::jsonb)", [
    chA, pid, JSON.stringify({ accountId: orgA }), chB, JSON.stringify({ accountId: orgB }), igA, `brand_${tag}`, JSON.stringify({ accountId: `ig${tag}` }),
  ]);
  const post = `urn:li:share:${tag}`;
  const mention = (org: string, sender = "urn:li:person:p1") => ({
    platform: "linkedin" as const, accountId: org, senderId: sender, senderName: "Asha", messageId: post, text: "Great event @A @A @B", timestamp: new Date().toISOString(), attachments: [],
    thread: { key: `lip|${post}`, label: "Mentioned your page in a LinkedIn post", link: null },
  });
  const tickets = async () => query<{ channel_id: string; status: string }>("SELECT channel_id, status FROM cx_tickets WHERE project_id=$1 AND external_thread_id=$2 ORDER BY created_at", [pid, `lip|${post}`]);
  try {
    // The same account tagged several times, or the post fetched again: one ticket.
    await storeSocial([mention(orgA), mention(orgA)]);
    await storeSocial([mention(orgA)]);
    assert.deepEqual((await tickets()).map((t) => t.channel_id), [chA]);
    // Another of the brand's accounts tagged in the same post: its own ticket, to answer from that account.
    await storeSocial([mention(orgB)]);
    assert.deepEqual((await tickets()).map((t) => t.channel_id).sort(), [chA, chB].sort());
    // Answered and closed: fetching the post again does not open a new ticket.
    await query("UPDATE cx_tickets SET status='closed' WHERE project_id=$1", [pid]);
    await storeSocial([mention(orgA), mention(orgB)]);
    assert.equal((await tickets()).length, 2);
    // A post by one of the brand's own pages (e.g. Page B tagging Page A, or a reply the team sent): no ticket.
    const own = { ...mention(orgA, orgB), messageId: `urn:li:share:own${tag}`, thread: { key: `lip|urn:li:share:own${tag}`, label: "x", link: null } };
    assert.equal(await storeSocial([own]), 0);
    // Instagram: a post that @mentions the account in its caption and tags it in the photo is one ticket.
    assert.deepEqual(samePostKeys("igt:M1"), ["igt:M1", "igm:M1:"]);
    assert.deepEqual(samePostKeys("igm:M1:C9"), ["igm:M1:C9"]);
    const ig = (key: string, id: string, sender = "@fan") => ({ platform: "instagram" as const, accountId: `ig${tag}`, senderId: sender, senderName: sender, senderUsername: sender.slice(1), messageId: id, text: "love it", timestamp: new Date().toISOString(), attachments: [], thread: { key, label: "Tagged you", link: "https://instagram.com/p/x" } });
    await storeSocial([ig(`igm:M${tag}:`, `M${tag}`), ig(`igt:M${tag}`, `tag:M${tag}`)]);
    assert.equal((await query("SELECT 1 FROM cx_tickets WHERE project_id=$1 AND channel_kind='instagram'", [pid])).length, 1);
    // The brand's own Instagram username: not a customer.
    assert.equal(await storeSocial([ig(`igt:N${tag}`, `tag:N${tag}`, `@brand_${tag}`)]), 0);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [uid]);
  }
});

test("listening does not auto-ticket the brand's own posts or posts the inbox already has", async () => {
  const { query } = await import("../src/lib/db");
  const { createTicket } = await import("../src/lib/cx/inbox/store");
  const { notForAutoTicket, ticketNewMentions } = await import("../src/lib/cx/listening/crisis2");
  const tag = randomUUID().slice(0, 8);
  const uid = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [uid, `ln-${tag}@r.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Listen',$3)", [pid, uid, `ln-${tag}.test`]);
  const ch = randomUUID();
  await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'instagram',$3,$4::jsonb)", [ch, pid, `brand_${tag}`, JSON.stringify({ accountId: `lig${tag}` })]);
  try {
    await createTicket({ projectId: pid, channelKind: "instagram", channelId: ch, contact: { name: "@fan" } as never, subject: "Tagged you", body: `love it\n\nTagged you in a post: https://www.instagram.com/p/${tag}/`, externalThreadId: `igt:X${tag}` });
    const mk = async (n: string, ext: string, handle: string | null, url: string | null) => {
      const id = `ln-${tag}-${n}`;
      await query("INSERT INTO cx_mentions(id,project_id,source,external_id,url,author,author_handle,title,body,published_at) VALUES($1,$2,'instagram',$3,$4,'a',$5,'t','b',now())", [id, pid, ext, url, handle]);
      return id;
    };
    const byId = await mk("1", `ig:X${tag}`, "@fan", null);
    const byUrl = await mk("2", `ig:Y${tag}`, "@fan", `https://www.instagram.com/p/${tag}/`);
    const ownPost = await mk("3", `ig:Z${tag}`, `@brand_${tag}`, null);
    const fresh = await mk("4", `ig:W${tag}`, "@someone", null);
    const skip = await notForAutoTicket(pid, [byId, byUrl, ownPost, fresh]);
    assert.deepEqual([...skip].sort(), [byId, byUrl, ownPost].sort());
    assert.equal(await ticketNewMentions(pid, [byId, byUrl, ownPost, fresh]), 1, "only the new conversation becomes a ticket");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [uid]);
  }
});
