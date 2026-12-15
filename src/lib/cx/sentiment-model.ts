/** AI emotions and their labels (pure, client-safe; see sentiment-ai.ts). */
/** Emotions the model chooses from (one, the strongest). Kept short so reports stay readable. */
export const EMOTIONS = ["joy", "pride", "gratitude", "love", "excitement", "humor", "hope", "neutral", "confusion", "concern", "disappointment", "frustration", "anger", "sadness", "fear"] as const;
export type Emotion = (typeof EMOTIONS)[number];
export const EMOTION_LABEL: Record<Emotion, string> = {
  joy: "Joy", pride: "Pride", gratitude: "Gratitude", love: "Love / admiration", excitement: "Excitement", humor: "Humor / banter", hope: "Hope",
  neutral: "Neutral", confusion: "Confusion", concern: "Concern", disappointment: "Disappointment", frustration: "Frustration", anger: "Anger", sadness: "Sadness", fear: "Fear / anxiety",
};
