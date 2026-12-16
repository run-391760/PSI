import assert from "node:assert/strict";
import { test } from "node:test";

test("saving a topic keeps its keywords and exclusions (create, edit, read back)", async () => {
  const { query } = await import("../src/lib/db");
  const { listTopics, saveTopic, deleteTopic } = await import("../src/lib/cx/listening/data");
  const [p] = await query<{ id: string }>("SELECT id FROM projects ORDER BY created_at LIMIT 1");
  if (!p) return; // empty database: nothing to save into
  const base = { name: `Regression topic ${Date.now()}`, kind: "brand", keywords: ["Parul University", "PIET Parul"], excluded: [], sources: [], languages: [], appIds: [], active: false } as const;
  const id = await saveTopic(p.id, { ...base, keywords: [...base.keywords], excluded: [], sources: [], languages: [], appIds: [] });
  try {
    await saveTopic(p.id, { ...base, keywords: ["Parul University"], excluded: ["Zwarte Piet", "Piet Mondrian"], sources: [], languages: [], appIds: [], excludeSites: ["example.com"] }, id);
    const t = (await listTopics(p.id)).find((x) => x.id === id)!;
    assert.deepEqual(t.keywords, ["Parul University"]);
    assert.deepEqual(t.excluded, ["Zwarte Piet", "Piet Mondrian"]);
    assert.deepEqual((t as unknown as { exclude_sites: string[] }).exclude_sites, ["example.com"]);
  } finally {
    await deleteTopic(p.id, id);
  }
});

test("adding an exclusion removes stored mentions that contain it (whole words only; tickets and other topics kept)", async () => {
  const { query } = await import("../src/lib/db");
  const { saveTopic, deleteTopic } = await import("../src/lib/cx/listening/data");
  const [p] = await query<{ id: string }>("SELECT id FROM projects ORDER BY created_at LIMIT 1");
  if (!p) return;
  const base = { kind: "brand", keywords: ["PIET Parul"], sources: [], languages: [], appIds: [], active: false } as const;
  const a = await saveTopic(p.id, { ...base, name: `Prune A ${Date.now()}`, keywords: ["PIET Parul"], excluded: [], sources: [], languages: [], appIds: [] });
  const b = await saveTopic(p.id, { ...base, name: `Prune B ${Date.now()}`, keywords: ["Piet"], excluded: [], sources: [], languages: [], appIds: [] });
  const mk = async (ext: string, title: string, topics: string[]) => {
    const id = `prune-${ext}-${Date.now()}`;
    await query("INSERT INTO cx_mentions(id,project_id,topic_id,source,external_id,title) VALUES($1,$2,$3,'reddit',$1,$4)", [id, p.id, topics[0], title]);
    for (const t of topics) await query("INSERT INTO cx_mention_topics(mention_id,topic_id,project_id) VALUES($1,$2,$3)", [id, t, p.id]);
    return id;
  };
  try {
    const dutch = await mk("dutch", "Zwarte Piet debat in Amsterdam", [a]);
    const shared = await mk("shared", "Zwarte Piet en Sinterklaas", [a, b]);
    const keep = await mk("keep", "PIET Parul placement drive 2026", [a]);
    const pieter = await mk("pieter", "Zwarte Pieter is not a match", [a]);
    await saveTopic(p.id, { ...base, name: `Prune A ${Date.now()}`, excluded: ["Zwarte Piet"], keywords: ["PIET Parul"], sources: [], languages: [], appIds: [] }, a);
    const left = await query<{ id: string; topic_id: string | null }>("SELECT id, topic_id FROM cx_mentions WHERE id = ANY($1::text[])", [[dutch, shared, keep, pieter]]);
    const by = new Map(left.map((r) => [r.id, r.topic_id]));
    assert.equal(by.has(dutch), false, "excluded mention with no other topic is deleted");
    assert.equal(by.get(shared), b, "mention another topic still holds moves to that topic");
    assert.equal(by.get(keep), a);
    assert.equal(by.get(pieter), a, "whole-word match: Pieter is not Piet");
    await query("DELETE FROM cx_mentions WHERE id = ANY($1::text[])", [[shared, keep, pieter]]);
  } finally {
    await deleteTopic(p.id, a);
    await deleteTopic(p.id, b);
  }
});
