import type { CrmInboxConversationItem } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCrmConversationTags, setCrmConversationArchive } from "@/lib/features/growth/crm-inbox-api";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { applyToChats, bulkAddTag, bulkArchive, bulkStatus, crmBulkStatuses } from "./crm-bulk-apply";

vi.mock("@/lib/features/growth/crm-inbox-api", () => ({ setCrmConversationArchive: vi.fn(), addCrmConversationTags: vi.fn() }));

const chat = (id: string, extra: Partial<CrmInboxConversationItem> = {}) => ({ id, ...extra }) as CrmInboxConversationItem;

describe("bulk chat actions", () => {
  beforeEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

  it("goes through every chat in order and returns the ones that succeeded", async () => {
    const run = vi.fn().mockResolvedValueOnce(1).mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce(1);
    expect(await applyToChats(["a", "b", "c"], run)).toEqual(["a", "c"]);
    expect(run.mock.calls.map(([id]) => id)).toEqual(["a", "b", "c"]);
  });

  it("offers only the statuses a person sets, with no status as a way to unsort", () => {
    expect(crmBulkStatuses.map(({ key, manualStatus }) => [key, manualStatus])).toEqual([
      ["VIP", "VIP"], ["VP", "VP"], ["LEADS", "LEADS"], ["UNCLASSIFIED", null], ["INTERESTED", "INTERESTED"], ["CLOSED", "CLOSED"], ["HUMAN_REVIEW", "HUMAN_REVIEW"],
    ]);
  });

  it("archives or restores and moves a chat through the single-chat requests", async () => {
    const setStatus = vi.spyOn(crmSalesWorkflowApi, "setStatus").mockResolvedValue({} as never);
    await bulkArchive(true)(chat("a"));
    await bulkArchive(false)(chat("b"));
    await bulkStatus("VIP")(chat("c"));
    await bulkStatus(null)(chat("d"));
    expect(vi.mocked(setCrmConversationArchive).mock.calls).toEqual([["a", true], ["b", false]]);
    expect(setStatus.mock.calls).toEqual([["c", { manualStatus: "VIP" }], ["d", { manualStatus: null }]]);
  });

  it("adds a tag on the server instead of rewriting the tags the list remembered", async () => {
    await bulkAddTag("new")(chat("a", { tags: [{ id: "stale", name: "stale", color: null }] }));
    await bulkAddTag("new")(chat("b", { contact: { id: "client" } as never }));
    expect(vi.mocked(addCrmConversationTags).mock.calls).toEqual([["a", ["new"]], ["b", ["new"]]]);
  });
});
