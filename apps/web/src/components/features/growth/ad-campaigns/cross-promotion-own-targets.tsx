"use client";

import type { CrossPromotionTargetInput } from "@telegram-system/shared";
import type { Promo, TelegramChannel, TelegramInviteLinkOption } from "@/lib/api";
import { DateInput, FormField, MultiSelect, TimeInput } from "@/components/ui/primitives";
import { CrossPromotionTargetEditor } from "./cross-promotion-target-editor";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { OwnPromotionInviteLinks } from "./own-promotion-invite-links";
import { placementLinkName } from "./placement-link-name";
import { CommonAdSlotOptions } from "../common-ad-slot-options";
import { useUiText } from "@/i18n/ui-text";

export function CrossPromotionOwnTargets({
  channels,
  mode = "PROMO",
  onModeChange,
  placementDateFor,
  exits = 1,
  publisherIds,
  targetIds,
  date,
  time,
  onDateChange,
  onTimeChange,
  targets,
  onTargetIdsChange,
  onTargetsChange,
  onResolved,
}: {
  channels: TelegramChannel[];
  mode?: "PROMO" | "CUSTOM";
  onModeChange?: (mode: "PROMO" | "CUSTOM") => void;
  placementDateFor?: (channelId: string) => string;
  exits?: number;
  publisherIds: string[];
  targetIds: string[];
  date: string;
  time: string;
  onDateChange: (date: string) => void;
  onTimeChange: (time: string) => void;
  targets: CrossPromotionTargetInput[];
  onTargetIdsChange: (ids: string[]) => void;
  onTargetsChange: (targets: CrossPromotionTargetInput[]) => void;
  onResolved: (
    channelId: string,
    value: { promo?: Promo; inviteLink?: TelegramInviteLinkOption },
  ) => void;
}) {
  const tx = useUiText();
  const publishers = channels.filter((channel) => publisherIds.includes(channel.id));
  const available = channels.filter(
    (channel) => !publisherIds.includes(channel.id),
  );
  return (
    <section className="space-y-3 rounded-xl border border-neutral-800 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={tx("Publication date")} required>
          <DateInput value={date} onChange={(event) => onDateChange(event.currentTarget.value)} />
        </FormField>
        <FormField label={tx("Publication time")} required>
          <TimeInput value={time} onChange={(event) => onTimeChange(event.currentTarget.value)} />
          <CommonAdSlotOptions channelIds={publisherIds} date={date} selectedTime={time} onSelect={onTimeChange} />
        </FormField>
      </div>
      {onModeChange && (
        <FormField label={tx("Publication source")} required>
          <SegmentedControl
            value={mode}
            onChange={onModeChange}
            ariaLabel={tx("Publication source")}
            options={[
              { value: "PROMO", label: tx("Saved promo") },
              { value: "CUSTOM", label: tx("Custom post") },
            ]}
          />
        </FormField>
      )}
      <FormField label={tx("Channels being promoted")} required>
        <MultiSelect
          compactSelectedAfter={1}
          value={targetIds}
          onChange={onTargetIdsChange}
          options={available.map((channel) => ({
            value: channel.id,
            label: channel.username
              ? `${channel.title} · @${channel.username}`
              : channel.title,
            selectedLabel: channel.title,
            iconUrl: channel.photoUrl,
            iconFallback: channel.title,
          }))}
          placeholder={tx("Select promoted channels")}
          searchPlaceholder={tx("Search your channels")}
        />
      </FormField>
      {targets.map((target) => {
        const channel = channels.find(
          (item) => item.id === target.telegramChannelId,
        );
        return channel ? (
          <div key={channel.id} className="space-y-3">
          <CrossPromotionTargetEditor
            showPromo={mode === "PROMO"}
            inviteLinkTitle={placementLinkName({ date, partner: publishers.map((item) => item.title).join(" + ") })}
            channel={channel}
            value={target}
            onChange={(next) =>
              onTargetsChange(
                targets.map((item) =>
                  item.telegramChannelId === channel.id ? next : item,
                ),
              )
            }
            onResolved={(value) => onResolved(channel.id, value)}
          />
          {!!publisherIds.length && (
            <OwnPromotionInviteLinks
              value={target}
              publishers={publishers}
              placementDateFor={placementDateFor ?? (() => date)}
              promoCount={targets.length}
              exits={exits}
              onChange={(next) => onTargetsChange(targets.map((item) =>
                item.telegramChannelId === next.telegramChannelId ? next : item))}
            />
          )}
          </div>
        ) : null;
      })}
    </section>
  );
}
