import { expect, test } from "bun:test";
import { formatShortDay } from "./shortDay";

test("formatShortDay has no comma, and reads the day in the zone asked for", () => {
  expect(formatShortDay(new Date(2026, 11, 1))).toBe("Tue 1 Dec");
  expect(formatShortDay(new Date("2026-12-01T20:00:00Z"), "Asia/Kolkata")).toBe("Wed 2 Dec");
});
