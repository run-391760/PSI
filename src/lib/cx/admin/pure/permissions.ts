/** Roles and permissions (pure, fixture-tested). Page permissions gate routes; action permissions gate operations. */
export const PAGE_PERMS = [
  { key: "page:inbox", label: "Inbox" },
  { key: "page:contacts", label: "Contacts" },
  { key: "page:listening", label: "Listening & crisis" },
  { key: "page:publishing", label: "Publishing" },
  { key: "page:analytics", label: "Social analytics" },
  { key: "page:insights", label: "Reports & dashboards" },
  { key: "page:surveys", label: "Surveys" },
  { key: "page:quality", label: "Quality assessment" },
  { key: "page:knowledge", label: "Knowledge base" },
  { key: "page:settings.channels", label: "Settings: channels" },
  { key: "page:settings.team", label: "Settings: team & SLAs" },
  { key: "page:settings.automation", label: "Settings: automation" },
  { key: "page:settings.fields", label: "Settings: fields" },
  { key: "page:settings.queue", label: "Settings: queue" },
  { key: "page:settings.roles", label: "Settings: roles & security" },
  { key: "page:settings.alerts", label: "Settings: alerts" },
  { key: "page:settings.api", label: "Settings: API & webhooks" },
] as const;

/**
 * Features a person may use. Each belongs to a tab (the top-bar tab whose screens show it) and a group (how the
 * Users page lists it). Owners and admins have every feature; other people get their role's defaults unless an
 * admin ticks a different set for them (Settings → Users → Change role & access).
 */
export const ACTION_PERMS = [
  { key: "reply_public", label: "Reply to customers (comments, messages, emails)", group: "Replying", tab: "monitor" },
  { key: "reply_private", label: "Add internal notes", group: "Replying", tab: "monitor" },
  { key: "comment_from", label: "Choose which profile replies (Comment from)", group: "Replying", tab: "monitor" },
  { key: "templates", label: "Use response templates", group: "Replying", tab: "monitor" },
  { key: "kb_insert", label: "Knowledge base articles in replies", group: "Replying", tab: "monitor" },
  { key: "attach", label: "Attach files and screenshots", group: "Replying", tab: "monitor" },
  { key: "linkedin_tag", label: "Tag people in LinkedIn replies", group: "Replying", tab: "monitor" },
  { key: "send_email", label: "Email, forward and escalate from a ticket", group: "Replying", tab: "monitor" },
  { key: "manage_own_replies", label: "Edit or delete own posted replies", group: "Replying", tab: "monitor" },
  { key: "manage_replies", label: "Edit or delete anyone's posted replies", group: "Replying", tab: "monitor" },
  { key: "moderate_comments", label: "Hide or delete customers' comments on own posts", group: "Replying", tab: "monitor" },
  { key: "ai_suggest", label: "AI: suggest a reply and Ask AI", group: "AI & writing tools", tab: "monitor" },
  { key: "ai_rewrite", label: "AI: fix grammar and translate the draft", group: "AI & writing tools", tab: "monitor" },
  { key: "ai_summary", label: "AI: summarise a ticket", group: "AI & writing tools", tab: "monitor" },
  { key: "translate", label: "Translate customers' messages", group: "AI & writing tools", tab: "monitor" },
  { key: "dictate", label: "Dictate (speech to text)", group: "AI & writing tools", tab: "monitor" },
  { key: "status:open", label: "Set Open", group: "CRM status", tab: "monitor" },
  { key: "status:wip", label: "Set Work in progress", group: "CRM status", tab: "monitor" },
  { key: "status:follow_up", label: "Set Follow-up", group: "CRM status", tab: "monitor" },
  { key: "status:pending", label: "Set Pending", group: "CRM status", tab: "monitor" },
  { key: "status:on_hold", label: "Set On hold", group: "CRM status", tab: "monitor" },
  { key: "status:solved", label: "Set Resolved", group: "CRM status", tab: "monitor" },
  { key: "status:closed", label: "Set Closed (also a reply that closes the ticket)", group: "CRM status", tab: "monitor" },
  { key: "status:ignored", label: "Set Ignored", group: "CRM status", tab: "monitor" },
  { key: "status:reopened", label: "Reopen closed tickets", group: "CRM status", tab: "monitor" },
  { key: "new_ticket", label: "Create tickets by hand", group: "Tickets", tab: "monitor" },
  { key: "assign", label: "Assign / reassign tickets", group: "Tickets", tab: "monitor" },
  { key: "bulk", label: "Bulk actions on several tickets", group: "Tickets", tab: "monitor" },
  { key: "quick_actions", label: "Run Quick Actions", group: "Tickets", tab: "monitor" },
  { key: "classify", label: "Classify and edit fields", group: "Tickets", tab: "monitor" },
  { key: "content_tags", label: "Add / set tags", group: "Tickets", tab: "monitor" },
  { key: "triage", label: "Set priority, severity, sentiment and team", group: "Tickets", tab: "monitor" },
  { key: "tasks", label: "Tasks and reminders on tickets", group: "Tickets", tab: "monitor" },
  { key: "link_merge", label: "Merge tickets, child and parent tickets", group: "Tickets", tab: "monitor" },
  { key: "act_others", label: "Reply to and change tickets assigned to someone else", group: "Tickets", tab: "monitor" },
  { key: "download_attachments", label: "Download attachments", group: "Tickets", tab: "monitor" },
  { key: "filters", label: "Filter and search ticket lists", group: "Lists & views", tab: "monitor" },
  { key: "stats", label: "See the statistics strip", group: "Lists & views", tab: "monitor" },
  { key: "listening_act", label: "Act on listening mentions (ticket, read, spam, sentiment)", group: "Listening", tab: "monitor" },
  { key: "topics_manage", label: "Create, edit and delete listening topics", group: "Listening", tab: "monitor" },
  { key: "clusters_manage", label: "Create, edit and delete clusters (profile groups)", group: "Listening", tab: "monitor" },
  { key: "export", label: "Export tickets and reports", group: "Data", tab: "monitor" },
  { key: "export_all", label: "Export other people's tickets (not only own)", group: "Data", tab: "monitor" },
  { key: "delete", label: "Delete tickets and contacts", group: "Data", tab: "monitor" },
  { key: "view_pii", label: "See unmasked email / phone", group: "Privacy", tab: "monitor" },
  { key: "reveal_pii", label: "Reveal masked data (logged)", group: "Privacy", tab: "monitor" },
  { key: "manage_queue", label: "Pause agents, reset queues", group: "Admin", tab: "monitor" },
] as const;

