import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

test("a filter only a ticket can answer keeps listening mentions out of the list", async () => {
  const { listeningAllowed } = await import("../src/lib/cx/inbox/listening-filters");
  // Nothing set, or only filters a mention can answer: mentions belong in the list.
  assert.equal(listeningAllowed({}).show, true);
  assert.equal(listeningAllowed({ from: "2026-12-01", media: "instagram", q: "fees", scope: "x", sentiment: "positive" }).show, true);

  // A mention that never became a ticket has no status, assignee or priority, so it cannot match one.
  for (const k of ["status", "assignee", "priority", "severity", "tag", "team", "escalated", "reviewed", "attach", "cls", "post", "group", "queueFor"]) {
    const r = listeningAllowed({ [k]: "x" });
    assert.equal(r.show, false, k);
    assert.equal(r.blockedBy.length, 1, k);
  }
  // The reason is reported in the words the filter panel uses, so the list can explain the absence.
  assert.deepEqual(listeningAllowed({ status: "closed", assignee: "u1" }).blockedBy, ["Ticket status", "Assigned to"]);

  // "all" and empty values are not filters.
  assert.equal(listeningAllowed({ group: "all", tag: "", status: undefined }).show, true);

  // The list's view defaults to "open" whether or not anybody chose it, so it only counts when it was chosen.
  assert.equal(listeningAllowed({ view: "open" }).show, true, "the default view is not a choice");
  assert.equal(listeningAllowed({ view: "open" }, { viewChosen: true }).show, false);
  assert.equal(listeningAllowed({ view: "all" }, { viewChosen: true }).show, true, "the All view is not a narrowing");
});

test("listening mentions obey the media, profile and language filters they are shown under", async () => {
  const { query } = await import("../src/lib/db");
  const { listeningCards } = await import("../src/lib/cx/inbox/streams");
  const tag = randomUUID().slice(0, 8);
  const owner = randomUUID();
  await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Owner','x')", [owner, `l-${tag}@p.test`]);
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Listening test',$3)", [pid, owner, `l-${tag}.test`]);
  try {
    const brandTopic = randomUUID(), otherTopic = randomUUID();
    await query("INSERT INTO cx_topics(id,project_id,name,kind) VALUES($1,$2,'Parul University','brand')", [brandTopic, pid]);
    await query("INSERT INTO cx_topics(id,project_id,name,kind) VALUES($1,$2,'PU Reddit','competitor')", [otherTopic, pid]);
    const mention = (source: string, body: string, topic: string, language: string | null) =>
      query("INSERT INTO cx_mentions(id,project_id,topic_id,source,external_id,body,author,language,status) VALUES($1,$2,$3,$4,$5,$6,'someone',$7,'new')",
        [randomUUID(), pid, topic, source, randomUUID(), body, language]);
    await mention("instagram", "Coming soonn..!!paruluniversity", brandTopic, "en");
    await mention("x", "ROBOX International 2026 with CIRR, FET and WPI", otherTopic, "en");
    await mention("linkedin", "Great campus", brandTopic, "hi");

    const bodies = async (f: Parameters<typeof listeningCards>[1]) => (await listeningCards(pid, f)).map((c) => c.body.slice(0, 20)).sort();
    assert.equal((await listeningCards(pid, {})).length, 3, "unfiltered: every un-ticketed mention");

    // The reported bug: "Instagram Mentions" selected, a tweet listed beside it.
    const onlyInstagram = await listeningCards(pid, { media: "instagram" });
    assert.equal(onlyInstagram.length, 1);
    assert.equal(onlyInstagram[0].mediaType, "instagram");
    assert.ok(onlyInstagram[0].body.includes("paruluniversity"));

    // A media type only a ticket can have matches no mention, rather than matching all of them.
    assert.equal((await listeningCards(pid, { media: "instagram_mentions" })).length, 0);
    // An unknown media value is dropped, not treated as "no filter" — and not passed to the query.
    assert.equal((await listeningCards(pid, { media: "nonsense" })).length, 3);

    assert.equal((await bodies({ lang: "hi" })).length, 1, "language");
    assert.equal((await bodies({ channel: "x" })).length, 1, "channel");
    assert.equal((await bodies({ media: "instagram,x_public" })).length, 2, "several media types");

    // Profiles: a scope of one topic leaves the other topic's mentions out.
    const { encodeScope } = await import("../src/lib/cx/ops/scope-model");
    const scoped = await listeningCards(pid, { scope: encodeScope({ clusters: [], topics: [brandTopic], profiles: [] }) });
    assert.equal(scoped.length, 2);
    assert.ok(!scoped.some((c) => c.body.includes("ROBOX")));
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE id=$1", [owner]);
  }
});
