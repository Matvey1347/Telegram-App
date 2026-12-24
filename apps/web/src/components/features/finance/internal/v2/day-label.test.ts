import { expect, it } from "vitest";
import { dayLabel } from "./day-label";

const now = new Date("2026-12-24T22:30:00Z");

it("names today and yesterday in the workspace timezone", () => {
  expect(dayLabel("2026-12-25T00:00:00Z", true, "Europe/Kyiv", now)).toBe("сегодня");
  expect(dayLabel("2026-12-24T00:00:00Z", true, "Europe/Kyiv", now)).toBe("вчера");
  expect(dayLabel("2026-12-24T00:00:00Z", false, "UTC", now)).toBe("today");
});

it("adds the year only to another year", () => {
  expect(dayLabel("2026-12-19T00:00:00Z", true, "UTC", now)).toBe("19 дек");
  expect(dayLabel("2025-12-19T00:00:00Z", false, "UTC", now)).toBe("19 Dec 2025");
});
