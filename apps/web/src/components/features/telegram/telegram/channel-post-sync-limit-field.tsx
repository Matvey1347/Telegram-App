"use client";

import { MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT } from "@telegram-system/shared";
import { Input, FormField } from "@/components/ui/primitives";
import { useWindowText } from "./use-window-text";

export function ChannelPostSyncLimitField({
  value,
  onChange,
  className = "",
}: {
  value: number;
  onChange: (value: number) => void;
  className?: string;
}) {
  const { say, locale } = useWindowText();
  return (
    <div className={className}>
      <FormField as="label" label={say("channelWindows.postsToSync")}>
        <Input
          aria-label={say("channelWindows.postsToSync")}
          type="number"
          min={1}
          max={MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT}
          value={value}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) =>
            onChange(
              Math.max(
                1,
                Math.min(
                  MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT,
                  Math.trunc(Number(event.target.value)) || 1,
                ),
              ),
            )
          }
        />
        <span className="mt-1.5 block text-xs text-neutral-500">
          {say("channelWindows.syncLimitHint", { max: MAX_TELEGRAM_CHANNEL_POST_SYNC_LIMIT.toLocaleString(locale) })}
        </span>
      </FormField>
    </div>
  );
}
