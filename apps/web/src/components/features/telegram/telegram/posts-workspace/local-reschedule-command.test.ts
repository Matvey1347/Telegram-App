import { AxiosError, type AxiosResponse } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  TelegramLocalRescheduleCommand,
  TelegramLocalRescheduleReceipt,
} from "@telegram-system/shared";
import type { TelegramManagedPost } from "@/lib/api-types/telegram/telegram-posts";
import { rescheduleLocalPost } from "./local-reschedule-command";

const { get, post, scope } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  scope: vi.fn(),
}));
vi.mock("@/lib/http/api-client", () => ({
  api: { get, post },
  assertActiveRequestScope: scope,
}));
vi.mock("@/lib/features/identity/auth", () => ({
  getAccessToken: () => "test",
  getAccessTokenSubject: () => "actor",
}));

const original = {
  id: "local-post",
  telegramChannelId: "channel",
  workspaceId: "workspace",
  scheduledAt: "2027-01-08T17:10:00.000Z",
  updatedAt: "2027-01-07T10:00:00.000Z",
} as TelegramManagedPost;
const target = "2027-01-08T09:10:00.000Z";

function missing() {
  return new AxiosError("Receipt missing", undefined, undefined, undefined, {
    status: 404,
  } as AxiosResponse);
}

describe("Local reschedule receipt recovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem("selected-workspace-id", "workspace");
  });

  it("recovers a committed command with an exact query and no repeat POST", async () => {
    let accepted: TelegramLocalRescheduleReceipt;
    post.mockImplementationOnce(
      async (_path, command: TelegramLocalRescheduleCommand) => {
        accepted = {
          ...command,
          id: "receipt",
          channelId: "channel",
          postId: "local-post",
          acceptedAt: original.updatedAt,
          resultRevision: original.updatedAt,
        };
        throw new AxiosError("Reply lost");
      },
    );
    get.mockRejectedValueOnce(new AxiosError("Offline"));
    await expect(rescheduleLocalPost(original, target)).rejects.toThrow(
      "Reply lost",
    );
    const pointer = localStorage.getItem(localStorage.key(1)!);
    expect(pointer).toContain(accepted!.clientCommandId);
    get.mockImplementationOnce(async () => ({ data: accepted }));
    const published = { ...original, scheduledAt: null, status: "PUBLISHED", updatedAt: "2027-01-08T12:00:00.000Z" };
    get.mockResolvedValueOnce({ data: published });
    await expect(rescheduleLocalPost(original, target)).resolves.toMatchObject({
      receipt: { scheduledAt: target },
      current: published,
    });
    expect(post).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(
      expect.stringContaining(encodeURIComponent(accepted!.clientCommandId)),
      expect.objectContaining({
        expectedScope: { actorId: "actor", workspaceId: "workspace" },
      }),
    );
    expect(localStorage.length).toBe(1);
  });

  it("leaves a pending command intact when verification returns a different receipt", async () => {
    post.mockRejectedValueOnce(new AxiosError("Reply lost"));
    get.mockRejectedValueOnce(missing());
    await expect(rescheduleLocalPost(original, target)).rejects.toThrow(
      "Reply lost",
    );
    get.mockResolvedValueOnce({
      data: { postId: "another-post", scheduledAt: target },
    });
    await expect(rescheduleLocalPost(original, target)).rejects.toThrow(
      "Could not verify",
    );
    expect(localStorage.length).toBe(2);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
