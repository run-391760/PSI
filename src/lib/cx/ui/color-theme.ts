export const DEFAULT_COLOR_THEME = "#34097e";
/**
 * The colour theme last used on this device, kept in a cookie so the sign-in pages (where nobody is signed in yet)
 * show it from the first paint. Not sensitive: only a colour. Missing or invalid → the default purple.
 */
export const ACCENT_COOKIE = "synapse_accent";
export function accentFromCookie(raw: string | null | undefined) {
  if (!raw) return DEFAULT_COLOR_THEME;
  try { return normalizeColor(decodeURIComponent(raw)); } catch { return DEFAULT_COLOR_THEME; }
}
export const accentCookie = (color: string) => `${ACCENT_COOKIE}=${encodeURIComponent(normalizeColor(color))}; path=/; max-age=31536000; samesite=lax`;
export const normalizeColor = (value: unknown) => typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : DEFAULT_COLOR_THEME;
export type Hsv = { h: number; s: number; v: number };
const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
export const hexRgb = (hex: string) => [1, 3, 5].map(i => parseInt(normalizeColor(hex).slice(i, i + 2), 16));
export const rgbHex = (rgb: number[]) => `#${rgb.map(n => Math.round(clamp(n, 255)).toString(16).padStart(2, "0")).join("")}`;

export function hexHsv(hex: string): Hsv {
  const [r, g, b] = hexRgb(hex).map(n => n / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max * 100 : 0, v: max * 100 };
}

export function hsvHex({ h, s, v }: Hsv) {
  const hue = ((h % 360) + 360) % 360 / 60, sat = clamp(s, 100) / 100, val = clamp(v, 100) / 100;
  const c = val * sat, x = c * (1 - Math.abs(hue % 2 - 1)), m = val - c;
  const rgb = hue < 1 ? [c, x, 0] : hue < 2 ? [x, c, 0] : hue < 3 ? [0, c, x] : hue < 4 ? [0, x, c] : hue < 5 ? [x, 0, c] : [c, 0, x];
  return rgbHex(rgb.map(n => (n + m) * 255));
}

function luminance(hex: string) {
  const c = hexRgb(hex).map(n => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((a, b) => b - a);
  return (x + 0.05) / (y + 0.05);
}
function readable(hex: string, background: string, target: string) {
  const rgb = hexRgb(hex), end = hexRgb(target);
  for (let i = 0; i <= 20; i++) {
    const color = rgbHex(rgb.map((n, j) => n + (end[j] - n) * i / 20));
    if (contrast(color, background) >= 4.5) return color;
  }
  return target;
}
export function colorThemeStyle(color: string): Record<`--${string}`, string> {
  const hex = normalizeColor(color);
  return {
    "--user-accent": hex,
    "--user-accent-ink-light": readable(hex, "#ffffff", "#17181c"),
    "--user-accent-ink-dark": readable(hex, "#202126", "#ffffff"),
    "--user-accent-on": contrast(hex, "#ffffff") >= contrast(hex, "#111111") ? "#ffffff" : "#111111",
  };
}
