"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { TelegramChannel } from "@/lib/api";
import { IconPicker } from "@/components/icons/icon-picker";
import { Button, FormField } from "@/components/ui/primitives";
import { channelAvatarEmojiApi } from "@/lib/features/telegram/channel-avatar-emoji-api";
import { patchTelegramChannelCaches } from "@/lib/features/telegram/telegram-channel-cache";
import { workspaceKeys } from "@/lib/query-keys";
import { useWindowText } from "./use-window-text";
import { useUiText } from "@/i18n/ui-text";

export function ChannelAvatarEmojiControl({
  channel,
  selectedIconId,
  selectionDirty,
  onChange,
  onPendingChange,
}: {
  channel: TelegramChannel;
  selectedIconId: string | null;
  selectionDirty?: boolean;
  onChange: (iconId: string | null, manualChange?: boolean) => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const tx = useUiText();
  const { say } = useWindowText();
  const client = useQueryClient();
  const [result, setResult] = useState<{
    source: TelegramChannel;
    value: TelegramChannel;
  } | null>(null);
  // Keep the command response until the parent supplies its next authoritative version.
  const current = result?.source === channel ? result.value : channel;
  const displayedIconId =
    selectionDirty === false
      ? current.presentationIconId || null
      : selectedIconId;
  const changed =
    (displayedIconId || null) !== (current.presentationIconId || null);
  const operation = useMutation({
    mutationFn: (action: "refresh" | "restore") =>
      channelAvatarEmojiApi[action](channel.id),
    onSuccess: (updated) => {
      setResult({ source: channel, value: updated });
      patchTelegramChannelCaches(client, updated, {
        invalidateNetworks:
          updated.presentationIconId !== current.presentationIconId,
      });
      void client.invalidateQueries({
        queryKey: workspaceKeys.telegramCustomEmojiPacks(),
      });
      onChange(updated.presentationIconId || null, false);
    },
  });
  return (
    <FormField label={say("channelWindows.channelEmoji")}>
      <div className="space-y-2" aria-busy={operation.isPending}>
        <div className="flex flex-wrap items-center gap-2">
          <IconPicker
            iconId={displayedIconId}
            icon={current.presentationIconPresentation}
            onChange={(iconId) => onChange(iconId, true)}
            onPendingChange={onPendingChange}
            allowImages={false}
            disabled={operation.isPending}
            compact
            buttonLabel={say("channelWindows.chooseEmoji")}
            iconOnly
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={operation.isPending || changed}
              onClick={() => operation.mutate("refresh")}
            >
              {operation.isPending && operation.variables === "refresh"
                ? tx("Updating the emoji…")
                : tx("Update the emoji from the avatar")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={
                operation.isPending ||
                changed ||
                !current.avatarEmojiIconId ||
                !current.avatarEmojiManual
              }
              onClick={() => operation.mutate("restore")}
            >
              {tx("Use the avatar as the icon again")}
            </Button>
          </div>
        </div>
        <p className="text-xs text-neutral-400" role="status">
          {changed
            ? tx("Save the chosen icon before updating the avatar.")
            : current.avatarEmojiManual
              ? tx("The icon was chosen by hand. Updating the avatar will not replace it.")
              : current.avatarEmojiStatus === "NO_AVATAR"
                ? tx("The channel has no avatar. A regular icon is used.")
                : current.avatarEmojiStatus === "PENDING"
                  ? tx("The avatar emoji is being created. Use the update button to check the result.")
                  : current.avatarEmojiStatus === "READY"
                    ? tx("The channel avatar emoji is used.")
                    : tx("The emoji is created from the current Telegram avatar.")}
        </p>
        {(operation.isError || current.avatarEmojiStatus === "ERROR") && (
          <p className="text-sm text-rose-300" role="alert">
            {current.avatarEmojiError ||
              tx("Could not update the emoji. Try updating again.")}
          </p>
        )}
      </div>
    </FormField>
  );
}
