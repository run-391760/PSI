import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { pickKeeper, planGroup, type MergeCandidate } from "../src/lib/cx/inbox/merge";

const cand = (p: Partial<MergeCandidate> & { number: number }): MergeCandidate =>
  ({ id: `t${p.number}`, status: "open", createdAt: "2026-12-01T00:00:00.000Z", assignee: null, replies: 0, messages: 1, ...p });

// ---------------------------------------------------------------- which ticket survives

test("pickKeeper: an open ticket beats a closed one, then replies, then an owner, then age", () => {
  assert.equal(pickKeeper([]), null);
  // The oldest is the default answer.
  assert.equal(pickKeeper([
    cand({ number: 2, createdAt: "2026-12-05T00:00:00.000Z" }),
    cand({ number: 1, createdAt: "2026-12-01T00:00:00.000Z" }),
  ])?.number, 1);
  // But never into a closed ticket while a live one exists: that would hide a running conversation.
  assert.equal(pickKeeper([
    cand({ number: 1, status: "closed", createdAt: "2026-12-01T00:00:00.000Z" }),
    cand({ number: 2, status: "open", createdAt: "2026-12-05T00:00:00.000Z" }),
  ])?.number, 2);
  // Among open tickets, the one the customer has actually been answered from wins, however new it is.
  assert.equal(pickKeeper([
    cand({ number: 1, createdAt: "2026-12-01T00:00:00.000Z", replies: 0 }),
    cand({ number: 9, createdAt: "2026-12-20T00:00:00.000Z", replies: 3 }),
  ])?.number, 9);
  // Then whoever has an owner.
  assert.equal(pickKeeper([
    cand({ number: 1, createdAt: "2026-12-01T00:00:00.000Z" }),
    cand({ number: 2, createdAt: "2026-12-02T00:00:00.000Z", assignee: "Asha" }),
  ])?.number, 2);
  // Same age, same everything: the lower number, so two runs never disagree.
  assert.equal(pickKeeper([cand({ number: 7 }), cand({ number: 4 })])?.number, 4);
});

test("planGroup: counts what moves and flags duplicates that were answered", () => {
  const group = {
    conversationKey: "instagram:asha|ch1", authorKey: "instagram:asha", audience: "ch1", audienceName: "PU Admissions",
    tickets: [
      { id: "a", number: 10, subject: "x", status: "open", createdAt: "2026-12-01T00:00:00.000Z", assignee: null },
      { id: "b", number: 11, subject: "x", status: "open", createdAt: "2026-12-02T00:00:00.000Z", assignee: null },
      { id: "c", number: 12, subject: "x", status: "closed", createdAt: "2026-12-03T00:00:00.000Z", assignee: null },
    ],
  };
  const counts = new Map([["a", { replies: 0, messages: 2 }], ["b", { replies: 1, messages: 3 }], ["c", { replies: 0, messages: 1 }]]);
  const p = planGroup(group, counts)!;
  assert.equal(p.keeper.number, 11, "the one that answered the customer is kept");
  assert.deepEqual(p.duplicates.map((d) => d.number), [10, 12]);
  assert.equal(p.moving, 3, "2 + 1 messages move");
  assert.equal(p.answered, 0, "neither duplicate was answered");
  // A group of one is not a group.
  assert.equal(planGroup({ ...group, tickets: [group.tickets[0]] }, counts), null);
  // When a duplicate has replies of its own, say so instead of quietly merging it.
  const flagged = planGroup(group, new Map([["a", { replies: 2, messages: 2 }], ["b", { replies: 3, messages: 3 }], ["c", { replies: 0, messages: 1 }]]))!;
  assert.equal(flagged.answered, 1);
});

// ---------------------------------------------------------------- end to end

