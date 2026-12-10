import { cn } from "@/lib/utils";

export function Wordmark({ workspace, className }: { workspace?: "CX" | "SEO"; className?: string }) {
  return (
    <span className={cn("whitespace-nowrap text-[17px] tracking-[-0.045em] text-text", className)}>
      <span className="font-extrabold">Nerve</span>{" "}<span className="font-medium">Signal</span>
      {workspace && <span className="ml-1 align-super text-[8px] font-semibold tracking-wider text-text-3">{workspace}</span>}
    </span>
  );
}
