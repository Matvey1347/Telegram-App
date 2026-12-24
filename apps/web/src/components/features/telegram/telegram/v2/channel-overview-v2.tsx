"use client";

import Link from "@/components/navigation/link";
import { ChevronDown } from "lucide-react";
import type { TelegramChannel } from "@/lib/api";
import { useAuth } from "@/hooks/use-auth";
import { CREATE_PARAM } from "@/hooks/use-create-request";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { ExternalChannelAdAnalysis } from "../external-channel-ad-analysis";
import type { ChannelFigures } from "./channel-figures";
import { ActionRow, Block, contentSay, Fact, PaybackBar, PriceGrid } from "./channel-parts";
import { FreeTimeFact } from "./channel-live-facts";
import type { ChannelWindowActions } from "./channel-window-v2";
import styles from "./channels-v2.module.css";
import type { ChannelText } from "./use-channel-text";

export function ChannelOverviewV2({ channel, figures, text, actions, onDelete }: {
  channel: TelegramChannel;
  figures: ChannelFigures;
  text: ChannelText;
  actions: ChannelWindowActions;
  /** Asks first; left out when the member may not delete. */
  onDelete?: () => void;
}) {
  const { say, t, num } = text;
  const access = useAuth().workspace?.access;
  const { owned } = figures;
  const archived = Boolean(channel.archivedAt);
  const username = channel.username?.replace(/^@/, "").trim();
  const { onSync, onRefreshPublicData, onArchive, onRestore } = actions;
  return (
    <>
      <PaybackBar payback={figures.payback} currency={figures.currency} text={text} />
      {figures.conversionUnavailable ? (
        <p className={styles.note} data-tone="low">{t(`Часть выручки нельзя перевести в ${figures.currency}: нет курса.`, `Some revenue cannot be converted to ${figures.currency}: the exchange rate is missing.`)}</p>
      ) : figures.rateMissing ? <p className={styles.note} data-tone="low">{t("Курс валюты недоступен", "Exchange rate unavailable")}</p> : null}
      {figures.prices.length ? <><h3 className={styles.heading}>{t("Цены за рекламу", "Ad prices")}</h3><PriceGrid figures={figures} text={text} /></> : null}
      {owned ? (
        <Block title={t("Сегодня", "Today")}>
          {archived ? null : channel.preview?.hasPublicationSchedule
            ? <FreeTimeFact channelId={channel.id} text={text} />
            : <Fact label={say("channelsV2.nextFree")}>{say("channelsV2.scheduleNotChosen")}</Fact>}
          <Fact label={t("Обычные посты", "Regular posts")} tone={figures.contentLow ? "low" : undefined}>{contentSay(figures, text)}</Fact>
          <Fact label={t("Черновиков", "Drafts")}>{num(figures.drafts)}</Fact>
          <Fact label={t("Ждут вступления", "Waiting to join")}>{figures.pending == null ? t("нет данных", "no data") : num(figures.pending)}</Fact>
        </Block>
      ) : (
        <ExternalChannelAdAnalysis
          channel={channel}
          onEdit={(analysis) => actions.onEditAnalysis(channel, analysis)}
          onDelete={(analysis) => actions.onDeleteAnalysis(channel, analysis)}
        />
      )}
      {owned && !archived && workspaceCan(access, "adSales.sales.create") ? (
        <Link href={`/ad-sales/sales?${CREATE_PARAM}=sale&create-channel=${channel.id}`} className={`nx-btn ${styles.sell}`} data-variant="primary">
          {t("Продать рекламу", "Sell an ad")}
        </Link>
      ) : null}
      <details className={styles.more}>
        <summary>{t("Ещё действия", "More actions")}<ChevronDown size={18} aria-hidden /></summary>
        <div>
          {owned && !archived && channel.preview?.canPostMessages ? (
            <ActionRow title={t("Посты канала", "Channel posts")} href={buildTelegramPostsUrl({ channelId: channel.id, postView: "editor" })} />
          ) : null}
          {owned ? <ActionRow title={t("Вся аналитика канала", "Full channel analytics")} href={`/telegram/channels/${channel.id}`} /> : null}
          {owned && !archived ? <ActionRow title={t("Синхронизировать", "Sync")} onClick={() => onSync(channel)} /> : null}
          {!owned && !archived && username && onRefreshPublicData ? (
            <ActionRow title={t("Обновить публичные данные", "Refresh public data")} onClick={() => onRefreshPublicData(username)} />
          ) : null}
          {archived && onRestore ? <ActionRow title={t("Вернуть из архива", "Restore from archive")} onClick={() => onRestore(channel.id)} /> : null}
          {!archived && owned && onArchive ? <ActionRow title={t("В архив", "Archive")} onClick={() => onArchive(channel.id)} /> : null}
          {onDelete ? <ActionRow danger title={t("Удалить канал", "Delete channel")} onClick={onDelete} /> : null}
        </div>
      </details>
    </>
  );
}
