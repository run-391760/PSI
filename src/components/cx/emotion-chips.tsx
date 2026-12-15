import { EMOTION_LABEL, type Emotion } from "@/lib/cx/sentiment-model";
import { cn } from "@/lib/utils";

const WARM = new Set(["joy", "pride", "gratitude", "love", "excitement", "hope", "humor"]);
const HOT = new Set(["anger", "frustration", "disappointment", "sadness", "fear", "concern"]);

/** The AI's reading beyond positive / negative: the main emotion, and whether it is sarcastic or humorous. */
export function EmotionChips({ emotion, sarcasm, humor, className }: { emotion?: string | null; sarcasm?: boolean | null; humor?: boolean | null; className?: string }) {
  const showEmotion = !!emotion && emotion !== "neutral" && !(humor && emotion === "humor");
  if (!showEmotion && !sarcasm && !humor) return null;
  const chip = "rounded px-1.5 py-0.5 text-[10.5px] font-semibold tracking-wide uppercase";
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)} title="Read by AI">
      {showEmotion && <span className={cn(chip, WARM.has(emotion!) ? "bg-good-soft text-good-ink" : HOT.has(emotion!) ? "bg-critical-soft text-critical-ink" : "bg-surface-3 text-text-2")}>{EMOTION_LABEL[emotion as Emotion] ?? emotion}</span>}
      {sarcasm && <span className={cn(chip, "bg-warning-soft text-warning-ink")} title="Says the opposite of what it means: read as negative">Sarcastic</span>}
      {humor && <span className={cn(chip, "bg-brand-soft text-link")}>Humor</span>}
    </span>
  );
}
