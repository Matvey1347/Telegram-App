import { afterEach, describe, expect, it } from "vitest";
import { isNewDesignPath, keepDesign, withNewDesign, withoutNewDesign } from "./new-design-url";

describe("the /new prefix", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("goes on in-app addresses once and comes off again", () => {
    for (const [plain, prefixed] of [["/", "/new"], ["/?a=1", "/new?a=1"], ["/finance#x", "/new/finance#x"], ["/newsletter", "/new/newsletter"]]) {
      expect(withNewDesign(plain)).toBe(prefixed);
      expect(withNewDesign(prefixed)).toBe(prefixed);
      expect(withoutNewDesign(prefixed)).toBe(plain);
      expect(isNewDesignPath(plain)).toBe(false);
    }
  });

  it("leaves other sites, relative addresses, files, the API, /old and Groshly alone", () => {
    for (const href of ["https://t.me/x", "//evil.example", "/\\evil.example", "?tab=a", "#top", "", "/api/x", "/old/finance", "/brand/a.png", "/finance/bot-1"]) {
      expect(withNewDesign(href)).toBe(href);
    }
    expect(withoutNewDesign("/new//evil.example")).toBe("/evil.example");
  });

  it("follows the address the browser shows", () => {
    expect(keepDesign("/login")).toBe("/login");
    window.history.replaceState(null, "", "/new/finance");
    expect(keepDesign("/login")).toBe("/new/login");
  });
});