export type PagePerm = (typeof PAGE_PERMS)[number]["key"];
export type ActionPerm = (typeof ACTION_PERMS)[number]["key"];
export type Permission = PagePerm | ActionPerm;
export type BaseRole = "owner" | "admin" | "supervisor" | "agent" | "viewer";

const ALL_PAGES = PAGE_PERMS.map((p) => p.key) as PagePerm[];
const ALL_ACTIONS = ACTION_PERMS.map((p) => p.key) as ActionPerm[];
const WORK_PAGES: PagePerm[] = ["page:inbox", "page:contacts", "page:knowledge"];

/** What agents could do before per-feature access existed: their defaults keep all of it. */
const AGENT_ACTIONS: ActionPerm[] = [
  "reply_public", "reply_private", "comment_from", "templates", "kb_insert", "attach", "linkedin_tag", "send_email", "manage_own_replies", "moderate_comments",
  "ai_suggest", "ai_rewrite", "ai_summary", "translate", "dictate",
  "status:open", "status:wip", "status:follow_up", "status:pending", "status:on_hold", "status:solved", "status:closed", "status:ignored", "status:reopened",
  "new_ticket", "assign", "bulk", "quick_actions", "classify", "content_tags", "triage", "tasks", "link_merge", "act_others", "download_attachments",
  "filters", "stats", "listening_act", "topics_manage", "clusters_manage", "export", "view_pii",
];
/** Look-only features: viewers keep them. */
const VIEW_ACTIONS: ActionPerm[] = ["filters", "stats", "translate", "ai_summary", "download_attachments"];
/**
 * Features that are new, or that the server did not check before per-feature access existed: existing custom roles
 * get them once (schema migration), so nobody loses something they could do. Admins trim them per person.
 */
export const ADDED_FEATURES: ActionPerm[] = [
  "comment_from", "templates", "kb_insert", "attach", "linkedin_tag", "send_email", "ai_suggest", "ai_rewrite", "ai_summary", "translate", "dictate",
  "status:reopened", "new_ticket", "triage", "tasks", "link_merge", "filters", "stats", "listening_act", "moderate_comments",
  "reply_public", "reply_private", "status:open", "status:wip", "status:follow_up", "status:pending", "status:on_hold", "status:solved", "status:closed", "status:ignored",
  "assign", "bulk", "classify", "content_tags", "download_attachments", "export",
  // Rights that existed in practice and have only now been given a name, so no role loses what it already did.
  // "export_all" is deliberately absent: exporting other people's tickets is granted on purpose, never inherited.
  "act_others", "topics_manage", "clusters_manage",
];

/** Defaults of the built-in roles. */
export const BUILT_IN: Record<BaseRole, { pages: PagePerm[]; actions: ActionPerm[] }> = {
  owner: { pages: ALL_PAGES, actions: ALL_ACTIONS },
  admin: { pages: ALL_PAGES, actions: ALL_ACTIONS },
  supervisor: {
    pages: ALL_PAGES.filter((p) => p !== "page:settings.roles" && p !== "page:settings.api"),
    actions: ALL_ACTIONS.filter((a) => a !== "delete" && a !== "view_pii"),
  },
  agent: { pages: [...WORK_PAGES, "page:listening"], actions: AGENT_ACTIONS },
  viewer: { pages: ["page:insights", "page:analytics", "page:listening"], actions: VIEW_ACTIONS },
};

