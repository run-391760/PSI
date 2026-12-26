/** Presentation labels only; routes, saved navigation ids and backend terminology stay stable. */
const LABELS: Record<string, string> = {
  "Omni-Channel Tickets": "Conversations",
  Tickets: "All conversations",
  "Queued Tickets": "Waiting queue",
  "My Tickets": "Assigned to me",
  "Responded Tickets": "Replied",
  "Ticketing view": "Conversation overview",
  "Ticket status": "Conversation status",
  "Queue UnAssigned": "Unassigned",
  // The sidebar panel lists who open conversations are assigned to, with a count each. It was headed "Active users",
  // which read as "people online now" and had people asking why a colleague who had gone home was listed.
  "Active users": "Assigned to",
};
export const cxLabel = (label: string) => LABELS[label] ?? label;
export const CX_TAB_LABELS = { monitor: "Engage", analytics: "Analyze", publish: "Publish", dashboard: "Dashboards" } as const;
