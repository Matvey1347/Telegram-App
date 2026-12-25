import type { CrmInboxConversationItem } from "@telegram-system/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCrmConversationArchive, setCrmConversationTags } from "@/lib/features/growth/crm-inbox-api";
import { crmSalesWorkflowApi } from "@/lib/features/growth/crm-sales-workflow-api";
import { telegramCrmApi } from "@/lib/features/growth/telegram-crm-api";
import { applyToChats, bulkAddTag, bulkArchive, bulkStatus, crmBulkStatuses } from "./crm-bulk-apply";

vi.mock("@/lib/features/growth/crm-inbox-api", () => ({ setCrmConversationArchive: vi.fn(), setCrmConversationTags: vi.fn() }));

const chat = (id: string, extra: Partial<CrmInboxConversationItem> = {}) => ({ id, ...extra }) as CrmInboxConversationItem;

describe("bulk chat actions", () => {
  beforeEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

  it("goes through every chat in order and counts the ones that failed", async () => {
    const run = vi.fn().mockResolvedValueOnce(1).mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce(1);
    expect(await applyToChats(["a", "b", "c"], run)).toBe(1);
    expect(run.mock.calls.map(([id]) => id)).toEqual(["a", "b", "c"]);
  });

  it("offers only the statuses a person sets, with no status as a way to unsort", () => {
    expect(crmBulkStatuses.map(({ key, manualStatus }) => [key, manualStatus])).toEqual([
      ["VIP", "VIP"], ["VP", "VP"], ["UNCLASSIFIED", null], ["INTERESTED", "INTERESTED"], ["CLOSED", "CLOSED"], ["HUMAN_REVIEW", "HUMAN_REVIEW"],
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

  it("adds a tag to a bare dialog next to the tags it already has", async () => {
    await bulkAddTag("new")(chat("a", { tags: [{ id: "old", name: "old", color: null }] }));
    await bulkAddTag("old")(chat("b", { tags: [{ id: "old", name: "old", color: null }] }));
    expect(vi.mocked(setCrmConversationTags).mock.calls).toEqual([["a", ["old", "new"]], ["b", ["old"]]]);
  });

  it("adds a tag to a client without dropping the client's other hand-set tags or re-sending automatic ones", async () => {
    vi.spyOn(telegramCrmApi, "getContact").mockResolvedValue({ id: "client", tags: [
      { id: "local", name: "внеш", color: null, systemKey: null, isSystem: false, assignmentMode: "MANUAL" },
      { id: "system-manual", name: "s", color: null, systemKey: "S", isSystem: true, assignmentMode: "MANUAL" },
      { id: "auto", name: "a", color: null, systemKey: "A", isSystem: true, assignmentMode: "AUTOMATIC" },
    ] } as never);
    const setContactTags = vi.spyOn(telegramCrmApi, "setContactTags").mockResolvedValue([]);
    await bulkAddTag("new")(chat("a", { contact: { id: "client" } as never }));
    expect(setContactTags).toHaveBeenCalledWith("client", ["local", "system-manual", "new"]);
    expect(setCrmConversationTags).not.toHaveBeenCalled();
  });
});
