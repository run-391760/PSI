/**
 * The download centre's templates and columns (pure).
 *
 * The template decides what one row *is* and which columns you get. Every other filter only decides which rows get
 * in. Getting that the wrong way round is the usual way a ticket export is misread, so each template says plainly
 * what a row means and which filters actually bite on it.
 */

export type ColumnDef = {
  key: string;
  header: string;
  /** Heading the column builder groups it under. */
  group: string;
  /** In the default set. */
  on: boolean;
  /** Part of "Include workflow": who it went to, when it was answered, and the turnaround times. */
  workflow?: boolean;
  /** Written as a number, so the sheet can total it. */
  numeric?: boolean;
};

export type FilterKey =
  | "dates" | "scope" | "media" | "search" | "irrelevant"
  | "status" | "dateBasis" | "separator" | "mentionKind" | "actionType" | "postType" | "workflow"
  /** Filters carried over from a Tickets or Queued Tickets toolbar that this form has no control of its own for. */
  | "carried";

export type TemplateId =
  | "tickets" | "messages" | "activity" | "archive"
  | "bookmarks" | "tasks" | "mentions" | "csat" | "posts";

export type TemplateDef = {
  id: TemplateId;
  label: string;
  /** What one row of this template is. Shown in the form and written into the file's "About" sheet. */
  row: string;
  description: string;
  filters: FilterKey[];
  /** Columns can be added, removed and renamed (Tickets and Messages, as in the reference tool). */
  customisable: boolean;
  /** Templates written as several sheets of one workbook. */
  parts?: Exclude<TemplateId, "archive">[];
};

export const TEMPLATES: TemplateDef[] = [
  {
    id: "tickets", label: "Tickets", row: "one row per ticket",
    description: "Status, assignment, both turnaround clocks, how it was closed, severity and your classifications.",
    filters: ["dates", "dateBasis", "scope", "media", "status", "search", "irrelevant", "separator", "workflow", "carried"],
    customisable: true,
  },
  {
    id: "messages", label: "Messages", row: "one row per message or mention",
    description: "The text itself, with author, link, sentiment, engagement and the ticket it belongs to.",
    filters: ["dates", "scope", "media", "search", "irrelevant", "mentionKind", "separator", "workflow"],
    customisable: true,
  },
  {
    id: "activity", label: "Ticket activity", row: "one row per action taken on a ticket",
    description: "Replies, notes, status changes, assignments and queue moves, with who did them and when.",
    filters: ["dates", "scope", "actionType"],
    customisable: false,
  },
  {
    id: "archive", label: "Complete archive (tickets + messages + activity)", row: "three sheets for the same period",
    description:
      "Tickets alone lose the conversation, and messages alone lose the handling. This writes all three for the same filters in one workbook, joined on Ticket Id, which is what an archive actually needs.",
    filters: ["dates", "dateBasis", "scope", "media", "status", "search", "irrelevant", "workflow"],
    customisable: false,
    parts: ["tickets", "messages", "activity"],
  },
  {
    id: "mentions", label: "Mentions tracker", row: "one row per listening mention",
    description: "Everything listening picked up, whether or not it became a ticket.",
    filters: ["dates", "scope", "media", "search", "irrelevant", "mentionKind"],
    customisable: false,
  },
  {
    id: "bookmarks", label: "Bookmarks", row: "one row per bookmark",
    description: "What you saved, the note you left on it and what it points at.",
    filters: ["dates", "search"],
    customisable: false,
  },
  {
    id: "tasks", label: "Tasks", row: "one row per task",
    description: "Tasks and their tickets, with owner, due date and how they ended.",
    filters: ["dates", "search"],
    customisable: false,
  },
  {
    id: "csat", label: "CSAT & survey answers", row: "one row per rating or survey answer",
    description: "Scores and comments, with the ticket and the agent they are about.",
    filters: ["dates", "scope"],
    customisable: false,
  },
  {
    id: "posts", label: "Brand posts", row: "one row per published or scheduled post",
    description: "What you published, when, to which profiles, and who approved it.",
    filters: ["dates", "scope", "postType"],
    customisable: false,
  },
];

