import assert from "node:assert/strict";
import { test } from "node:test";
import { authorKeyOf, bucketOf, hashtagsOf, itemKeyOf, mentionedHandles, taggedProfiles, type OwnProfile } from "../src/lib/cx/inbox/bucket";

const PROFILES: OwnProfile[] = [
  { channelId: "ch-main", kind: "facebook", name: "Parul University", accountId: "1001", handles: ["ParulUniversity", "parul_university"] },
  { channelId: "ch-admissions", kind: "facebook", name: "Parul Admissions", accountId: "1002", handles: ["ParulAdmissions"] },
  { channelId: "ch-x", kind: "x", name: "Parul University", accountId: "2001", handles: ["ParulUniversity"] },
];
const item = (o: Partial<Parameters<typeof bucketOf>[0]>) => bucketOf(
  { source: "facebook", externalId: "e1", url: null, author: "Asha K", authorHandle: "asha.k", body: "", ...o },
  PROFILES,
);

test("hashtags and @-mentions are read out of the text", () => {
  assert.deepEqual(hashtagsOf("Great campus #ParulUniversity #placements2026 #ParulUniversity"), ["paruluniversity", "placements2026"]);
  assert.deepEqual(hashtagsOf(null), []);
  assert.deepEqual(mentionedHandles("hey @ParulUniversity and @ParulAdmissions pls help"), ["paruluniversity", "paruladmissions"]);
  // An email address is not an @-mention of a page, and the sentence's punctuation is not part of the handle.
  assert.deepEqual(mentionedHandles("write to me at asha@example.com"), []);
  assert.deepEqual(mentionedHandles("thanks @ParulUniversity."), ["paruluniversity"]);
  assert.deepEqual(mentionedHandles("no handles here"), []);
});

test("only an @-mention names a profile, not the brand's name in prose", () => {
  assert.deepEqual(taggedProfiles({ title: "", body: "Parul University is hiring" }, PROFILES), []);
  assert.deepEqual(taggedProfiles({ title: "", body: "@ParulUniversity is hiring" }, PROFILES), ["ch-main", "ch-x"]);
  assert.deepEqual(taggedProfiles({ title: "@ParulAdmissions", body: "" }, PROFILES), ["ch-admissions"]);
});

test("one item has one key however many routes bring it in", () => {
  // The page-comment feed and a listening search give the same post different ids but the same URL.
  const viaFeed = itemKeyOf({ source: "facebook", externalId: "1001_55", url: "https://www.facebook.com/1001_55" });
  const viaSearch = itemKeyOf({ source: "facebook", externalId: "fb-search-99", url: "https://m.facebook.com/1001_55/" });
  assert.equal(viaFeed, viaSearch);
  // With no URL the network's own id still identifies it.
  assert.equal(itemKeyOf({ source: "x", externalId: "7", url: null }), "x:7");
});

test("the same person is one author key whatever case or @ the network reports", () => {
  assert.equal(authorKeyOf({ source: "x", author: "Asha", authorHandle: "@Asha_K" }), "x:asha_k");
  assert.equal(authorKeyOf({ source: "x", author: "Asha", authorHandle: "asha_k" }), "x:asha_k");
  // Different networks are different people until a contact merge says otherwise.
  assert.notEqual(authorKeyOf({ source: "x", author: "A", authorHandle: "a_k" }), authorKeyOf({ source: "facebook", author: "A", authorHandle: "a_k" }));
});

test("a hashtag, or tagging us once, is one ticket", () => {
  const tagOnce = item({ body: "@ParulUniversity my result is missing" });
  assert.equal(tagOnce.reason, "tagged_profiles");
  // Facebook and X both answer to "ParulUniversity", so a Facebook post reaches the Facebook page only once.
  assert.equal(new Set(tagOnce.conversationKeys).size, tagOnce.conversationKeys.length);

  const hash = item({ body: "loving the fest #ParulUniversity" });
  assert.equal(hash.reason, "hashtag_or_keyword");
  assert.deepEqual(hash.audiences, ["brand"]);
  assert.equal(hash.conversationKeys.length, 1, "a hashtag opens one ticket, not one per post");

  // The same author posting twice with the hashtag lands in the same bucket.
  const again = item({ externalId: "e2", body: "second post #ParulUniversity" });
  assert.deepEqual(again.conversationKeys, hash.conversationKeys);
  assert.notEqual(again.itemKey, hash.itemKey, "but they are still two separate messages");
});

