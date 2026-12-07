import { MAX_TELEGRAM_AI_POSTING_BATCH_SIZE, type TelegramAiPostingRunAccepted } from "@telegram-system/shared";
import { api } from "@/lib/api";
import { getAccessToken, getAccessTokenSubject } from "@/lib/features/identity/auth";
import { assertActiveRequestScope, type ScopeBoundRequestConfig } from "@/lib/http/api-client";
import {
  clearDurableCommandPointer,
  fingerprintCommandKey,
  persistDurableCommandPointer,
  readDurableCommandPointer,
} from "@/lib/durable-command-pointer";

export async function admitAiPostingBackgroundRun(channelId: string, requestedCount: number) {
  const workspaceId = window.localStorage.getItem("selected-workspace-id");
  const actorId = getAccessTokenSubject(getAccessToken());
  if (!workspaceId || !actorId) throw new Error("Сессия рабочего пространства недоступна.");

  const key = await fingerprintCommandKey(JSON.stringify(["ai-posting-background", workspaceId, actorId, channelId]));
  // The number of publications is the only request parameter. Recover the
  // original value even if another tab changed the visible count preference.
  const stored = readDurableCommandPointer(key);
  const pointer = stored ?? `${requestedCount}:${crypto.randomUUID()}`;
  const [countText, clientCommandId] = pointer.split(":");
  const count = Number(countText);
  if (!Number.isInteger(count) || count < 1 || count > MAX_TELEGRAM_AI_POSTING_BATCH_SIZE ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientCommandId ?? "")) {
    throw new Error("Не удалось восстановить команду генерации.");
  }
  persistDurableCommandPointer(key, pointer);
  const config: ScopeBoundRequestConfig & { feedback: { mode: "managed" } } = {
    expectedScope: { workspaceId, actorId },
    feedback: { mode: "managed" },
  };
  const { data } = await api.post<TelegramAiPostingRunAccepted>(
    `/telegram-channels/${channelId}/ai-posting/generate/background`,
    { count, clientCommandId },
    config,
  );
  if (!data.runId) throw new Error("Сервер не подтвердил запуск генерации.");
  clearDurableCommandPointer(key, pointer);
  assertActiveRequestScope(config.expectedScope);
  return { ...data, count };
}
