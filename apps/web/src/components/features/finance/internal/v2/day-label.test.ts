import { expect, it } from "vitest";
import en from "@/i18n/locales/en/money";
import ru from "@/i18n/locales/ru/money";
import { dayLabel } from "./day-label";

const now = new Date("2026-12-24T22:30:00Z");
const text = (locale: "en" | "ru") => ({ locale, t: (key: string) => (locale === "ru" ? ru : en)[key as keyof typeof en] });

it("names today and yesterday in the workspace timezone", () => {
  expect(dayLabel("2026-12-25T00:00:00Z", text("ru"), "Europe/Kyiv", now)).toBe("сегодня");
  expect(dayLabel("2026-12-24T00:00:00Z", text("ru"), "Europe/Kyiv", now)).toBe("вчера");
  expect(dayLabel("2026-12-24T00:00:00Z", text("en"), "UTC", now)).toBe("today");
});

it("takes yesterday from the calendar when a day is not 24 hours long", () => {
  // Kyiv puts the clock back on 25 October: 24 hours before 23:30 is still the same day.
  const late = new Date("2026-10-25T21:30:00Z");
  expect(dayLabel("2026-10-24T09:00:00Z", text("en"), "Europe/Kyiv", late)).toBe("yesterday");
  expect(dayLabel("2026-10-23T09:00:00Z", text("en"), "Europe/Kyiv", late)).toBe("23 Oct");
  // And forward on 29 March: 24 hours before 00:30 on the 30th is already the 28th.
  const early = new Date("2026-03-29T21:30:00Z");
  expect(dayLabel("2026-03-29T09:00:00Z", text("en"), "Europe/Kyiv", early)).toBe("yesterday");
  expect(dayLabel("2026-03-28T09:00:00Z", text("en"), "Europe/Kyiv", early)).toBe("28 Mar");
});

it("adds the year only to another year", () => {
  expect(dayLabel("2026-12-19T00:00:00Z", text("ru"), "UTC", now)).toBe("19 дек");
  expect(dayLabel("2025-12-19T00:00:00Z", text("en"), "UTC", now)).toBe("19 Dec 2025");
});
