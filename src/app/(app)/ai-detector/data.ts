import "server-only";
import { requirePageUser } from "@/lib/auth";
import { licensedDetectorNames } from "@/lib/ai-studio/detectors";
import { humanizeAvailable } from "@/lib/ai-studio/humanize";
import { originalityConfigured } from "@/lib/ai-studio/originality";
import { getDoc, listDocs } from "@/lib/ai-studio/store";

/** Everything the AI Detector & Humanizer page needs: the user's docs and the open one (?doc=). */
export async function loadStudio(sp: Record<string, string | string[] | undefined>) {
  const user = await requirePageUser();
  const docs = await listDocs(user.id);
  const wanted = typeof sp.doc === "string" ? sp.doc : null;
  const doc = wanted ? await getDoc(user.id, wanted) : null;
  const detectors = licensedDetectorNames();
  return { user, docs, doc, aiOn: humanizeAvailable(), detectors, plagiarismOn: originalityConfigured() };
}

export type StudioData = Awaited<ReturnType<typeof loadStudio>>;
