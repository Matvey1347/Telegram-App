"use client";

import { Modal } from "@/components/ui/v2/primitives";
import { TelegramChannelCatalogCard, type TelegramChannelCatalogCardProps } from "../telegram-channel-catalog-card";
import { useChannelText } from "./use-channel-text";

export type ChannelWindowActions = Omit<TelegramChannelCatalogCardProps, "channel">;

/** Every figure and action the short card leaves out. */
export function ChannelWindowV2({ channel, onClose, ...actions }: TelegramChannelCatalogCardProps & { onClose: () => void }) {
  const { t } = useChannelText();
  return (
    <Modal open title={channel.title} closeLabel={t("Закрыть", "Close")} onClose={onClose}>
      <TelegramChannelCatalogCard channel={channel} {...actions} />
    </Modal>
  );
}
