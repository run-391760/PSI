/** Admin ticket reviews: verdicts and the review shape (pure, client-safe; see reviews.ts). */
export const REVIEW_VERDICTS = [
  { id: "excellent", label: "Excellent" },
  { id: "good", label: "Good" },
  { id: "needs_improvement", label: "Needs improvement" },
  { id: "poor", label: "Poor" },
] as const;
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number]["id"];
export type TicketReview = { id: string; ticket_id: string; agent_id: string | null; agent_name: string | null; reviewer_name: string; rating: number; verdict: ReviewVerdict; comment: string; created_at: string; updated_at: string };
