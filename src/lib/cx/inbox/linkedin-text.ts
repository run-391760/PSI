/**
 * LinkedIn text, as LinkedIn shows it (pure, client-safe; fixture-tested).
 *
 * Posts carry `commentary` in LinkedIn's "little text" format: mentions `@[Name](urn:li:person:…)` /
 * `@[Name](urn:li:organization:…)`, hashtags `{hashtag|\#|tag}`, and reserved characters escaped with a
 * backslash (| { } @ [ ] ( ) < > # \ * _ ~). Comments carry plain text plus `message.attributes`
 * (start/length + the mentioned member or organization). Both become clean text — names without the
 * markup, hashtags as #tag — plus spans the conversation view highlights the way LinkedIn does.
 */
export type LinkedInSpan =
  | { kind: "mention"; start: number; length: number; urn: string; name: string }
  | { kind: "hashtag"; start: number; length: number; tag: string };
export type LinkedInRich = { text: string; spans: LinkedInSpan[] };

const RESERVED = "|{}@[]()<>#\\*_~";

/** Read text up to an unescaped `stop` character, undoing backslash escapes. Returns [text, next index]. */
function readUntil(s: string, i: number, stop: string): [string, number] {
  let out = "";
  while (i < s.length && s[i] !== stop) {
    if (s[i] === "\\" && i + 1 < s.length) {
      out += s[i + 1];
      i += 2;
    } else out += s[i++];
  }
  return [out, i];
}

/** Parse LinkedIn little text (post commentary) into clean text and mention / hashtag spans. */
export function parseLittleText(src: string): LinkedInRich {
  const s = src ?? "";
  let text = "";
  const spans: LinkedInSpan[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    // Escaped reserved character: emit it literally.
    // LinkedIn also escapes some other punctuation (e.g. "\\–"); its apps show the character without the backslash.
    if (c === "\\" && i + 1 < s.length && (RESERVED.includes(s[i + 1]) || /[^\p{L}\p{N}\s]/u.test(s[i + 1]))) {
      text += s[i + 1];
      i += 2;
      continue;
    }
    // Mention: @[Fallback Name](urn:li:…) — LinkedIn shows the name only.
    if (c === "@" && s[i + 1] === "[") {
      const [name, close] = readUntil(s, i + 2, "]");
      if (s[close] === "]" && s[close + 1] === "(") {
        const [urn, end] = readUntil(s, close + 2, ")");
        if (s[end] === ")" && /^urn:li:/.test(urn)) {
          spans.push({ kind: "mention", start: text.length, length: name.length, urn, name });
          text += name;
          i = end + 1;
          continue;
        }
      }
    }
    // Hashtag template: {hashtag|#|tag} (the sign may be escaped or the full-width ＃).
    if (c === "{" && s.startsWith("{hashtag|", i)) {
      const [sign, afterSign] = readUntil(s, i + 9, "|");
      if (s[afterSign] === "|" && (sign === "#" || sign === "＃")) {
        const [tag, end] = readUntil(s, afterSign + 1, "}");
        if (s[end] === "}" && tag) {
          spans.push({ kind: "hashtag", start: text.length, length: tag.length + 1, tag });
          text += `#${tag}`;
          i = end + 1;
          continue;
        }
      }
    }
    text += c;
    i++;
  }
  return { text, spans };
}

/** Mentions of a comment (plain message.text + attributes) as spans; unknown attribute shapes are skipped. */
export function commentSpans(text: string, attributes: unknown): LinkedInSpan[] {
  if (!Array.isArray(attributes)) return [];
  const spans: LinkedInSpan[] = [];
  for (const a of attributes as Record<string, any>[]) {
    const start = Number(a?.start), length = Number(a?.length);
    if (!Number.isInteger(start) || !Number.isInteger(length) || start < 0 || length <= 0 || start + length > text.length) continue;
    const v = a?.value ?? {};
    const urn = String(
      v?.person?.person ?? v?.member?.member ?? v?.organization?.organization ?? v?.company?.company ??
      v?.["com.linkedin.common.MemberAttributedEntity"]?.member ?? v?.["com.linkedin.common.CompanyAttributedEntity"]?.company ?? "",
    );
    if (/^urn:li:(person|member|organization|company):/.test(urn)) spans.push({ kind: "mention", start, length, urn, name: text.slice(start, start + length) });
  }
  return spans.sort((x, y) => x.start - y.start);
}

/** True when stored text still holds raw little-text markup (messages saved before this was parsed). */
export const hasLittleMarkup = (s: string | null | undefined) => !!s && (/@\[[^\]]+\]\(urn:li:/.test(s) || s.includes("{hashtag|"));

/** A LinkedIn link for a mention: organizations have public pages; member ids are app-scoped, so none. */
export function mentionHref(urn: string): string | null {
  const org = /^urn:li:(?:organization|company):(\d+)$/.exec(urn);
  return org ? `https://www.linkedin.com/company/${org[1]}/` : null;
}

/**
 * A reply's text and LinkedIn mention attributes from the composer's chosen people. Each person is matched
 * to the first occurrence of "@Name" (or "Name") at or after the previous mention, the "@" is dropped as
 * LinkedIn shows names without it, and offsets are counted in UTF-16 units like LinkedIn's. Pure.
 */
export function buildCommentMentions(raw: string, people: { name: string; urn: string }[]) {
  let text = raw;
  const attributes: { start: number; length: number; value: Record<string, unknown> }[] = [];
  let from = 0;
  for (const p of people) {
    const name = p.name.trim();
    if (!name) continue;
    let at = text.indexOf(`@${name}`, from);
    if (at >= 0) text = text.slice(0, at) + text.slice(at + 1);
    else at = text.indexOf(name, from);
    if (at < 0) continue;
    const value = /^urn:li:(organization|company):/.test(p.urn) ? { organization: { organization: p.urn } } : { person: { person: p.urn } };
    attributes.push({ start: at, length: name.length, value });
    from = at + name.length;
  }
  return { text, attributes };
}
