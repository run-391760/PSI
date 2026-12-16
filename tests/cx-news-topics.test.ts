import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { newsEditionList, newsQueries } from "../src/lib/cx/listening/topic-query";

test("Google News: one search per rule, no literal AND, exclusions on each", () => {
  const qs = newsQueries({ contains: ["Parul University AND (ragging OR suicide)", "Parul University AND protest", "PIET Parul"], andContains: [], excluded: ["Zwarte Piet"], excludeSites: [] });
  assert.equal(qs.length, 3);
  assert.ok(qs.every((q) => !/\bAND\b/.test(q)), qs.join(" | "));
  assert.match(qs[0]!, /^"Parul University" \(ragging OR suicide\)/i);
  assert.ok(qs.every((q) => q.endsWith(`-"Zwarte Piet"`)));
  assert.equal(newsQueries({ contains: ["a", "b", "c"], andContains: [], excluded: [], excludeSites: [] }, 2).length, 2);
});

test("Google News editions follow the topic's languages", () => {
  assert.deepEqual(newsEditionList({ countries: [], languages: [] }, "IN").map((e) => e.ceid), ["IN:en"]);
  assert.deepEqual(newsEditionList({ countries: ["IN"], languages: ["hi", "gu"] }, "IN").map((e) => [e.hl, e.ceid, e.language]), [["hi", "IN:hi", "hi"], ["gu", "IN:gu", "gu"]]);
  assert.deepEqual(newsEditionList({ countries: ["IN"], languages: ["en", "hi"] }, "IN").map((e) => e.ceid), ["IN:en", "IN:hi"]);
});

test("a mention found by two topics counts for both", async () => {
  const { query } = await import("../src/lib/db");
  const { listTopics, exportMentions: listMentions, saveTopic, deleteTopic } = await import("../src/lib/cx/listening/data");
  const [p] = await query<{ id: string }>("SELECT id FROM projects ORDER BY created_at LIMIT 1");
  if (!p) return;
  const mk = (name: string) => saveTopic(p.id, { name: `${name} ${Date.now()}`, kind: "brand", keywords: ["x"], excluded: [], sources: [], languages: [], appIds: [], active: false });
  const a = await mk("Topic A"), b = await mk("Topic B");
  const id = randomUUID();
  try {
    await query("INSERT INTO cx_mentions(id,project_id,topic_id,source,external_id,author,title,body,published_at) VALUES($1,$2,$3,'news',$4,'X','t','b',now())", [id, p.id, a, `e2e-${id}`]);
    await query("INSERT INTO cx_mention_topics(mention_id,topic_id,project_id) VALUES($1,$2,$3),($1,$4,$3)", [id, a, p.id, b]);
    const topics = await listTopics(p.id);
    assert.equal(topics.find((t) => t.id === b)!.mentions, 1);
    const inB = await listMentions(p.id, { topic: b } as never);
    assert.ok(inB.some((m: { id: string }) => m.id === id));
  } finally {
    await query("DELETE FROM cx_mentions WHERE id=$1", [id]);
    await deleteTopic(p.id, a); await deleteTopic(p.id, b);
  }
});
