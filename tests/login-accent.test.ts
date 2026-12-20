import assert from "node:assert/strict";
import { test } from "node:test";
import { ACCENT_COOKIE, accentCookie, accentFromCookie, DEFAULT_COLOR_THEME } from "../src/lib/cx/ui/color-theme";

test("the sign-in page uses the saved colour, and the default when there is none or it is not a colour", () => {
  const value = accentCookie("#0891b2").split(";")[0].slice(ACCENT_COOKIE.length + 1);
  assert.equal(accentFromCookie(value), "#0891b2");
  for (const bad of [undefined, null, "", "red", "%", "#12", "#0891b2;background:url(x)"]) assert.equal(accentFromCookie(bad), DEFAULT_COLOR_THEME);
});
