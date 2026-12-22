import { describe, expect, it } from "vitest";
import en from "./locales/en/common";
import ru from "./locales/ru/common";
import { interpolateTranslation } from "./types";

describe("common locale catalog", () => {
  it("preserves navigation copy in the public English catalog", () => {
    expect(Object.fromEntries([
      "common.previous", "common.next", "common.pagination.label",
      "common.pagination.previous", "common.pagination.next", "common.pagination.goToPage",
      "common.pagination.pageOf", "common.pagination.showing", "common.pagination.rowsPerPage",
    ].map((key) => [key, en[key as keyof typeof en]]))).toEqual({
      "common.previous": "Previous",
      "common.next": "Next",
      "common.pagination.label": "Pagination",
      "common.pagination.previous": "Previous page",
      "common.pagination.next": "Next page",
      "common.pagination.goToPage": "Go to page {page}",
      "common.pagination.pageOf": "Page {page} of {total}",
      "common.pagination.showing": "Showing {from} to {to} of {total} results",
      "common.pagination.rowsPerPage": "Rows per page",
    });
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
