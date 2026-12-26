import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { displayPresence, GONE_MIN, MANUAL_STALE_MIN } from "../src/lib/cx/admin/presence";

const NOW = Date.parse("2026-12-26T10:00:00.000Z");
const minsAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

test("displayPresence: never seen here is 'unknown', not 'offline'", () => {
  // The panel drew anyone without a stored status as a hollow circle labelled Offline, which told people a colleague
  // had logged out when the app had never heard of them in this brand at all.
  assert.deepEqual(displayPresence({ known: false }, NOW), { kind: "unknown", stale: false });
  assert.deepEqual(displayPresence({ status: null }, NOW), { kind: "unknown", stale: false });
  assert.deepEqual(displayPresence({ status: undefined, lastSeenAt: minsAgo(1) }, NOW), { kind: "unknown", stale: false });
});

test("displayPresence: Available is believed only while a browser is still reporting in", () => {
  // Automatic presence: the heartbeat is the evidence.
  assert.deepEqual(displayPresence({ status: "available", presence: "auto", lastSeenAt: minsAgo(1), known: true }, NOW), { kind: "available", stale: false });
  assert.deepEqual(displayPresence({ status: "available", presence: "auto", lastSeenAt: minsAgo(GONE_MIN + 1), known: true }, NOW), { kind: "offline", stale: true });
  // A status somebody picked by hand gets longer, because they said so — but not for ever. This is the case that put
  // people who had gone home at the top of the panel with a green dot.
  assert.deepEqual(displayPresence({ status: "available", presence: "manual", lastSeenAt: minsAgo(GONE_MIN + 1), known: true }, NOW), { kind: "available", stale: false });
  assert.deepEqual(displayPresence({ status: "available", presence: "manual", lastSeenAt: minsAgo(MANUAL_STALE_MIN + 1), known: true }, NOW), { kind: "offline", stale: true });
  // Stored Available with no heartbeat at all is a claim with nothing behind it.
  assert.deepEqual(displayPresence({ status: "available", presence: "manual", lastSeenAt: null, known: true }, NOW), { kind: "offline", stale: true });
});

test("displayPresence: a break or an offline status is taken at its word and is never 'stale'", () => {
  assert.deepEqual(displayPresence({ status: "break", presence: "manual", lastSeenAt: minsAgo(600), known: true }, NOW), { kind: "break", stale: false });
  assert.deepEqual(displayPresence({ status: "offline", presence: "auto", lastSeenAt: null, known: true }, NOW), { kind: "offline", stale: false });
});

test("peoplePresence covers everyone who can hold a ticket, not only the queue's agents", async () => {
  const { query } = await import("../src/lib/db");
  const { peoplePresence } = await import("../src/lib/cx/admin/presence");
  const { queueAgents, setAgentStatus } = await import("../src/lib/cx/admin/queue");
  const tag = randomUUID().slice(0, 8);
  const user = async (name: string) => { const id = randomUUID(); await query("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,$3,'x')", [id, `${name}-${tag}@p.test`, name]); return id; };
  const owner = await user("owner"), sup = await user("super"), agent = await user("agent"), quiet = await user("quiet");
  const pid = randomUUID();
  await query("INSERT INTO projects(id,owner_id,name,domain) VALUES($1,$2,'Presence',$3)", [pid, owner, `pres-${tag}.test`]);
  try {
    await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'supervisor')", [randomUUID(), pid, sup]);
    for (const u of [agent, quiet]) await query("INSERT INTO cx_members(id,project_id,user_id,role) VALUES($1,$2,$3,'agent')", [randomUUID(), pid, u]);

    // Only the agents are in the queue's rotation: that is why reading presence from it hid everyone else.
    const queued = await queueAgents(pid);
    assert.deepEqual(queued.map((a) => a.id).sort(), [agent, quiet].sort());

    const people = await peoplePresence(pid);
    assert.deepEqual(people.map((p) => p.id).sort(), [owner, sup, agent, quiet].sort(), "the whole team, supervisors and the owner included");
    assert.deepEqual(people.filter((p) => p.inQueue).map((p) => p.id).sort(), [agent, quiet].sort());

    // Nobody has signed in yet, so nobody is reported as having logged off.
    assert.ok(people.every((p) => p.status === "unknown"), "unknown until somebody is actually seen");
    assert.equal(people.find((p) => p.id === sup)!.statusName, "Never seen here");

    // One agent goes available with a fresh heartbeat; the other stays unseen.
    await setAgentStatus(pid, agent, "available", "agent");
    await query("UPDATE cx_admin_agents SET last_seen_at=now(), presence='auto' WHERE project_id=$1 AND user_id=$2", [pid, agent]);
    const after = await peoplePresence(pid);
    assert.equal(after.find((p) => p.id === agent)!.status, "available");
    assert.equal(after.find((p) => p.id === quiet)!.status, "unknown");

    // The same agent walks away: the stored status still says Available, the panel does not.
    await query("UPDATE cx_admin_agents SET last_seen_at=now() - interval '2 hours' WHERE project_id=$1 AND user_id=$2", [pid, agent]);
    const stale = (await peoplePresence(pid)).find((p) => p.id === agent)!;
    assert.equal(stale.status, "offline");
    assert.equal(stale.stale, true, "flagged, so the panel can say when they were really last seen");
    // The queue engine still reads the stored status, so assignment behaviour is untouched by the display rule.
    assert.equal((await queueAgents(pid)).find((a) => a.id === agent)!.status, "available");
    assert.equal((await queueAgents(pid)).find((a) => a.id === agent)!.stale, true);
  } finally {
    await query("DELETE FROM projects WHERE id=$1", [pid]);
    await query("DELETE FROM users WHERE email LIKE $1", [`%-${tag}@p.test`]);
  }
});