export const templateById = (id: string): TemplateDef => TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];
export const templateHas = (t: TemplateDef, f: FilterKey) => t.filters.includes(f);

// ---------------------------------------------------------------- columns

const C = (key: string, header: string, group: string, on = true, extra: Partial<ColumnDef> = {}): ColumnDef => ({ key, header, group, on, ...extra });

/**
 * Ticket columns. The default set is exactly what the inbox's own ticket export has always written, so a download
 * taken here and one taken from the toolbar agree; `includeWorkflow: false` drops the assignment and turnaround
 * block for a plain list of what came in.
 *
 * `fields` are the brand's own ticket fields and `levels` how deep its classification tree goes: both are included
 * by default rather than left out, because an export missing the columns somebody set up is worse than a wide one.
 */
export function ticketColumns(ctx: { fields?: { key: string; label: string }[]; levels?: number } = {}): ColumnDef[] {
  const cls = Array.from({ length: Math.max(0, Math.min(9, ctx.levels ?? 0)) }, (_, i) => C(`cls${i + 1}`, `Classification ${i + 1}`, "Classification"));
  return [
    C("number", "Ticket #", "Ticket"), C("subject", "Subject", "Ticket"), C("link", "Link", "Ticket"),
    C("status", "Status", "Ticket"), C("priority", "Priority", "Ticket"), C("severity", "Severity", "Ticket"),
    C("channel", "Channel", "Source"), C("profile", "Profile", "Source"), C("media", "Media type", "Source", false),
    C("customer", "Customer", "Customer"), C("email", "Email", "Customer"), C("handle", "Handle", "Customer", false),
    C("assignee", "Assignee", "Workflow", true, { workflow: true }), C("team", "Team", "Workflow", true, { workflow: true }),
    C("tags", "Tags", "Ticket"), C("sentiment", "Sentiment", "Content"), C("intent", "Intent", "Content"), C("language", "Language", "Content"),
    C("created", "Created (IST)", "Dates"),
    C("assigned_at", "Assigned at (IST)", "Workflow", true, { workflow: true }),
    C("first_response", "First response (IST)", "Workflow", true, { workflow: true }),
    C("frt", "FRT (HH:MM:SS)", "Workflow", true, { workflow: true }),
    C("first_reply_by", "First reply by", "Workflow", true, { workflow: true }),
    C("replies", "Replies", "Workflow", true, { workflow: true, numeric: true }),
    C("notes", "Private notes", "Workflow", true, { workflow: true, numeric: true }),
    C("last_reply_by", "Last reply by", "Workflow", true, { workflow: true }),
    C("last_reply", "Last reply (IST)", "Workflow", true, { workflow: true }),
    C("resolved", "Resolved (IST)", "Workflow", true, { workflow: true }),
    C("resolution_time", "Resolution time (HH:MM:SS)", "Workflow", true, { workflow: true }),
    C("closed_by", "Closed by", "Workflow", true, { workflow: true }),
    C("closed_at", "Closed at (IST)", "Workflow", true, { workflow: true }),
    C("close_kind", "How it was closed", "Workflow", true, { workflow: true }),
    C("responded", "Responded", "Workflow", true, { workflow: true }),
    C("sla", "SLA", "SLA"), C("csat", "CSAT", "Quality"),
    C("messages", "Messages", "Volume", true, { numeric: true }), C("attachments", "Attachments", "Volume"),
    C("parent", "Parent", "Links"), C("children", "Child tickets", "Links", true, { numeric: true }),
    C("escalated", "Escalated (IST)", "SLA"), C("emails_sent", "Emails sent", "Volume", true, { numeric: true }),
    // Left out of the default set because they repeat the Link column, but they are what joins this file to the
    // Messages one, so an archive turns them on.
    C("ticket_id", "Ticket Id", "Links", false),
    C("first_response_due", "First response due (IST)", "SLA", false),
    C("resolution_due", "Resolution due (IST)", "SLA", false),
    C("queue_waited", "Waited in queue (HH:MM:SS)", "SLA", false),
    C("reopens", "Reopened", "Quality", false, { numeric: true }),
    ...cls,
    ...(ctx.fields ?? []).map((f) => C(`field:${f.key}`, f.label, "Your fields")),
  ];
}

