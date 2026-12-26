import assert from "node:assert/strict";
import { test } from "node:test";

/** WP-K1: CX shell navigation data (src/components/shell/cx-nav.ts). */
const n = await import("../src/components/shell/cx-nav");
const prefs = await import("../src/lib/cx/ui/prefs-logic");

const q = (s = "") => new URLSearchParams(s);
const monitorItems = n.CX_NAV.filter((g) => g.tab === "monitor" && g.id !== "monitor-more").flatMap((g) => g.items);

test("cxTabFor follows the spec route rule", () => {
  assert.equal(n.cxTabFor("/cx"), "monitor");
  assert.equal(n.cxTabFor("/cx/inbox/queued"), "monitor");
  assert.equal(n.cxTabFor("/cx/settings/channels"), "monitor");
  assert.equal(n.cxTabFor("/cx/analytics"), "analytics");
  assert.equal(n.cxTabFor("/cx/publishing/calendar"), "publish");
  assert.equal(n.cxTabFor("/cx/dashboards/abc"), "dashboard");
  assert.equal(n.cxTabFor("/cx/analyticsx"), "monitor");
  assert.ok(n.isCxPath("/cx") && n.isCxPath("/cx/inbox") && !n.isCxPath("/cxo") && !n.isCxPath("/dashboard"));
});

test("MONITOR sidebar matches the Konnect groups and routes, all visible by default", () => {
  const groups = n.CX_NAV.filter((g) => g.tab === "monitor" && g.id !== "monitor-more");
  assert.deepEqual(groups.map((g) => g.label), ["Omni-Channel Tickets", "Listening", "Setup", "Reports", "Tasks"]);
  assert.deepEqual(
    monitorItems.map((i) => `${i.label}=${i.href}`),
    [
      "Tickets=/cx/inbox", "Queued Tickets=/cx/inbox/queued", "Bookmarks=/cx/bookmarks", "Download=/cx/download",
      "Social Listening=/cx/listening/platforms", "Crisis=/cx/crisis", "Streams=/cx/command/streams",
      "Settings=/cx/settings", "Tool activity=/cx/activity", "A/B Testing=/cx/ab-testing",
      "Reports=/cx/reports",
      "My Tasks=/cx/tasks?view=mine", "All Tasks=/cx/tasks?view=all",
    ],
  );
  // Removed from CX (duplicates or not needed): nowhere in the sidebar, the hamburger menu or search.
  const everywhere = [...n.CX_NAV.flatMap((g) => g.items), ...n.CX_SEARCH].map((i) => i.href.split("?")[0]);
  for (const gone of ["/cx/messages", "/cx/search", "/cx/listening/topics", "/cx", "/cx/listening", "/cx/listening/dashboards", "/cx/listening/reviews", "/cx/listening/ugc", "/cx/mentions-tracker", "/cx/quality", "/cx/surveys"])
    assert.ok(!everywhere.includes(gone), `${gone} is still linked`);
  assert.ok(monitorItems.every((i) => !i.defaultHidden));
  // The hamburger-only modules are in the customize menu but hidden by default.
  const more = n.CX_NAV.find((g) => g.id === "monitor-more")!;
  assert.ok(more.items.every((i) => i.defaultHidden));
  const visible = prefs.applyNavPrefs(n.CX_NAV, prefs.DEFAULT_NAV).map((g) => g.id);
  assert.ok(!visible.includes("monitor-more"));
});

