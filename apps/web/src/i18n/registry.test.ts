import { describe, expect, it } from "vitest";
import { loadCatalog } from "./catalog";
import {
  FEATURE_I18N_REGISTRY,
  namespacesForPath,
  telegramPostsNamespaces,
} from "./registry";

describe("feature i18n registry", () => {
  it("loads promo translations on the dedicated page", () => {
    expect(namespacesForPath("/promos")).toContain("ad-sales/common");
  });
  it("loads the isolated auth namespace on public identity routes", () => {
    expect(namespacesForPath("/login")).toEqual(["common", "auth"]);
    expect(namespacesForPath("/reset-password")).toEqual(["common", "auth"]);
    expect(namespacesForPath("/login")).not.toContain("navigation");
  });

  it("loads the account namespace only for the profile page", () => {
    expect(namespacesForPath("/account")).toEqual([
      "common",
      "navigation",
      "account",
    ]);
    expect(namespacesForPath("/settings")).not.toContain("account");
  });

  it("preloads editor and calendar copy for an immediate translated switch", () => {
    expect(telegramPostsNamespaces("/telegram-posts/groups")).toEqual([
      "common",
      "navigation",
      "ad-sales/common",
      "telegram/posts/common",
      "telegram/posts/groups",
    ]);
    expect(telegramPostsNamespaces("/telegram-posts/calendar")).not.toContain(
      "telegram/posts/import",
    );
    expect(telegramPostsNamespaces("/telegram-posts/calendar")).not.toContain(
      "telegram/posts/groups",
    );
    expect(telegramPostsNamespaces("/telegram-posts/editor")).toEqual(
      expect.arrayContaining([
        "telegram/posts/editor",
        "telegram/posts/calendar",
      ]),
    );
    expect(telegramPostsNamespaces("/telegram-posts/calendar")).toEqual(
      expect.arrayContaining([
        "telegram/posts/editor",
        "telegram/posts/calendar",
      ]),
    );
  });

  it("keeps heavy import copy in a genuinely lazy namespace", async () => {
    expect(FEATURE_I18N_REGISTRY.posts.lazy.import).toEqual([
      "telegram/posts/import",
    ]);
    const catalog = await loadCatalog("ru", "telegram/posts/import");
    expect(catalog.default["telegram.posts.import.title"]).toBe(
      "Импорт канала",
    );
    expect(telegramPostsNamespaces("/telegram-posts/channel-1/ai-posting")).toContain("telegram/posts/import");
  });
});
