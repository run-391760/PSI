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