test("merge duplicates: the thread lands in one ticket, the rest are closed as merged, and a second run is a no-op", async () => {
  const { query } = await import("../src/lib/db");
  const { createTicket, getTicket } = await import("../src/lib/cx/inbox/store");
  const { duplicateGroups } = await import("../src/lib/cx/inbox/bucket-store");
  const { previewMerge, mergeDuplicates } = await import("../src/lib/cx/inbox/merge");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `owner-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Merge test',$3)", [pid, owner, `merge-${tag}.test`]);
  const actor = { id: owner, name: "Owner" };
  const mk = async (subject: string, handle: string) =>
    (await createTicket({ projectId: pid, channelKind: "instagram", contact: { name: handle, handles: { instagram: handle } } as never, subject, body: `${subject} body` })) as { id: string; number: number };
  try {
    // Three tickets from the same person on the same channel, plus one from somebody else as a control.
    const t1 = await mk("first ask", "asha.m");
    const t2 = await mk("asked again", "asha.m");
    const t3 = await mk("and again", "asha.m");
    const other = await mk("different person", "dev.k");
    await query("UPDATE cx_tickets SET status='closed' WHERE id=$1", [t3.id]);

    // A file, a reminder and a listening mention hang off one of the duplicates: all three must follow the thread.
    const fileId = randomUUID();
    await query("INSERT INTO cx_inbox_files(id,project_id,ticket_id,filename,mime,size,file,public_token) VALUES($1,$2,$3,'shot.png','image/png',10,'x',$4)", [fileId, pid, t2.id, randomUUID()]);
    const remId = randomUUID();
    await query("INSERT INTO cx_inbox_reminders(id,project_id,ticket_id,remind_at,note) VALUES($1,$2,$3,now()+interval '1 day','call back')", [remId, pid, t2.id]);
    const mentionId = randomUUID();
    await query("INSERT INTO cx_mentions(id,project_id,source,external_id,author,body,ticket_id) VALUES($1,$2,'instagram',$3,'asha.m','hi',$4)", [mentionId, pid, `ext-${tag}`, t2.id]);
    await query("INSERT INTO cx_inbox_item_keys(project_id,item_key,ticket_id) VALUES($1,$2,$3)", [pid, `url:https://insta.test/p/${tag}`, t2.id]);

    // 1. The report finds the three, not the stranger.
    const groups = await duplicateGroups(query, pid, { days: 30 });
    assert.equal(groups.length, 1, "one conversation has duplicates");
    assert.equal(groups[0].tickets.length, 3);
    assert.ok(!groups[0].tickets.some((t) => t.number === other.number));

    // 2. The preview names what it would do and changes nothing.
    const before = await query<{ n: number }>("SELECT count(*)::int AS n FROM cx_tickets WHERE project_id=$1 AND status NOT IN ('solved','closed')", [pid]);
    const p = await previewMerge(pid, { days: 30 });
    assert.equal(p.groups, 1);
    assert.equal(p.tickets, 2, "two of the three are folded in");
    assert.equal(p.plans[0].keeper.number, t1.number, "the oldest open one is kept");
    assert.deepEqual((await query<{ n: number }>("SELECT count(*)::int AS n FROM cx_tickets WHERE project_id=$1 AND status NOT IN ('solved','closed')", [pid]))[0], before[0], "preview changed nothing");

    // 3. The merge.
    const r = await mergeDuplicates(pid, actor, { days: 30 });
    assert.equal(r.groups, 1);
    assert.equal(r.merged, 2);
    assert.deepEqual(r.failures, []);

    // The whole thread is in the keeper; the duplicates are closed, tagged and say where they went.
    const kept = await getTicket(pid, t1.id);
    assert.ok(kept);
    assert.ok(kept!.messages.length >= 3, "every message moved into the ticket kept");
    for (const d of [t2, t3]) {
      const [row] = await query<{ status: string; tags: string[] }>("SELECT status,tags FROM cx_tickets WHERE id=$1", [d.id]);
      assert.equal(row.status, "closed");
      assert.ok(row.tags.includes("merged"), `#${d.number} is tagged merged`);
      const [note] = await query<{ body: string }>("SELECT body FROM cx_messages WHERE ticket_id=$1 AND direction='note' ORDER BY created_at DESC LIMIT 1", [d.id]);
      assert.match(note.body, new RegExp(`Merged into ticket #${t1.number}`));
    }
    // The closed duplicate did not drag the keeper's status anywhere, and a clean-up never reopens work: a ticket
    // nobody had got to yet is still waiting, not suddenly "open" because of a merge.
    assert.equal((await query<{ status: string }>("SELECT status FROM cx_tickets WHERE id=$1", [t1.id]))[0].status, "new");
    // Everything hanging off the duplicate followed the conversation.
    assert.equal((await query<{ ticket_id: string }>("SELECT ticket_id FROM cx_inbox_files WHERE id=$1", [fileId]))[0].ticket_id, t1.id);
    assert.equal((await query<{ ticket_id: string }>("SELECT ticket_id FROM cx_inbox_reminders WHERE id=$1", [remId]))[0].ticket_id, t1.id);
    assert.equal((await query<{ ticket_id: string }>("SELECT ticket_id FROM cx_mentions WHERE id=$1", [mentionId]))[0].ticket_id, t1.id);
    assert.equal((await query<{ ticket_id: string }>("SELECT ticket_id FROM cx_inbox_item_keys WHERE project_id=$1 AND item_key=$2", [pid, `url:https://insta.test/p/${tag}`]))[0].ticket_id, t1.id, "later arrivals now land on the ticket kept");
    // The stranger's ticket was never touched.
    assert.equal((await query<{ status: string }>("SELECT status FROM cx_tickets WHERE id=$1", [other.id]))[0].status, "new");

    // 4. Running it again finds nothing: merged tickets are dealt with, not duplicates waiting.
    assert.equal((await duplicateGroups(query, pid, { days: 30 })).length, 0);
    const again = await mergeDuplicates(pid, actor, { days: 30 });
    assert.deepEqual([again.groups, again.merged], [0, 0]);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE email LIKE $1", [`%-${tag}@p.test`]);
  }
});

