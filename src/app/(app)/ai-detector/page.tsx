import type { Metadata } from "next";
import { StudioClient } from "@/components/ai-studio/studio-client";
import { Page, PageHeader } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { loadStudio } from "./data";

export const metadata: Metadata = { title: "AI Detector & Humanizer" };

export default async function AiDetectorPage({ searchParams }: PageProps<"/ai-detector">) {
  const data = await loadStudio(await searchParams);
  return (
    <Page wide>
      <PageHeader
        title="AI Detector & Humanizer"
        description="Check a draft for AI-style writing, copied or thin content and AI-search readiness, then improve it for clarity and natural tone while keeping every fact. Before/after versions and approvals are saved."
        meta={
          <>
            <Badge tone="brand">New</Badge>
            {data.detectors.length ? <Badge tone="good">Detectors: {data.detectors.join(", ")}</Badge> : <Badge tone="neutral">Detector: style heuristic (add a licensed key)</Badge>}
            {data.plagiarismOn ? <Badge tone="good">Plagiarism on</Badge> : <Badge tone="neutral">Plagiarism off</Badge>}
            {data.aiOn ? <Badge tone="good">Humanizer ready</Badge> : <Badge tone="neutral">Humanizer needs an AI key</Badge>}
          </>
        }
      />
      <StudioClient key={data.doc?.id ?? "new"} docs={data.docs} doc={data.doc} aiOn={data.aiOn} />
    </Page>
  );
}
