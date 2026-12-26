/**
 * The "Assigned to" panel's rows (pure): who open conversations sit with, and who is at the keyboard.
 *
 * It is built from the brand's team, not from whoever happens to hold a ticket. The panel used to list only people
 * with open work, so an agent who was online with an empty queue was invisible to their colleagues, and a person who
 * had left looked no different from one who had stepped out. Both complaints came from the same missing idea: the
 * roster and the workload are two different things, and the panel needs both.
 */

export type PanelPresence = {
  id: string; name: string;
  /** available | break | offline | unknown. "unknown" is nobody has been seen here, which is not "logged off". */
  status?: string;
  statusName?: string;
  paused?: boolean;
  stale?: boolean;
  lastSeenAt?: string | null;
};

export type PanelPerson = {
  id: string; name: string;
  /** Open conversations assigned to them under the page's filters. */
  n: number;
  presence?: PanelPresence;
  /** Still on the team and assignable. False means they hold work they can no longer be given. */
  member: boolean;
};

/** At the keyboard now: a status of "available" that something has actually backed up. */
export const isOnline = (p?: PanelPresence) => p?.status === "available" && !p.stale;
/** On shift: online, or away on a recorded break. Either way they are part of today, so the panel keeps them. */
const onShift = (p?: PanelPresence) => isOnline(p) || p?.status === "break";

/**
 * Merge the team with the per-assignee counts.
 *
 * `shown` is what to draw: everyone with open work, everyone on shift (even at zero, which is the whole point), and
 * whoever is currently filtered on. The rest — nothing open, nobody there — fold behind `hidden` so a large team
 * does not bury the filter; `showAll` opens them.
 */
export function assignedToPanel(
  roster: PanelPresence[],
  counts: { id: string; name: string; n: number }[],
  opts: { selected?: string | null; showAll?: boolean } = {},
) {
  const byId = new Map(counts.map((c) => [c.id, c]));
  const people: PanelPerson[] = roster.map((p) => ({ id: p.id, name: p.name, n: byId.get(p.id)?.n ?? 0, presence: p, member: true }));
  // Someone who has left, or who is only a viewer, can still be holding open conversations. Hiding them would hide
  // real work: it has to stay visible so a supervisor can see it and hand it on.
  for (const c of counts) if (!people.some((p) => p.id === c.id)) people.push({ id: c.id, name: c.name, n: c.n, member: false });
  people.sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));

  const keep = (p: PanelPerson) => p.n > 0 || onShift(p.presence) || p.id === opts.selected;
  const shown = opts.showAll ? people : people.filter(keep);
  return {
    people,
    shown,
    hidden: people.length - shown.length,
    /** How many of the team are at the keyboard now — the number the heading was wrongly implying. */
    online: people.filter((p) => p.member && isOnline(p.presence)).length,
    team: people.filter((p) => p.member).length,
  };
}
