import { NextResponse } from "next/server";

/** Expose the request path to server components (the (app) layout reads it to enforce SEO tab access). */
export function middleware(request: Request) {
  const headers = new Headers(request.headers);
  headers.set("x-pathname", new URL(request.url).pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Everything except static assets and Next internals.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp|css|js|map)$).*)"],
};
