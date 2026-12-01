import { NetworkIcon } from "@/components/cx/network-icon";
import { sourceLabel } from "@/lib/cx/listening/sources";
import { cn } from "@/lib/utils";

export function SourceIcon({ source, className, withLabel }: { source: string; className?: string; withLabel?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-text-2", className)} title={sourceLabel(source)}>
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg">
        <NetworkIcon kind={source} className="h-5 w-5" />
      </span>
      {withLabel ? <span className="text-[12.5px]">{sourceLabel(source)}</span> : <span className="sr-only">{sourceLabel(source)}</span>}
    </span>
  );
}
