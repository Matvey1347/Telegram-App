import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  TELEGRAM_POSTS_ERROR_CODES,
  TELEGRAM_POSTS_ERROR_KEYS,
} from "@telegram-system/shared";
import { loadCatalog } from "./catalog";
import { namespacesForPath } from "./registry";

const LOCALES = ["en", "ru"] as const;
const VP_API_DIR = join(
  __dirname,
  "../../../api/src/domains/growth/cross-promotion-plans",
);

/** Every CROSS_PROMOTION_* code a VP file can put into an error answer. */
function vpErrorCodes() {
  const codes = new Set<string>();
  for (const file of readdirSync(VP_API_DIR)) {
    if (!file.endsWith(".ts") || file.endsWith(".spec.ts")) continue;
    const source = readFileSync(join(VP_API_DIR, file), "utf8");
    for (const match of source.matchAll(/'(CROSS_PROMOTION_[A-Z_]+)'/g))
      codes.add(match[1]);
  }
  // Names of subjects and log prefixes, not codes an answer carries.
  for (const name of ["CROSS_PROMOTION_PLAN", "CROSS_PROMOTION_PLAN_LOCK_FAILED"])
    codes.delete(name);
  return [...codes].sort();
}

describe("Every error code a user can get has a translation", () => {
  it("covers every VP error code of the API", () => {
    const known = new Set<string>(TELEGRAM_POSTS_ERROR_CODES);
    expect(vpErrorCodes().filter((code) => !known.has(code))).toEqual([]);
  });

  it.each(LOCALES)(
    "has %s text for every code, outside the posts-only namespaces",
    async (locale) => {
      // A toast on any page translates a code: its text must not live in a
      // namespace that only some routes load.
      const catalogs = await Promise.all(
        namespacesForPath("/ad-campaigns").map((namespace) =>
          loadCatalog(locale, namespace),
        ),
      );
      const loaded = Object.assign({}, ...catalogs.map((c) => c.default));
      const missing = TELEGRAM_POSTS_ERROR_CODES.filter(
        (code) => !loaded[TELEGRAM_POSTS_ERROR_KEYS[code]],
      );
      expect(missing).toEqual([]);
      for (const code of TELEGRAM_POSTS_ERROR_CODES)
        expect(loaded[TELEGRAM_POSTS_ERROR_KEYS[code]]).not.toMatch(
          /telegramPosts\.|[A-Z]{3,}_[A-Z_]+/,
        );
    },
  );

  it.each(LOCALES)("has the %s fallback text for an unknown code on VP pages", async (locale) => {
    const catalogs = await Promise.all(
      namespacesForPath("/ad-campaigns").map((namespace) =>
        loadCatalog(locale, namespace),
      ),
    );
    const loaded = Object.assign({}, ...catalogs.map((c) => c.default));
    expect(loaded["telegram.posts.error.generic"]).toBeTruthy();
    expect(loaded["common.error.generic"]).toBeTruthy();
  });
});
