/** What can be done to an item on its network from the platform (pure, client-safe; see engage.ts). */
export type EngageTarget = { network: string; id: string };
export type Support = { like: boolean; reply: boolean; why?: string };

/** What can be done to this item on its network (pure; fixture-tested). */
export function engageSupport(t: EngageTarget): Support {
  const id = t.id ?? "";
  switch (t.network) {
    case "facebook":
      return id ? { like: true, reply: true } : { like: false, reply: false, why: "No Facebook post or comment id." };
    case "linkedin":
      return /^urn:li:(share|ugcPost|comment|activity):/.test(id) ? { like: true, reply: true } : { like: false, reply: false, why: "No LinkedIn post or comment id." };
    case "youtube":
      if (/^video:/.test(id)) return { like: true, reply: true };
      if (/^comment:/.test(id)) return { like: false, reply: true, why: "YouTube's API cannot like comments, only videos. You can reply." };
      return { like: false, reply: false, why: "Not a YouTube video or comment." };
    case "x":
      return /^\d{5,}$/.test(id) ? { like: true, reply: true } : { like: false, reply: false, why: "No X post id." };
    case "instagram":
      return { like: false, reply: false, why: "Instagram's API does not let apps like posts or comments. Reply from the inbox instead." };
    default:
      return { like: false, reply: false, why: "Liking from the platform is not available for this network." };
  }
}