/** Message columns: one row per message on a ticket, or per listening mention that never became one. */
export function messageColumns(ctx: { levels?: number } = {}): ColumnDef[] {
  const cls = Array.from({ length: Math.max(0, Math.min(9, ctx.levels ?? 0)) }, (_, i) => C(`cls${i + 1}`, `Classification ${i + 1}`, "Classification"));
  return [
    C("at", "Date & time (IST)", "Message"), C("direction", "Direction", "Message"), C("body", "Text", "Message"),
    C("link", "Link", "Message"), C("author", "Author", "Author"), C("handle", "Author handle", "Author"),
    C("followers", "Followers", "Author", false, { numeric: true }),
    C("channel", "Channel", "Source"), C("profile", "Topic / profile", "Source"), C("media", "Media type", "Source"),
    C("sentiment", "Sentiment", "Content"), C("intent", "Intent", "Content"), C("language", "Language", "Content"),
    C("country", "Country", "Content", false),
    C("ticket_number", "Ticket #", "Ticket"), C("ticket_subject", "Ticket subject", "Ticket"),
    C("ticket_status", "Ticket status", "Ticket", true, { workflow: true }),
    C("agent", "Sent by", "Workflow", true, { workflow: true }),
    C("delivery", "Delivery", "Workflow", true, { workflow: true }),
    C("attachments", "Attachments", "Message", false, { numeric: true }),
    C("engagement", "Engagement", "Engagement", false),
    C("is_ticket", "Became a ticket", "Ticket"),
    C("irrelevant", "Marked irrelevant", "Content", false),
    // The join keys. Tickets omits them by default too, which is how people end up unable to line the two files up.
    C("ticket_id", "Ticket Id", "Ticket", false),
    C("message_id", "Message Id", "Message", false),
    C("post_id", "Post Id", "Source", false),
    ...cls,
  ];
}

export function columnsFor(template: TemplateId, ctx: { fields?: { key: string; label: string }[]; levels?: number } = {}): ColumnDef[] {
  return template === "tickets" ? ticketColumns(ctx) : template === "messages" ? messageColumns(ctx) : [];
}

/**
 * The columns a download will actually write, in order (pure).
 *
 * `picked` is a saved or hand-built column set: keys in the order wanted, optionally renamed. Unknown keys are
 * dropped rather than written as empty columns. With no pick, the template's default set is used, minus the
 * workflow block when "Include workflow" is off.
 */
export function resolveColumns(
  all: ColumnDef[],
  opts: { picked?: { key: string; header?: string }[] | null; includeWorkflow?: boolean } = {},
): ColumnDef[] {
  const byKey = new Map(all.map((c) => [c.key, c]));
  const workflow = opts.includeWorkflow !== false;
  const base = opts.picked?.length
    ? opts.picked.map((p) => { const c = byKey.get(p.key); return c ? { ...c, header: p.header?.trim() || c.header } : null; }).filter((c): c is ColumnDef => !!c)
    : all.filter((c) => c.on);
  return workflow ? base : base.filter((c) => !c.workflow);
}

/** Headers made unique, so two columns renamed the same way do not collide in the sheet. */
export function headerRow(cols: ColumnDef[]): string[] {
  const seen = new Map<string, number>();
  return cols.map((c) => {
    const n = (seen.get(c.header) ?? 0) + 1;
    seen.set(c.header, n);
    return n === 1 ? c.header : `${c.header} (${n})`;
  });
}