// ---------------------------------------------------------------- the "Assigned to" panel rows

test("assignedToPanel: an online colleague with nothing open is still listed", async () => {
  const { assignedToPanel } = await import("../src/lib/cx/inbox/people-panel");
  // Asha holds the work; Ravi is online with an empty queue; Meera went home.
  const roster = [
    { id: "asha", name: "Asha", status: "offline", statusName: "Offline" },
    { id: "ravi", name: "Ravi", status: "available", statusName: "Available" },
    { id: "meera", name: "Meera", status: "offline", statusName: "Offline" },
  ];
  const counts = [{ id: "asha", name: "Asha", n: 207 }];

  const r = assignedToPanel(roster, counts);
  // This is the complaint: Ravi was invisible to everyone because the list was built from ticket holders alone.
  assert.deepEqual(r.shown.map((p) => p.id), ["asha", "ravi"]);
  assert.equal(r.shown.find((p) => p.id === "ravi")!.n, 0, "listed at zero, which is the point");
  // Meera has nothing open and is not there: folded away rather than padding the filter.
  assert.equal(r.hidden, 1);
  assert.deepEqual(assignedToPanel(roster, counts, { showAll: true }).shown.map((p) => p.id), ["asha", "meera", "ravi"]);
  // The count the heading used to imply: people at the keyboard, not tickets.
  assert.equal(r.online, 1);
  assert.equal(r.team, 3);
});

test("assignedToPanel: somebody filtered on stays visible, and work held by a non-member is never hidden", async () => {
  const { assignedToPanel } = await import("../src/lib/cx/inbox/people-panel");
  const roster = [{ id: "asha", name: "Asha", status: "offline" }, { id: "ravi", name: "Ravi", status: "offline" }];
  // Manju is not on the team any more but still holds 207 open conversations: hiding her would hide the work.
  const counts = [{ id: "manju", name: "Manju", n: 207 }];
  const r = assignedToPanel(roster, counts, { selected: "ravi" });
  assert.deepEqual(r.shown.map((p) => p.id), ["manju", "ravi"], "the one being filtered on is kept, however quiet");
  assert.equal(r.shown.find((p) => p.id === "manju")!.member, false, "marked, so the panel can say why she is there");
  assert.equal(r.online, 0);
  assert.equal(r.team, 2, "the team is the team; somebody who has left does not count towards it");
});

test("assignedToPanel: a stale Available is not counted as online, and a break keeps someone on the list", async () => {
  const { assignedToPanel, isOnline } = await import("../src/lib/cx/inbox/people-panel");
  const roster = [
    { id: "gone", name: "Gone", status: "available", stale: true },
    { id: "lunch", name: "Lunch", status: "break", statusName: "Lunch" },
    { id: "here", name: "Here", status: "available" },
    { id: "never", name: "Never", status: "unknown" },
  ];
  const r = assignedToPanel(roster, []);
  assert.equal(r.online, 1, "only the one actually reporting in");
  assert.equal(isOnline({ id: "x", name: "x", status: "available", stale: true }), false);
  // On a break is still part of today, so they stay on the list; never-seen and stale fold away.
  assert.deepEqual(r.shown.map((p) => p.id), ["here", "lunch"]);
  assert.equal(r.hidden, 2);
});
