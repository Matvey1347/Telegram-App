import axios from "axios";
import type {
  TelegramLocalRescheduleCommand,
  TelegramLocalRescheduleReceipt,
} from "@telegram-system/shared";
import type { TelegramManagedPost } from "@/lib/api-types/telegram/telegram-posts";
import {
  getAccessToken,
  getAccessTokenSubject,
} from "@/lib/features/identity/auth";
import {
  api,
  assertActiveRequestScope,
  type ScopeBoundRequestConfig,
} from "@/lib/http/api-client";
import {
  clearDurableCommandPointer,
  fingerprintCommandKey,
  persistDurableCommandPointer,
  readDurableCommandPointer,
} from "@/lib/durable-command-pointer";

export async function rescheduleLocalPost(
  post: TelegramManagedPost,
  scheduledAt: string,
) {
  const workspaceId = window.localStorage.getItem("selected-workspace-id");
  const actorId = getAccessTokenSubject(getAccessToken());
  if (
    !workspaceId ||
    workspaceId !== post.workspaceId ||
    !actorId ||
    !post.scheduledAt
  ) {
    throw new Error("The original publication schedule is unavailable.");
  }
  const expectedScope = { workspaceId, actorId };
  const config: ScopeBoundRequestConfig & { feedback: { mode: "managed" } } = {
    expectedScope,
    feedback: { mode: "managed" },
    headers: { "X-Bypass-Response-Cache": "1" },
  };
  const key = await fingerprintCommandKey(
    JSON.stringify([
      "local-reschedule",
      workspaceId,
      actorId,
      post.telegramChannelId,
      post.id,
    ]),
  );
  const path = `/telegram-channels/${encodeURIComponent(post.telegramChannelId)}/managed-posts/${encodeURIComponent(post.id)}/local-reschedule`;
  const previous = readDurableCommandPointer(key);
  const command: TelegramLocalRescheduleCommand = previous
    ? JSON.parse(previous)
    : {
        clientCommandId: `${Date.now()}:${crypto.randomUUID()}`,
        originalScheduledAt: post.scheduledAt,
        scheduledAt,
        expectedRevision: post.updatedAt,
      };
  const pointer = previous ?? JSON.stringify(command);
  const read = async () =>
    (
      await api.get<TelegramLocalRescheduleReceipt>(
        `${path}/${encodeURIComponent(command.clientCommandId)}`,
        config,
      )
    ).data;
  const finish = async (receipt: TelegramLocalRescheduleReceipt) => {
    assertActiveRequestScope(expectedScope);
    if (
      receipt.postId !== post.id ||
      receipt.channelId !== post.telegramChannelId ||
      receipt.clientCommandId !== command.clientCommandId ||
      receipt.scheduledAt !== command.scheduledAt
    ) {
      throw new Error("Could not verify the saved publication schedule.");
    }
    const { data: current } = await api.get<TelegramManagedPost>(
      path.slice(0, -"/local-reschedule".length), config,
    );
    assertActiveRequestScope(expectedScope);
    if (current.id !== post.id || current.workspaceId !== workspaceId ||
        current.telegramChannelId !== post.telegramChannelId ||
        current.updatedAt < receipt.resultRevision) {
      throw new Error("Could not refresh the confirmed publication schedule.");
    }
    clearDurableCommandPointer(key, pointer);
    return { receipt, current };
  };
  assertActiveRequestScope(expectedScope);
  if (previous) {
    try {
      const recovered = await finish(await read());
      if (command.scheduledAt === scheduledAt) return recovered;
      if (post.updatedAt < recovered.receipt.resultRevision) {
        throw new Error(
          "Refresh the publication to use its confirmed schedule.",
        );
      }
      return rescheduleLocalPost(post, scheduledAt);
    } catch (error) {
      if (!axios.isAxiosError(error) || error.response?.status !== 404)
        throw error;
    }
  }
  if (command.scheduledAt !== scheduledAt) {
    throw new Error(
      "A previous reschedule awaits confirmation. Select its original time to verify it.",
    );
  }
  persistDurableCommandPointer(key, pointer);
  try {
    return finish(
      (await api.post<TelegramLocalRescheduleReceipt>(path, command, config))
        .data,
    );
  } catch (error) {
    try {
      return finish(await read());
    } catch (readError) {
      if (
        axios.isAxiosError(readError) &&
        readError.response?.status === 404 &&
        axios.isAxiosError(error) &&
        [400, 403, 409].includes(error.response?.status ?? 0)
      ) {
        clearDurableCommandPointer(key, pointer);
      }
      throw error;
    }
  }
}
