import { Page } from "@/components/shell/page";
import { Skeleton } from "@/components/ui/feedback";

export default function LoadingCxWorkspace() {
  return (
    <Page wide>
      <div role="status" aria-label="Loading workspace" className="space-y-4">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    </Page>
  );
}
