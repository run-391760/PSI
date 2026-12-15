export function localRedirect(value: unknown, fallback: string) {
  if (typeof value !== "string" || !value.startsWith("/") || /[\u0000-\u001f\u007f]/.test(value)) return fallback;
  return /^\/[\\/]/.test(value) ? fallback : value;
}