test("pickActive: longest prefix, query params, defaults, aliases; hamburger-only pages highlight nothing", () => {
  assert.equal(n.pickActive("/cx/inbox", q(), monitorItems), "/cx/inbox");
  assert.equal(n.pickActive("/cx/inbox/queued", q(), monitorItems), "/cx/inbox/queued");
  assert.equal(n.pickActive("/cx/ticket/42", q(), monitorItems), "/cx/inbox");
  assert.equal(n.pickActive("/cx/settings/channels", q(), monitorItems), "/cx/settings");
  assert.equal(n.pickActive("/cx/reports/share-of-voice", q(), monitorItems), "/cx/reports");
  // Custom, one-click and download reports are reached from the Reports panel icons, so they highlight Reports.
  assert.equal(n.pickActive("/cx/reports/download", q(), monitorItems), "/cx/reports");
  // The topic editor opens from Settings → Topics; Quality and Surveys live under Settings.
  assert.equal(n.pickActive("/cx/listening/topics", q("topic=t1"), monitorItems), "/cx/settings");
  assert.equal(n.pickActive("/cx/settings/quality", q(), monitorItems), "/cx/settings");
  assert.equal(n.pickActive("/cx/listening/platforms", q("source=news"), monitorItems), "/cx/listening/platforms");
  assert.equal(n.pickActive("/cx/tasks", q("brand=b"), monitorItems), "/cx/tasks?view=mine");
  assert.equal(n.pickActive("/cx/tasks", q("view=all&brand=b"), monitorItems), "/cx/tasks?view=all");
  assert.equal(n.pickActive("/cx/tasks", q("view=overdue"), monitorItems), undefined);
  // Crisis and Streams are in the Listening group (the hamburger menu was removed).
  assert.equal(n.pickActive("/cx/crisis/playbooks", q(), monitorItems), "/cx/crisis");
  assert.equal(n.pickActive("/cx/command/streams", q(), monitorItems), "/cx/command/streams");
  assert.equal(n.pickActive("/cx/command", q(), monitorItems), undefined);
});

test("secondary panels: spec routes, admin pages highlight Admin, report query items", () => {
  const settings = n.CX_SETTINGS_PANEL.groups.flatMap((g) => g.items);
  assert.deepEqual(settings.map((i) => i.label), ["Group Details", "Omni-Channel Setup", "Topics", "Users", "Quality", "Surveys", "Clusters", "More Social Profiles", "LinkedIn People", "Integrated Apps", "All Apps", "Admin"]);
  assert.equal(n.pickActive("/cx/settings/quality/review/r1", q(), settings), "/cx/settings/quality");
  assert.equal(n.pickActive("/cx/settings/surveys/s1", q(), settings), "/cx/settings/surveys");
  assert.equal(n.pickActive("/cx/settings/team", q(), settings), "/cx/settings/admin");
  assert.equal(n.pickActive("/cx/settings/profile-groups", q(), settings), "/cx/settings/clusters");
  assert.equal(n.pickActive("/cx/settings/channels", q(), settings), "/cx/settings/channels");
  const reports = n.CX_REPORTS_PANEL.groups.flatMap((g) => g.items);
  assert.deepEqual(n.CX_REPORTS_PANEL.groups.map((g) => g.label), ["Social Listening", "Community Engagement", "Calls Analytics"]);
  assert.equal(n.pickActive("/cx/reports/tasks", q("view=mine"), reports), "/cx/reports/tasks?view=mine");
  assert.equal(n.pickActive("/cx/reports/tasks", q(), reports), "/cx/reports/tasks?view=all");
  assert.equal(n.pickActive("/cx/reports/calls", q("tab=agentwise"), reports), "/cx/reports/calls?tab=agentwise");
  // Serializable: no functions in panel data (server layouts pass it to a client component).
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(n.CX_REPORTS_PANEL)));
  assert.deepEqual(JSON.parse(JSON.stringify(n.CX_SETTINGS_PANEL)), n.CX_SETTINGS_PANEL);
});

test("keepParams carries ?brand= into CX links only", () => {
  assert.equal(n.keepParams("/cx/inbox", q("brand=b1&x=2")), "/cx/inbox?brand=b1");
  assert.equal(n.keepParams("/cx/tasks?view=all", q("brand=b1")), "/cx/tasks?view=all&brand=b1");
  assert.equal(n.keepParams("/cx/tasks?brand=own", q("brand=b1")), "/cx/tasks?brand=own");
  assert.equal(n.keepParams("/settings", q("brand=b1")), "/settings");
  assert.equal(n.keepParams("/cx/reports/sentiment", q("brand=b&scope=c.1&page=2"), ["brand", "scope"]), "/cx/reports/sentiment?brand=b&scope=c.1");
});

test("every sidebar item and the modules the old hamburger menu held are searchable", () => {
  const hrefs = new Set(n.CX_SEARCH.map((s) => s.href));
  for (const i of n.CX_NAV.flatMap((g) => g.items)) assert.ok(hrefs.has(i.href), i.href);
  for (const h of ["/cx/settings/alerts", "/cx/compose", "/cx/profile", "/cx/plan", "/cx/command", "/cx/crisis", "/cx/command/streams", "/cx/contacts", "/cx/knowledge", "/cx/ask"]) assert.ok(hrefs.has(h), h);
  assert.equal(hrefs.size, n.CX_SEARCH.length);
});
