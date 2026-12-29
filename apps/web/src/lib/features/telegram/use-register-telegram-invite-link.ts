"use client";

import axios from "axios";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useUiText } from "@/i18n/ui-text";
import { telegramChannelsApi } from "@/lib/api";
import { telegramChannelKeys } from "@/lib/query-keys";
import { useAppToast } from "@/providers/toast-provider";

/** Server reasons for 4xx only; a 500 keeps the generic text. */
function clientErrorMessage(error: unknown) {
  if (!axios.isAxiosError(error)) return null;
  const status = error.response?.status ?? 0;
  if (status < 400 || status >= 500) return null;
  const raw = error.response?.data?.message;
  const text = Array.isArray(raw) ? raw.join("\n") : raw;
  return typeof text === "string" && text.trim() ? text : null;
}

export function useRegisterTelegramInviteLink({
  channelId,
  onRegistered,
  onPendingChange,
}: {
  channelId: string;
  onRegistered: (
    link: { id: string; name: string; url: string },
    url: string,
  ) => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { pushToast } = useAppToast();
  const tx = useUiText();

  return useMutation({
    onMutate: () => onPendingChange?.(true),
    mutationFn: async (url: string) => {
      try {
        const result = await telegramChannelsApi.registerInviteLink(
          channelId,
          url.trim(),
        );
        pushToast(tx("Invite link added successfully."), "success");
        return result;
      } catch (error) {
        pushToast(
          clientErrorMessage(error) ??
            tx("The invite link could not be verified with Telegram."),
          "error",
        );
        throw error;
      }
    },
    onSuccess: async (result, url) => {
      onRegistered(result, url.trim());
      await queryClient.invalidateQueries({
        queryKey: telegramChannelKeys.inviteLinks(channelId),
      });
    },
    onSettled: () => onPendingChange?.(false),
  });
}