test("tagging two different pages is two tickets", () => {
  const b = item({ body: "@ParulUniversity @ParulAdmissions please confirm my seat" });
  assert.equal(b.reason, "tagged_profiles");
  assert.deepEqual(b.audiences.sort(), ["ch-admissions", "ch-main", "ch-x"].sort());
  assert.equal(b.conversationKeys.length, b.audiences.length);
  assert.equal(new Set(b.conversationKeys).size, b.conversationKeys.length, "one key per page, none repeated");
  // Each key names the same person and a different page.
  assert.ok(b.conversationKeys.every((k) => k.startsWith("facebook:asha.k|")));
});

test("a comment on one of our posts belongs to the page that owns the post", () => {
  const b = item({ channelId: "ch-admissions", body: "@ParulUniversity when is the merit list out?" });
  assert.equal(b.reason, "comment_on_post");
  assert.deepEqual(b.audiences, ["ch-admissions"], "the page whose post it is, not the page named in the text");
  assert.equal(b.conversationKeys.length, 1);
});

test("two people writing to the same page are two tickets", () => {
  const asha = item({ body: "@ParulUniversity hello" });
  const ravi = item({ authorHandle: "ravi.p", body: "@ParulUniversity hello" });
  assert.notDeepEqual(asha.conversationKeys, ravi.conversationKeys);
});

// ------------------------------------------------------------------ end to end, against the database