export type RoleDef = { id: string; name: string; pages: string[]; actions: string[] };

/** The features a role gives (a custom role's list, else the built-in role's defaults). */
export function roleActions(base: BaseRole | null, custom: RoleDef | null): string[] {
  if (!base) return [];
  if (base === "owner" || base === "admin") return [...ALL_ACTIONS];
  const valid = new Set<string>(ALL_ACTIONS);
  return (custom ? custom.actions : BUILT_IN[base].actions).filter((a) => valid.has(a));
}

/** A person's own feature list, cleaned: known keys only, no repeats; null = follow the role. */
export function cleanActions(list: unknown): ActionPerm[] | null {
  if (!Array.isArray(list)) return null;
  const valid = new Set<string>(ALL_ACTIONS);
  return [...new Set(list.filter((a): a is ActionPerm => typeof a === "string" && valid.has(a)))];
}

/**
 * Effective permission set: a custom role replaces the built-in defaults; a person's own feature list (chosen by an
 * admin on the Users page) replaces the role's features; owners and admins keep everything.
 */
export function effectivePermissions(base: BaseRole | null, custom: RoleDef | null, own?: unknown): Set<string> {
  if (!base) return new Set();
  if (base === "owner" || base === "admin") return new Set<string>([...BUILT_IN.admin.pages, ...BUILT_IN.admin.actions]);
  const valid = new Set<string>(ALL_PAGES);
  const pages = (custom ? custom.pages : BUILT_IN[base].pages).filter((p) => valid.has(p));
  const actions = cleanActions(own) ?? roleActions(base, custom);
  return new Set<string>([...pages, ...actions]);
}

/** Feature groups of a tab, in catalogue order, for the Users page. */
export function featureGroups(tab: string) {
  const out: { group: string; items: { key: string; label: string }[] }[] = [];
  for (const p of ACTION_PERMS) {
    if (p.tab !== tab) continue;
    let g = out.find((x) => x.group === p.group);
    if (!g) out.push((g = { group: p.group, items: [] }));
    g.items.push({ key: p.key, label: p.label });
  }
  return out;
}

export function hasPermission(perms: Set<string>, p: Permission | `status:${string}`) {
  return perms.has(p);
}

/** Route → page permission, for page guards ("/cx/settings/queue" → "page:settings.queue"). */
export function pagePermForPath(path: string): PagePerm | null {
  const m = path.match(/^\/cx\/(?:settings\/([a-z-]+)|([a-z-]+))/);
  if (!m) return null;
  if (m[1]) {
    const key = `page:settings.${m[1]}` as PagePerm;
    return ALL_PAGES.includes(key) ? key : null;
  }
  const map: Record<string, PagePerm> = { inbox: "page:inbox", contacts: "page:contacts", listening: "page:listening", crisis: "page:listening", publishing: "page:publishing", analytics: "page:analytics", insights: "page:insights", reports: "page:insights", dashboards: "page:insights", surveys: "page:surveys", quality: "page:quality", knowledge: "page:knowledge" };
  return map[m[2]] ?? null;
}

export type ImportUserRow = { email: string; role: "admin" | "supervisor" | "agent" | "viewer"; team: string | null; customRole: string | null };
/** Parse a bulk user sheet: email, role (admin/supervisor/agent/viewer or a custom role name), team. */
export function parseUserImport(rows: string[][], customRoles: string[]): { rows: ImportUserRow[]; errors: string[] } {
  const out: ImportUserRow[] = [], errors: string[] = [];
  const base = ["admin", "supervisor", "agent", "viewer"];
  const body = rows[0] && /e-?mail/i.test(rows[0][0] ?? "") ? rows.slice(1) : rows;
  body.forEach((r, i) => {
    const email = (r[0] ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return errors.push(`Row ${i + 1}: "${r[0] ?? ""}" is not an email address.`);
    const roleRaw = (r[1] ?? "agent").trim();
    const custom = customRoles.find((c) => c.toLowerCase() === roleRaw.toLowerCase()) ?? null;
    const role = base.includes(roleRaw.toLowerCase()) ? (roleRaw.toLowerCase() as ImportUserRow["role"]) : "agent";
    if (!custom && roleRaw && !base.includes(roleRaw.toLowerCase())) errors.push(`Row ${i + 1}: unknown role "${roleRaw}", using Agent.`);
    out.push({ email, role, team: (r[2] ?? "").trim() || null, customRole: custom });
  });
  return { rows: out, errors };
}
