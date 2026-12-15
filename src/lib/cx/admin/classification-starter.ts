type S = "positive" | "neutral" | "negative" | null;
type Node = { label: string; sentiment?: S; children?: { label: string; sentiment?: S }[] };

/**
 * Starter classification tree for a university's social inbox (Settings → Fields → Classification edits it).
 * Built for bucketing tickets and spotting sudden rises in a theme (Crisis → Rising classifications).
 */
export const UNIVERSITY_CLASSIFICATIONS: Node[] = [
  { label: "Admissions", children: [{ label: "Enquiry" }, { label: "Eligibility & documents" }, { label: "Application status" }, { label: "Counselling & seat allotment" }] },
  { label: "Fees & scholarships", children: [{ label: "Fee structure" }, { label: "Refund", sentiment: "negative" }, { label: "Scholarship" }, { label: "Payment issue", sentiment: "negative" }] },
  { label: "Academics & exams", children: [{ label: "Results" }, { label: "Exam schedule" }, { label: "Faculty & teaching" }, { label: "Certificates & documents" }] },
  { label: "Placements & careers", children: [{ label: "Placement query" }, { label: "Placement complaint", sentiment: "negative" }, { label: "Internships" }] },
  { label: "Campus life", children: [{ label: "Hostel" }, { label: "Food & mess" }, { label: "Transport" }, { label: "Events & clubs" }] },
  { label: "Safety & wellbeing", sentiment: "negative", children: [{ label: "Ragging or harassment", sentiment: "negative" }, { label: "Health & medical" }, { label: "Security incident", sentiment: "negative" }] },
  { label: "Infrastructure & facilities", children: [{ label: "Classrooms & labs" }, { label: "Wi-Fi & IT" }, { label: "Library" }] },
  { label: "Praise & congratulations", sentiment: "positive", children: [{ label: "Achievement or award", sentiment: "positive" }, { label: "Alumni pride", sentiment: "positive" }, { label: "Event appreciation", sentiment: "positive" }] },
  { label: "Complaint", sentiment: "negative", children: [{ label: "Staff behaviour", sentiment: "negative" }, { label: "Service delay", sentiment: "negative" }, { label: "Other complaint", sentiment: "negative" }] },
  { label: "Media & reputation", children: [{ label: "News coverage" }, { label: "Misinformation or fake news", sentiment: "negative" }, { label: "Influencer or creator" }] },
  { label: "Partnerships & business", children: [{ label: "Collaboration request" }, { label: "Vendor or sales pitch" }] },
  { label: "Spam or irrelevant" },
];
