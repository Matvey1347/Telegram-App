"use client";

import { useState } from "react";
import { Button, Modal, SegmentedControl } from "@/components/ui/v2/primitives";
import type { TelegramChannelCatalogCardProps } from "../telegram-channel-catalog-card";
import { channelFigures } from "./channel-figures";
import { ChannelNumbersV2 } from "./channel-numbers-v2";
import { ChannelOverviewV2 } from "./channel-overview-v2";
import { autopilotSay, ChannelAvatarV2 } from "./channel-parts";
import { ChannelSettingsV2 } from "./channel-settings-v2";
import styles from "./channels-v2.module.css";
import { useChannelText } from "./use-channel-text";

export type ChannelWindowActions = Omit<TelegramChannelCatalogCardProps, "channel">;

/** The channel: overview, figures and settings. Every action of the old card menu is here. */
export function ChannelWindowV2({ channel, onClose, ...actions }: TelegramChannelCatalogCardProps & { onClose: () => void }) {
  const text = useChannelText();
  const { t, num, subscribers } = text;
  const [tab, setTab] = useState<"main" | "numbers" | "settings">("main");
  const [deleting, setDeleting] = useState(false);
  const figures = channelFigures(channel);
  const stats = channel.sourceHealth?.syncIncludeChannelStats;
  const { onDelete } = actions;
  const state = [
    channel.archivedAt ? t("в архиве", "archived") : "",
    figures.owned ? "" : t("внешний канал", "external channel"),
    figures.owned && !figures.botMissing && channel.preview?.systemBotConnection ? t("бот подключён", "bot connected") : "",
    autopilotSay(figures, text),
  ].filter(Boolean).join(", ");
  return (
    <Modal open title={channel.title} closeLabel={t("Закрыть", "Close")} onClose={onClose}>
      <div className={styles.sheet}>
        <div className={styles.head}>
          <ChannelAvatarV2 channel={channel} large />
          <div>
            <b>{num(figures.subscribers)} {subscribers(figures.subscribers)}</b>
            <small>{state}</small>
            {stats?.isStale && stats.autoSyncEnabled ? <small data-tone="low">{t("данные устарели", "data is out of date")}</small> : null}
          </div>
        </div>
        <SegmentedControl tabs ariaLabel={t("Раздел канала", "Channel section")} value={tab} onChange={setTab} options={[
          { value: "main", label: t("Обзор", "Overview") },
          { value: "numbers", label: t("Цифры", "Numbers") },
          { value: "settings", label: t("Настройки", "Settings") },
        ]} />
        {tab === "main" ? <ChannelOverviewV2 channel={channel} figures={figures} text={text} actions={actions} onDelete={onDelete ? () => setDeleting(true) : undefined} />
          : tab === "numbers" ? <ChannelNumbersV2 channel={channel} figures={figures} text={text} />
          : <ChannelSettingsV2 channel={channel} figures={figures} text={text} currencySettings={actions.currencySettings} />}
      </div>
      {deleting && onDelete ? (
        <Modal open title={t(`Удалить канал «${channel.title}»?`, `Delete the channel “${channel.title}”?`)} closeLabel={t("Закрыть", "Close")} onClose={() => setDeleting(false)}>
          <p className={styles.note}>{t("Вместе с ним удалятся его кампании, промо, пригласительные ссылки и статистика.", "Its campaigns, promos, invite links and stats are deleted with it.")}</p>
          <div className={styles.pair}>
            <Button variant="secondary" onClick={() => setDeleting(false)}>{t("Оставить", "Keep")}</Button>
            <Button variant="danger" onClick={() => { setDeleting(false); onDelete(channel); }}>{t("Удалить", "Delete")}</Button>
          </div>
        </Modal>
      ) : null}
    </Modal>
  );
}
