/**
 * "Tue 1 Dec", the same everywhere. `Intl` in en-GB writes "Tue 1 Dec" or
 * "Tue, 1 Dec" depending on the ICU data of whatever runs it (Bun on a Mac,
 * the Linux container, the viewer's browser), so the parts are joined here.
 * Pure and client-safe.
 */
export function formatShortDay(date: Date, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")}`;
}
