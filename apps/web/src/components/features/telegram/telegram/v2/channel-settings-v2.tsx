"use client";

import dynamic from "next/dynamic";
import { type ComponentProps, type ReactNode, useState } from "react";
import type { CurrencySettings, TelegramChannel } from "@/lib/api";
import { getOverallChannelSettingsCompletion } from "../channel-settings-completion";
import type { ChannelFigures } from "./channel-figures";
import { SlotTimes } from "./channel-live-facts";
import { ActionRow, autopilotSay } from "./channel-parts";
import styles from "./channels-v2.module.css";
import type { ChannelText } from "./use-channel-text";

const SettingsModal = dynamic(() => import("../channel-settings-modal").then((module) => module.ChannelSettingsModal), { ssr: false, loading: () => null });
type Tab = NonNullable<ComponentProps<typeof SettingsModal>["initialTab"]>;

/** Groups of settings as lines; each opens the existing settings form on its part. */
export function ChannelSettingsV2({ channel, figures, text, currencySettings }: {
  channel: TelegramChannel;
  figures: ChannelFigures;
  text: ChannelText;
  currencySettings?: CurrencySettings | null;
}) {
  const { t, money } = text;
  const [tab, setTab] = useState<Tab>();
  const { owned } = figures;
  const ready = getOverallChannelSettingsCompletion(channel, { includeBot: owned }).percent;
  const cpm = Number(channel.adBaseCpm);
  const currency = channel.adBaseCurrency || figures.currency;
  const prices = figures.prices.flatMap(({ price }) => price ? [money(price, figures.priceCurrency)] : []);
  const rows: ([Tab, string, ReactNode] | false)[] = [
    owned && ["bot", t("Публикация", "Publishing"), figures.botMissing ? t("бот не подключён", "bot not connected") : [t("бот подключён", "bot connected"), autopilotSay(figures, text, true)].filter(Boolean).join(", ")],
    ["economics", t("Цены", "Prices"), prices.join(", ") || t("пока нет, мало постов", "none yet, too few posts")],
    ["economics", t("Экономика", "Economics"), cpm > 0 ? `CPM ${money(cpm, currency)}` : t("CPM не задан", "CPM not set")],
    ["appearance", t("Внешний вид и ссылки", "Appearance and links"), channel.defaultInviteLinkId ? t("основная ссылка выбрана", "main link chosen") : t("основная ссылка не выбрана", "main link not chosen")],
    ["sources", t("Загрузка", "Sync"), channel.autoSyncEnabled === false ? t("только вручную", "manual only") : t("обновляется сама", "updates by itself")],
    ["schedule", t("Слоты", "Slots"), channel.preview?.hasPublicationSchedule ? <SlotTimes channelId={channel.id} text={text} /> : t("расписание не выбрано", "schedule not chosen")],
  ];
  return (
    <>
      <p className={styles.note}>{t(`Настроено на ${ready}%`, `${ready}% set up`)}</p>
      {rows.map((row) => row ? <ActionRow key={row[1]} title={row[1]} caption={row[2]} onClick={() => setTab(row[0])} /> : null)}
      {tab ? <SettingsModal channel={channel} currencySettings={currencySettings} canManageBot={owned} initialTab={tab} onClose={() => setTab(undefined)} /> : null}
    </>
  );
}