test("merge duplicates: when two agents both answered the same person, the clean-up stands back", async () => {
  const { query } = await import("../src/lib/db");
  const { createTicket } = await import("../src/lib/cx/inbox/store");
  const { previewMerge, mergeDuplicates } = await import("../src/lib/cx/inbox/merge");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID(), mate = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `owner-${tag}@p.test`]);
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Mate','x')", [mate, `mate-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Answered test',$3)", [pid, owner, `ans-${tag}.test`]);
  const actor = { id: owner, name: "Owner" };
  const mk = async (subject: string, handle: string) =>
    (await createTicket({ projectId: pid, channelKind: "facebook", contact: { name: handle, handles: { facebook: handle } } as never, subject, body: `${subject} body` })) as { id: string; number: number };
  const reply = async (ticketId: string, by: string, body: string) =>
    query("INSERT INTO cx_messages(id,ticket_id,direction,author_user_id,author_name,body,delivery) VALUES($1,$2,'out',$3,'x',$4,'sent')", [randomUUID(), ticketId, by, body]);
  try {
    const t1 = await mk("first", "riya.p");
    const t2 = await mk("second", "riya.p");
    const t3 = await mk("third", "riya.p");
    // Two different agents answered the same person in two different tickets: merging one into the other silently
    // would bury a reply a customer has already had, so this is the case a person has to look at.
    await reply(t1.id, owner, "answered once");
    await reply(t2.id, mate, "answered again");
    await reply(t2.id, mate, "and once more");

    const safe = await previewMerge(pid, { days: 30 });
    assert.equal(safe.groups, 0, "nothing merged by default");
    assert.equal(safe.skipped.length, 1);
    assert.equal(safe.skipped[0].keeper.number, t2.number, "the most-answered ticket is the one it would keep");
    assert.equal(safe.skipped[0].answered, 1, "one of the duplicates had been answered too");
    const r0 = await mergeDuplicates(pid, actor, { days: 30 });
    assert.equal(r0.merged, 0);
    assert.equal(r0.waiting, 1, "reported as waiting for a human, not as nothing to do");

    // Asked for explicitly, it merges into the most-answered ticket, so every reply ends up in one place.
    const r1 = await mergeDuplicates(pid, actor, { days: 30, skipAnswered: false });
    assert.equal(r1.merged, 2);
    const [out] = await query<{ n: number }>("SELECT count(*)::int AS n FROM cx_messages WHERE ticket_id=$1 AND direction='out'", [t2.id]);
    assert.equal(out.n, 3, "all three replies are together, none lost");
    for (const d of [t1, t3]) assert.equal((await query<{ status: string }>("SELECT status FROM cx_tickets WHERE id=$1", [d.id]))[0].status, "closed");
    // The keeper's first-response clock is the earliest reply that was really sent, not the merge's own timestamp.
    const [fr] = await query<{ fr: string | null; first: string }>(
      "SELECT t.first_response_at AS fr, (SELECT min(m.created_at) FROM cx_messages m WHERE m.ticket_id=t.id AND m.direction='out') AS first FROM cx_tickets t WHERE t.id=$1", [t2.id]);
    assert.ok(fr.fr);
    assert.equal(new Date(fr.fr!).getTime(), new Date(fr.first).getTime());
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE email LIKE $1", [`%-${tag}@p.test`]);
  }
});

