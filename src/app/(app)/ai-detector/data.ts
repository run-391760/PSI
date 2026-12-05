import "server-only";
import { requirePageUser } from "@/lib/auth";
import { getDoc, listDocs } from "@/lib/ai-studio/store";
import { humanizeAvailable } from "@/lib/ai-studio/humanize";
import { llmLabel } from "@/lib/providers/llm";

/** Everything the AI Detector & Humanizer page needs: the user's docs and the open one (?doc=). */
export async function loadStudio(sp: Record<string, string | string[] | undefined>) {
  const user = await requirePageUser();
  const docs = await listDocs(user.id);
  const wanted = typeof sp.doc === "string" ? sp.doc : null;
  const doc = wanted ? await getDoc(user.id, wanted) : null;
  return { user, docs, doc, aiOn: humanizeAvailable(), aiLabel: llmLabel() };
}

export type StudioData = Awaited<ReturnType<typeof loadStudio>>;
