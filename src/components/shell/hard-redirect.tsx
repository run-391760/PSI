"use client";

import { useEffect } from "react";

/**
 * Full-page redirect for the app layout's access rules during in-app navigation. A layout is shared by sibling pages
 * and not re-rendered when moving between them, so a redirect() thrown in it is replayed by the client router on the
 * target page and loops (hundreds of requests per second). A full page load gets a fresh layout for the target.
 */
export function HardRedirect({ to }: { to: string }) {
  useEffect(() => { window.location.replace(to); }, [to]);
  return null;
}
