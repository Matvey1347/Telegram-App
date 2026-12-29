import { describe, expect, it } from "vitest";
import { defaultCrmInboxView, resolveCrmInboxView } from "./crm-inbox-view";

const statuses = ["UNCLASSIFIED", "VP", "INTERESTED"];

describe("resolveCrmInboxView", () => {
  it("restores the saved status and filters when the URL is not filtering", () => {
    expect(resolveCrmInboxView({ status: "VP", tagId: "tag-a", unread: true, archived: false, search: "Mila" }, new URLSearchParams(), statuses))
      .toEqual({ status: "VP", tagId: "tag-a", unread: true, archived: false, search: "Mila" });
  });

  it("uses explicit URL filters and resets unspecified saved filters", () => {
    expect(resolveCrmInboxView({ status: "VP", tagId: "tag-a", unread: true, archived: false, search: "Mila" }, new URLSearchParams("status=INTERESTED"), statuses))
      .toEqual({ ...defaultCrmInboxView, status: "INTERESTED" });
  });

  it("falls back to All when a saved or linked status was removed", () => {
    expect(resolveCrmInboxView({ status: "DELETED", tagId: "", unread: false, archived: false, search: "" }, new URLSearchParams(), statuses).status)
      .toBe("UNCLASSIFIED");
    expect(resolveCrmInboxView(defaultCrmInboxView, new URLSearchParams("status=DELETED"), statuses).status)
      .toBe("UNCLASSIFIED");
  });

  it("keeps the classic inbox All state distinct from the v2 unsorted folder", () => {
    expect(resolveCrmInboxView(null, new URLSearchParams(), ["", ...statuses], "").status).toBe("");
  });
});
