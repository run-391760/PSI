"use client";

import { useEffect, useRef } from "react";

/**
 * The "Send name to Nerve Signal" bookmark. Run on a LinkedIn post in the user's own signed-in browser, it reads
 * the post author's name and profile link from the page, then opens Nerve Signal's save window. If LinkedIn changed
 * its page and the name can't be found, it asks for the name instead.
 */
export function bookmarkletCode(origin: string) {
  // Plain JavaScript (not a compiled function's text, which can carry bundler helpers that don't exist on LinkedIn).
  const js = [
    "(function(O){",
    "var q=function(s){return document.querySelector(s)};",
    "var e=q(\".update-components-actor__title span[aria-hidden='true']\")||q(\".update-components-actor__name span[aria-hidden='true']\")||q(\".update-components-actor__title\")||q(\".feed-shared-actor__name\")||q(\".update-components-actor__name\");",
    "var n=(e&&e.innerText)||\"\";",
    "if(!n){var g=q(\"meta[property='og:title']\");var m=g&&/^(.+?)\\s+(?:on LinkedIn|posted on the topic)/i.exec(g.content);n=m?m[1]:\"\";}",
    "if(!n){n=prompt(\"Nerve Signal: couldn't find the author's name on this page. Type it:\")||\"\";}",
    "if(!n)return;",
    "var a=q(\"a.update-components-actor__meta-link\")||q(\"a.update-components-actor__image\")||q(\"a.feed-shared-actor__container-link\")||q(\"a[href*='/in/']\");",
    "var h=/[#&]ns=([^&]+)/.exec(location.hash);",
    "var p=new URLSearchParams({name:n.split(\"\\n\")[0].trim(),link:a?a.href:\"\",url:location.href,ns:h?decodeURIComponent(h[1]):\"\"});",
    "window.open(O+\"/linkedin-name?\"+p.toString(),\"nerve-signal-name\",\"width=440,height=300\");",
    "})(" + JSON.stringify(origin) + ");void 0",
  ].join("");
  return "javascript:" + encodeURIComponent(js);
}

/** A draggable bookmark link (React blocks javascript: hrefs in JSX, so it's set on the element directly). */
export function BookmarkletLink({ origin }: { origin: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => { ref.current?.setAttribute("href", bookmarkletCode(origin)); }, [origin]);
  return (
    <a ref={ref} onClick={(e) => { e.preventDefault(); alert("Drag this button to your bookmarks bar, then click it on a LinkedIn post."); }}
      className="inline-flex cursor-grab items-center gap-1.5 rounded-md border-2 border-dashed border-link bg-brand-soft px-3 py-1.5 text-[13px] font-semibold text-link">
      ★ Send name to Nerve Signal
    </a>
  );
}
