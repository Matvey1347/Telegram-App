import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import en from "./locales/en/common";
import ru from "./locales/ru/common";
import { interpolateTranslation } from "./types";

describe("common locale catalog", () => {
  it("preserves every English key and value", () => {
    const entries = Object.keys(en).sort().map((key) => [key, en[key as keyof typeof en]]);
    expect(entries).toHaveLength(620);
    expect(createHash("sha256").update(JSON.stringify(entries)).digest("hex"))
      .toBe("c52e644eae4a40150faac3dc53e3ef7fcdd4fcbd0b31bbdfd3e20f6af0664807");
  });

  it("preserves pagination translations and interpolation in both locales", () => {
    expect(interpolateTranslation(en["common.pagination.showing"], { from: 1, to: 10, total: 25 }))
      .toBe("Showing 1 to 10 of 25 results");
    expect(interpolateTranslation(ru["common.pagination.showing"], { from: 1, to: 10, total: 25 }))
      .toBe("Показано с 1 по 10 из 25");
    expect(interpolateTranslation(en["common.pagination.pageOf"], { page: 2, total: 5 }))
      .toBe("Page 2 of 5");
    expect(interpolateTranslation(ru["common.pagination.pageOf"], { page: 2, total: 5 }))
      .toBe("Страница 2 из 5");
  });
});
