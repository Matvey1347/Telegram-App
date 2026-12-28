import { expect, it } from "vitest";
import { initials } from "./initials";

it("takes letters only, two at most", () => {
  expect(["Дом и уют", "@drug_demo", "Кофейня «Зерно»", "Афиша", "🌙"].map(initials)).toEqual(["ДИ", "DD", "КЗ", "А", "?"]);
});