test("mentions bucket into tickets: one per person per page, duplicates skipped", async () => {
  const { randomUUID } = await import("node:crypto");
  const { query } = await import("../src/lib/db");
  const { createTicketFromMention } = await import("../src/lib/cx/listening/data");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `bk-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'QA bucket',$3)", [pid, owner, `bk-${tag}.test`]);
  try {
    const main = randomUUID(), adm = randomUUID();
    await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'facebook','Parul University',$3::jsonb)", [main, pid, JSON.stringify({ accountId: "1001", username: "ParulUniversity" })]);
    await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'facebook','Parul Admissions',$3::jsonb)", [adm, pid, JSON.stringify({ accountId: "1002", username: "ParulAdmissions" })]);

    let seq = 0;
    const mention = async (body: string, url: string | null, handle = "asha.k") => {
      const id = randomUUID();
      await query(
        "INSERT INTO cx_mentions(id,project_id,source,external_id,url,author,author_handle,body,published_at) VALUES($1,$2,'facebook',$3,$4,'Asha K',$5,$6,now())",
        [id, pid, `ext-${++seq}`, url, handle, body],
      );
      return id;
    };
    const msgCount = async (ticketId: string) => (await query<{ n: number }>("SELECT count(*)::int n FROM cx_messages WHERE ticket_id=$1", [ticketId]))[0].n;

    // 1. A hashtag post opens one ticket.
    const a = await createTicketFromMention(pid, await mention("Great fest #ParulUniversity", null));
    assert.equal(a.existing, false);
    assert.equal(a.alsoCreated, 0);

    // 2. The same person posts again with the hashtag: same conversation, so a message on the same ticket.
    const b = await createTicketFromMention(pid, await mention("Second post #ParulUniversity", null));
    assert.equal(b.ticketId, a.ticketId, "a hashtag campaign is one ticket per person, not one per post");
    assert.equal(b.threaded, true);
    assert.equal(await msgCount(a.ticketId), 2);

    // 2b. A keyword-only mention from the same person joins the same bucket: they named no particular page, so
    // there is one conversation with the brand, which is the whole point of the rule.
    const b2 = await createTicketFromMention(pid, await mention("Still waiting on my result", null));
    assert.equal(b2.ticketId, a.ticketId);
    assert.equal(await msgCount(a.ticketId), 3);

    // 3. The same post reaching us again by another route is not a second ticket. A fresh author, so the only
    // thing being tested is the item key.
    const url = "https://www.facebook.com/1001_77";
    const c1 = await createTicketFromMention(pid, await mention("Fees query", url, "dev.m"));
    const c2 = await createTicketFromMention(pid, await mention("Fees query", "https://m.facebook.com/1001_77/", "dev.m"));
    assert.equal(c2.ticketId, c1.ticketId, "the same canonical URL is the same item");
    assert.equal(c2.existing, true);
    assert.equal(c2.threaded, false);
    assert.equal(await msgCount(c1.ticketId), 1, "a duplicate adds no second copy of the message");

    // 4. Tagging two different pages opens one ticket per page.
    const d = await createTicketFromMention(pid, await mention("@ParulUniversity @ParulAdmissions confirm my seat", null, "ravi.p"));
    assert.equal(d.existing, false);
    assert.equal(d.alsoCreated, 1, "two pages tagged, two tickets");
    const ravi = await query<{ id: string; channel_id: string | null }>(
      "SELECT t.id, t.channel_id FROM cx_tickets t JOIN cx_contacts c ON c.id=t.contact_id WHERE t.project_id=$1 AND c.handles->>'facebook'='ravi.p'", [pid]);
    assert.equal(ravi.length, 2);
    assert.deepEqual(ravi.map((r) => r.channel_id).sort(), [adm, main].sort(), "one ticket per page, each filed to its page");

    // 5. A different person on the same page is their own ticket.
    const e = await createTicketFromMention(pid, await mention("Also asking #ParulUniversity", null, "meera.s"));
    assert.equal(e.existing, false);
    assert.notEqual(e.ticketId, a.ticketId);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});

test("the duplicate report groups tickets the rules would have put together, and changes nothing", async () => {
  const { randomUUID } = await import("node:crypto");
  const { query, transaction } = await import("../src/lib/db");
  const { duplicateGroups } = await import("../src/lib/cx/inbox/bucket-store");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `dg-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'QA dupes',$3)", [pid, owner, `dg-${tag}.test`]);
  try {
    const asha = randomUUID(), ravi = randomUUID();
    await query("INSERT INTO cx_contacts(id,project_id,name,handles) VALUES($1,$2,'Asha K',$3::jsonb)", [asha, pid, JSON.stringify({ facebook: "asha.k" })]);
    await query("INSERT INTO cx_contacts(id,project_id,name,handles) VALUES($1,$2,'Ravi P',$3::jsonb)", [ravi, pid, JSON.stringify({ facebook: "ravi.p" })]);
    let n = 0;
    const t = async (contact: string) => {
      const id = randomUUID();
      await query("INSERT INTO cx_tickets(id,project_id,number,subject,status,channel_kind,contact_id) VALUES($1,$2,$3,$4,'open','facebook',$5)", [id, pid, ++n, `T${n}`, contact]);
      return id;
    };
    await t(asha); await t(asha); await t(asha);
    await t(ravi);

    const before = (await query<{ n: number }>("SELECT count(*)::int n FROM cx_tickets WHERE project_id=$1", [pid]))[0].n;
    const groups = await transaction((q) => duplicateGroups(q, pid));
    assert.equal(groups.length, 1, "only Asha's three are a group; one ticket on its own is not");
    assert.equal(groups[0].tickets.length, 3);
    assert.equal(groups[0].audienceName, "the brand");
    assert.ok(groups[0].authorKey.includes("asha.k"));
    assert.deepEqual(groups[0].tickets.map((x) => x.number), [1, 2, 3], "oldest first, so the first is the one to keep");
    assert.equal((await query<{ n: number }>("SELECT count(*)::int n FROM cx_tickets WHERE project_id=$1", [pid]))[0].n, before, "the report merged nothing");
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});
