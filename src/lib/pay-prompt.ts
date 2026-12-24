// "Not yet" on Home's "Did your pay come in?": kept in a cookie on this
// device, so it asks again tomorrow.

export const NOT_YET_COOKIE = "pay_not_yet";

/** The cookie's value: which payday, and the day you said it. */
export function notYetValue(paydayKey: string, today: string): string {
  return encodeURIComponent(`${paydayKey}@${today}`);
}

/** You already said "Not yet" about this payday today. */
export function saidNotYet(cookie: string | undefined, paydayKey: string, today: string): boolean {
  if (!cookie) return false;
  const value = notYetValue(paydayKey, today);
  // Next may hand the cookie over decoded or as it was set.
  return cookie === value || cookie === decodeURIComponent(value);
}

/** Home stops asking about this payday for the rest of today. In the browser. */
export function rememberNotYet(paydayKey: string, today: string): void {
  document.cookie = `${NOT_YET_COOKIE}=${notYetValue(paydayKey, today)}; path=/; max-age=86400; samesite=lax`;
}
