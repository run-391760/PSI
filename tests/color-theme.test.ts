import assert from "node:assert/strict";
import { test } from "node:test";
import { colorThemeStyle, contrast, DEFAULT_COLOR_THEME, hexHsv, hsvHex, normalizeColor } from "../src/lib/cx/ui/color-theme";
import { normalizePatch, normalizePrefs } from "../src/lib/cx/ui/prefs-logic";

test("account color preferences accept only six-digit RGB colors", () => {
  assert.equal(DEFAULT_COLOR_THEME, "#34097e");
  assert.equal(normalizePrefs({}).colorTheme, DEFAULT_COLOR_THEME);
  assert.deepEqual(normalizePatch({ colorTheme: "#F18A23" }), { colorTheme: "#f18a23" });
  for (const value of [null, "red", "#fff", "url(evil)", "#123456;display:none"]) assert.equal(normalizeColor(value), DEFAULT_COLOR_THEME);
});

test("the spectrum preserves RGB values, including black, white, and gray", () => {
  for (const color of ["#000000", "#ffffff", "#777777", "#ff0000", "#00ff00", "#0000ff", "#7c3aed", "#12abcd"]) assert.equal(hsvHex(hexHsv(color)), color);
});

test("accent text stays readable for bright and dark user colors", () => {
  for (const color of ["#000000", "#ffffff", "#ffff00", "#00ff00", "#0000ff", "#7c3aed"]) {
    const vars = colorThemeStyle(color);
    assert.ok(contrast(vars["--user-accent-ink-light"], "#ffffff") >= 4.5);
    assert.ok(contrast(vars["--user-accent-ink-dark"], "#202126") >= 4.5);
    assert.ok(contrast(vars["--user-accent-on"], color) >= 4.5);
  }
});