test("merging by hand still reopens the ticket kept, and now carries the attachments and post key over", async () => {
  const { query } = await import("../src/lib/db");
  const { createTicket, mergeTickets } = await import("../src/lib/cx/inbox/store");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `owner-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Hand merge',$3)", [pid, owner, `hand-${tag}.test`]);
  const mk = async (subject: string) =>
    (await createTicket({ projectId: pid, channelKind: "email", contact: { name: "Asha", email: `asha-${tag}@p.test` } as never, subject, body: `${subject} body` })) as { id: string; number: number };
  try {
    const keep = await mk("the one we keep");
    const gone = await mk("the one folded in");
    // The ticket being kept was closed, and the other carries a file and the post it came from.
    await query("UPDATE cx_tickets SET status='closed' WHERE id=$1", [keep.id]);
    const fileId = randomUUID();
    await query("INSERT INTO cx_inbox_files(id,project_id,ticket_id,filename,mime,size,file,public_token) VALUES($1,$2,$3,'a.pdf','application/pdf',9,'x',$4)", [fileId, pid, gone.id, randomUUID()]);
    await query("INSERT INTO cx_ops_ticket_posts(ticket_id,project_id,post_key,post_url) VALUES($1,$2,$3,$4)", [gone.id, pid, `pk-${tag}`, `https://x.test/${tag}`]);

    assert.equal(await mergeTickets(pid, keep.id, [gone.id], "Owner"), 1);

    // Unchanged: a merge by hand wakes the ticket being kept, because an agent is about to work in it.
    assert.equal((await query<{ status: string }>("SELECT status FROM cx_tickets WHERE id=$1", [keep.id]))[0].status, "open");
    assert.equal((await query<{ status: string }>("SELECT status FROM cx_tickets WHERE id=$1", [gone.id]))[0].status, "closed");
    // New: the attachment and the post follow the conversation, so a later comment on that post does not revive the
    // ticket that was merged away.
    assert.equal((await query<{ ticket_id: string }>("SELECT ticket_id FROM cx_inbox_files WHERE id=$1", [fileId]))[0].ticket_id, keep.id);
    const posts = await query<{ ticket_id: string }>("SELECT ticket_id FROM cx_ops_ticket_posts WHERE project_id=$1 AND post_key=$2", [pid, `pk-${tag}`]);
    assert.deepEqual(posts.map((p) => p.ticket_id), [keep.id]);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE email LIKE $1", [`%-${tag}@p.test`]);
  }
});
