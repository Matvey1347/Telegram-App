import { describe, expect, it, vi } from "vitest";
import { saveSaleDraft, telegramMessageIdFromUrl } from "./ad-sales-checkout-dialogs";

const api = vi.hoisted(() => ({ createDraft: vi.fn(), updateDraft: vi.fn() }));
vi.mock("@/lib/api", async original => ({ ...await original<typeof import("@/lib/api")>(), telegramAdSalesApi: api }));
const draft = { title: "@client", payload: {} };
const failure = (status: number) => Object.assign(new Error("Refused"), { response: { status } });

describe("saveSaleDraft", () => {
  it("saves a draft deleted on another device as a new one", async () => {
    api.updateDraft.mockRejectedValueOnce(failure(404));
    api.createDraft.mockResolvedValueOnce({ id: "draft-2" });
    await expect(saveSaleDraft(draft, "draft-1")).resolves.toEqual({ id: "draft-2" });
    expect(api.updateDraft).toHaveBeenCalledWith("draft-1", draft);
  });

  it("does not create a second draft after another failure", async () => {
    api.createDraft.mockClear();
    api.updateDraft.mockRejectedValueOnce(failure(500));
    await expect(saveSaleDraft(draft, "draft-1")).rejects.toThrow("Refused");
    expect(api.createDraft).not.toHaveBeenCalled();
  });
});

describe("telegramMessageIdFromUrl", () => {
  it("uses the final path segment for a private Telegram post link", () => {
    expect(
      telegramMessageIdFromUrl("https://t.me/c/2206241428/8435"),
    ).toBe("8435");
  });

  it("rejects links without a numeric message ID", () => {
    expect(telegramMessageIdFromUrl("https://t.me/example_channel")).toBeUndefined();
  });
});
