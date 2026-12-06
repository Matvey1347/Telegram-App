import { beforeEach, describe, expect, it, vi } from "vitest";

const patch = vi.fn();
const post = vi.fn();

vi.mock("@/lib/api", () => ({
  api: { patch, post },
}));

describe("mutualPromotionFoldersApi", () => {
  beforeEach(() => {
    vi.resetModules();
    patch.mockReset();
    post.mockReset();
  });

  it("replaces invite links through the dedicated endpoint", async () => {
    const payload = {
      participants: [
        {
          participantId: "participant-1",
          inviteLinkId: "invite-2",
        },
      ],
    };
    const updated = { id: "folder-1" };
    patch.mockResolvedValue({ data: updated });
    const { mutualPromotionFoldersApi } =
      await import("./mutual-promotion-folders-api");

    await expect(
      mutualPromotionFoldersApi.updateInviteLinks("folder-1", payload),
    ).resolves.toBe(updated);
    expect(patch).toHaveBeenCalledWith(
      "/mutual-promotion-folders/folder-1/invite-links",
      payload,
    );
  });

  it("imports and verifies a manually entered invite link", async () => {
    const payload = {
      telegramChannelId: "channel-1",
      url: "https://t.me/+legacy",
      folderId: "folder-1",
      endsAt: "2026-09-10T08:00:00.000Z",
    };
    const option = { id: "link-1", ...payload, available: true };
    post.mockResolvedValue({ data: option });
    const { mutualPromotionFoldersApi } =
      await import("./mutual-promotion-folders-api");

    await expect(
      mutualPromotionFoldersApi.importInviteLink(payload),
    ).resolves.toBe(option);
    expect(post).toHaveBeenCalledWith(
      "/mutual-promotion-folders/invite-link-options/import",
      payload,
    );
  });
});
