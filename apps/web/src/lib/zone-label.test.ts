import { expect, it } from "vitest";
import { zoneLabel } from "./zone-label";

it("names the workspace zone in words", () => {
  expect(zoneLabel("Europe/Kyiv", true)).toBe("по Киеву");
  expect(zoneLabel("Europe/Warsaw", false)).toBe("Warsaw");
  expect(zoneLabel("America/New_York", true)).toBe("New York");
});
